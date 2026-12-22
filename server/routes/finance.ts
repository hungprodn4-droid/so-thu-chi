import { Router } from 'express';
import { getDb } from '../db/schema.ts';
import { parseWithGeminiFallback } from '../engine/aiFallback.ts';
import {
  attachHistoricalBalances,
  computeMonthlyStatsAndCalendar,
} from '../engine/analytics.ts';
import {
  ingestAndCleanTransaction,
  linkReimbursement,
  markTransactionAsInternalTransfer,
  unlinkReimbursement,
} from '../engine/antiDoubleCount.ts';
import { parseBankNotification } from '../engine/bankParser.ts';
import { learnPersonalAutoRule } from '../engine/categorizer.ts';
import { computeSafeToSpendDashboard } from '../engine/proactiveControl.ts';
import { parseVietnameseExpenseText } from '../engine/vietnameseNlp.ts';
import { requireAuth } from '../middleware/auth.ts';
import type { AuthedRequest } from '../middleware/auth.ts';
import { generateId } from '../utils/crypto.ts';
import { serializeUserResponse } from './auth.ts';

export const financeRouter = Router();

financeRouter.use(requireAuth);

// Single-roundtrip fast startup endpoint (replaces 4 sequential calls on app launch!)
financeRouter.get('/init', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const user = serializeUserResponse(userId);
  const workspaces = db
    .prepare(
      'SELECT id, name, type, is_default, monthly_income_vnd FROM workspaces WHERE user_id = ? ORDER BY is_default DESC, created_at ASC'
    )
    .all(userId) as Array<{ id: string }>;

  const requestedWsId =
    typeof req.query.workspaceId === 'string' && req.query.workspaceId
      ? req.query.workspaceId
      : '';
  const targetWsId =
    (requestedWsId && workspaces.some((w) => w.id === requestedWsId) ? requestedWsId : '') ||
    workspaces[0]?.id ||
    '';

  const accounts = db
    .prepare(
      'SELECT id, workspace_id, name, kind, institution_id, account_number_hint, balance_vnd, credit_limit_vnd, statement_day, due_day FROM accounts WHERE user_id = ? ORDER BY created_at ASC'
    )
    .all(userId);

  const debts = db
    .prepare('SELECT * FROM debts WHERE user_id = ? ORDER BY status ASC, created_at DESC')
    .all(userId);

  const categories = db
    .prepare(
      'SELECT id, workspace_id, slug, name, kind, icon, color, monthly_budget_vnd FROM categories WHERE user_id = ? ORDER BY kind ASC, name ASC'
    )
    .all(userId);

  const commitments = db
    .prepare('SELECT * FROM commitments WHERE user_id = ? ORDER BY kind ASC, created_at ASC')
    .all(userId);

  const autoRules = db
    .prepare(
      `SELECT r.*, c.name as category_name
       FROM auto_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.user_id = ?
       ORDER BY r.hit_count DESC, r.created_at DESC`
    )
    .all(userId);

  const summary = targetWsId
    ? computeSafeToSpendDashboard(db, { userId, workspaceId: targetWsId })
    : null;

  const txRows = targetWsId
    ? (db
        .prepare(
          `SELECT
             t.*,
             a.name as account_name,
             a.kind as account_kind,
             c.name as category_name,
             c.slug as category_slug,
             c.color as category_color
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           LEFT JOIN categories c ON c.id = t.category_id
           WHERE t.user_id = ? AND t.workspace_id = ? AND t.review_status != 'IGNORED'
           ORDER BY t.occurred_at DESC, t.created_at DESC
           LIMIT 30`
        )
        .all(userId, targetWsId) as Array<Record<string, unknown>>)
    : [];

  const recentTransactions = attachHistoricalBalances(db, userId, txRows);

  res.json({
    user,
    workspaces,
    activeWorkspaceId: targetWsId,
    accounts,
    categories,
    commitments,
    autoRules,
    debts,
    summary,
    recentTransactions,
  });
});

financeRouter.get('/bootstrap', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const workspaces = db
    .prepare(
      'SELECT id, name, type, is_default, monthly_income_vnd FROM workspaces WHERE user_id = ? ORDER BY is_default DESC, created_at ASC'
    )
    .all(userId);

  const accounts = db
    .prepare(
      'SELECT id, workspace_id, name, kind, institution_id, account_number_hint, balance_vnd, credit_limit_vnd, statement_day, due_day FROM accounts WHERE user_id = ? ORDER BY created_at ASC'
    )
    .all(userId);

  const debts = db
    .prepare(
      'SELECT * FROM debts WHERE user_id = ? ORDER BY status ASC, created_at DESC'
    )
    .all(userId);

  const categories = db
    .prepare(
      'SELECT id, workspace_id, slug, name, kind, icon, color, monthly_budget_vnd FROM categories WHERE user_id = ? ORDER BY kind ASC, name ASC'
    )
    .all(userId);

  const commitments = db
    .prepare(
      'SELECT * FROM commitments WHERE user_id = ? ORDER BY kind ASC, created_at ASC'
    )
    .all(userId);

  const autoRules = db
    .prepare(
      `SELECT r.*, c.name as category_name
       FROM auto_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.user_id = ?
       ORDER BY r.hit_count DESC, r.created_at DESC`
    )
    .all(userId);

  res.json({
    workspaces,
    accounts,
    categories,
    commitments,
    autoRules,
    debts,
  });
});

financeRouter.get('/dashboard', (req: AuthedRequest, res) => {
  const db = getDb();
  const workspaceId =
    typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const refDateStr =
    typeof req.query.date === 'string' ? req.query.date : undefined;
  const referenceDate = refDateStr ? new Date(refDateStr) : new Date();

  try {
    const summary = computeSafeToSpendDashboard(db, {
      userId: req.user!.id,
      workspaceId,
      referenceDate: Number.isNaN(referenceDate.getTime()) ? new Date() : referenceDate,
    });

    const categoryBreakdown = db
      .prepare(
        `SELECT
           c.id,
           c.name,
           c.slug,
           c.color,
           c.monthly_budget_vnd,
           COALESCE(SUM(t.net_amount_vnd), 0) as net_spent_vnd
         FROM categories c
         LEFT JOIN transactions t
           ON t.category_id = c.id
           AND t.type = 'EXPENSE'
           AND t.review_status != 'IGNORED'
           AND substr(t.occurred_at, 1, 7) = ?
         WHERE c.user_id = ? AND c.workspace_id = ? AND c.kind = 'EXPENSE'
         GROUP BY c.id
         ORDER BY net_spent_vnd DESC`
      )
      .all(summary.monthKey, req.user!.id, summary.workspaceId);

    res.json({
      summary,
      categoryBreakdown,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể tính toán Safe-to-Spend.',
    });
  }
});

financeRouter.patch('/workspaces/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const { name, monthlyIncomeVnd } = req.body as {
    name?: string;
    monthlyIncomeVnd?: number;
  };

  const ws = db
    .prepare('SELECT id FROM workspaces WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id);

  if (!ws) {
    res.status(404).json({ error: 'Không tìm thấy Workspace.' });
    return;
  }

  if (typeof name === 'string' && name.trim()) {
    db.prepare('UPDATE workspaces SET name = ? WHERE id = ? AND user_id = ?').run(
      name.trim(),
      req.params.id,
      req.user!.id
    );
  }
  if (typeof monthlyIncomeVnd === 'number' && monthlyIncomeVnd >= 0) {
    db.prepare(
      'UPDATE workspaces SET monthly_income_vnd = ? WHERE id = ? AND user_id = ?'
    ).run(Math.round(monthlyIncomeVnd), req.params.id, req.user!.id);
  }

  const updated = db
    .prepare('SELECT * FROM workspaces WHERE id = ?')
    .get(req.params.id);
  res.json({ workspace: updated });
});

financeRouter.post('/accounts', (req: AuthedRequest, res) => {
  const db = getDb();
  const {
    workspaceId,
    name,
    kind,
    institutionId,
    accountNumberHint,
    balanceVnd,
    creditLimitVnd,
    statementDay,
    dueDay,
  } = req.body as {
    workspaceId?: string;
    name?: string;
    kind?: 'BANK' | 'EWALLET' | 'CASH' | 'CREDIT';
    institutionId?: string;
    accountNumberHint?: string;
    balanceVnd?: number;
    creditLimitVnd?: number;
    statementDay?: number | null;
    dueDay?: number | null;
  };

  if (!workspaceId || !name?.trim()) {
    res.status(400).json({ error: 'Thiếu Workspace hoặc tên ví/tài khoản.' });
    return;
  }

  const ws = db
    .prepare('SELECT id FROM workspaces WHERE id = ? AND user_id = ?')
    .get(workspaceId, req.user!.id);
  if (!ws) {
    res.status(404).json({ error: 'Workspace không hợp lệ.' });
    return;
  }

  const resolvedKind = kind ?? 'BANK';
  const id = generateId('acc');
  db.prepare(
    `INSERT INTO accounts (
      id, user_id, workspace_id, name, kind, institution_id, account_number_hint,
      balance_vnd, credit_limit_vnd, statement_day, due_day, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.user!.id,
    workspaceId,
    name.trim(),
    resolvedKind,
    institutionId?.trim() || (resolvedKind === 'CREDIT' ? 'credit_card' : null),
    accountNumberHint?.trim() || null,
    Math.round(balanceVnd ?? 0),
    Math.max(0, Math.round(creditLimitVnd ?? (resolvedKind === 'CREDIT' ? 30000000 : 0))),
    statementDay ?? (resolvedKind === 'CREDIT' ? 20 : null),
    dueDay ?? (resolvedKind === 'CREDIT' ? 5 : null),
    new Date().toISOString()
  );

  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
  res.status(201).json({ account });
});

financeRouter.patch('/accounts/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const accId = String(req.params.id);
  const { name, balanceVnd, accountNumberHint, creditLimitVnd, statementDay, dueDay } =
    req.body as {
      name?: string;
      balanceVnd?: number;
      accountNumberHint?: string | null;
      creditLimitVnd?: number;
      statementDay?: number | null;
      dueDay?: number | null;
    };

  const acc = db
    .prepare('SELECT id FROM accounts WHERE id = ? AND user_id = ?')
    .get(accId, req.user!.id);
  if (!acc) {
    res.status(404).json({ error: 'Không tìm thấy ví/tài khoản.' });
    return;
  }

  if (typeof name === 'string' && name.trim()) {
    db.prepare('UPDATE accounts SET name = ? WHERE id = ? AND user_id = ?').run(
      name.trim(),
      accId,
      req.user!.id
    );
  }
  if (typeof balanceVnd === 'number' && Number.isFinite(balanceVnd)) {
    db.prepare('UPDATE accounts SET balance_vnd = ? WHERE id = ? AND user_id = ?').run(
      Math.round(balanceVnd),
      accId,
      req.user!.id
    );
  }
  if (accountNumberHint !== undefined) {
    db.prepare(
      'UPDATE accounts SET account_number_hint = ? WHERE id = ? AND user_id = ?'
    ).run(accountNumberHint ? accountNumberHint.trim() : null, accId, req.user!.id);
  }
  if (typeof creditLimitVnd === 'number' && creditLimitVnd >= 0) {
    db.prepare('UPDATE accounts SET credit_limit_vnd = ? WHERE id = ? AND user_id = ?').run(
      Math.round(creditLimitVnd),
      accId,
      req.user!.id
    );
  }
  if (statementDay !== undefined) {
    db.prepare('UPDATE accounts SET statement_day = ? WHERE id = ? AND user_id = ?').run(
      statementDay,
      accId,
      req.user!.id
    );
  }
  if (dueDay !== undefined) {
    db.prepare('UPDATE accounts SET due_day = ? WHERE id = ? AND user_id = ?').run(
      dueDay,
      accId,
      req.user!.id
    );
  }

  const updated = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accId);
  res.json({ account: updated });
});

financeRouter.delete('/accounts/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const accId = String(req.params.id);
  const acc = db
    .prepare('SELECT id, workspace_id FROM accounts WHERE id = ? AND user_id = ?')
    .get(accId, req.user!.id) as { id: string; workspace_id: string } | undefined;
  if (!acc) {
    res.status(404).json({ error: 'Không tìm thấy ví/tài khoản.' });
    return;
  }

  const countRow = db
    .prepare('SELECT COUNT(*) as cnt FROM accounts WHERE user_id = ? AND workspace_id = ?')
    .get(req.user!.id, acc.workspace_id) as { cnt: number };
  if (countRow.cnt <= 1) {
    res.status(400).json({ error: 'Mỗi sổ cần giữ lại ít nhất 1 ví/tài khoản.' });
    return;
  }

  db.prepare('DELETE FROM accounts WHERE id = ? AND user_id = ?').run(accId, req.user!.id);
  res.json({ ok: true });
});

financeRouter.patch('/categories/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const { monthlyBudgetVnd, name } = req.body as {
    monthlyBudgetVnd?: number;
    name?: string;
  };

  const cat = db
    .prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id);
  if (!cat) {
    res.status(404).json({ error: 'Không tìm thấy hạng mục.' });
    return;
  }

  if (typeof monthlyBudgetVnd === 'number' && monthlyBudgetVnd >= 0) {
    db.prepare(
      'UPDATE categories SET monthly_budget_vnd = ? WHERE id = ? AND user_id = ?'
    ).run(Math.round(monthlyBudgetVnd), req.params.id, req.user!.id);
  }
  if (typeof name === 'string' && name.trim()) {
    db.prepare('UPDATE categories SET name = ? WHERE id = ? AND user_id = ?').run(
      name.trim(),
      req.params.id,
      req.user!.id
    );
  }

  const updated = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  res.json({ category: updated });
});

// Zero-Friction Natural Language / Voice / Pasted Bank SMS Quick-Add
financeRouter.post('/quick-add', async (req: AuthedRequest, res) => {
  const { text, workspaceId, accountId, occurredAt } = req.body as {
    text?: string;
    workspaceId?: string;
    accountId?: string;
    occurredAt?: string;
  };

  const rawText = (text ?? '').trim();
  if (!rawText) {
    res.status(400).json({ error: 'Vui lòng nhập nội dung giao dịch (VD: "phở 45k tiền mặt").' });
    return;
  }

  const db = getDb();
  const userId = req.user!.id;

  try {
    // 1. First check if the user pasted a full Bank / E-wallet SMS or Push Notification!
    const bankParsed = parseBankNotification({
      text: rawText,
      userId,
      receivedAt: occurredAt,
    });

    if (bankParsed) {
      const result = ingestAndCleanTransaction(db, {
        userId,
        workspaceId,
        accountId,
        institutionId: bankParsed.institutionId,
        accountHint: bankParsed.accountHint,
        direction: bankParsed.direction,
        amountVnd: bankParsed.amountVnd,
        balanceAfterVnd: bankParsed.balanceAfterVnd,
        counterparty: bankParsed.counterparty,
        counterpartyAccount: bankParsed.counterpartyAccount,
        note: bankParsed.note,
        rawSourceText: rawText,
        source: 'NLP',
        occurredAt,
        dedupHash: bankParsed.dedupHash,
      });

      res.status(201).json({
        parsedBy: `BANK_PARSER:${bankParsed.institutionName}`,
        ...result,
      });
      return;
    }

    // 2. Fast deterministic Vietnamese NLP ("phở 45k tiền mặt", "ăn lẩu 1tr2 ứng trước")
    const nlpParsed = parseVietnameseExpenseText(rawText);
    if (nlpParsed) {
      const result = ingestAndCleanTransaction(db, {
        userId,
        workspaceId,
        accountId,
        institutionId: nlpParsed.institutionId,
        direction: nlpParsed.direction,
        amountVnd: nlpParsed.amountVnd,
        note: nlpParsed.note,
        rawSourceText: rawText,
        source: 'NLP',
        occurredAt,
        isReimbursable: nlpParsed.isReimbursable,
        isTransferHint: nlpParsed.isTransferHint,
        isRefundHint: nlpParsed.isRefundHint,
        forceConfirmed: !nlpParsed.isTransferHint && !nlpParsed.isRefundHint,
      });

      res.status(201).json({
        parsedBy: 'VIETNAMESE_NLP',
        ...result,
      });
      return;
    }

    // 3. Optional Hybrid Gemini Fallback if user configured their Gemini API Key
    if (req.user!.gemini_api_key) {
      const aiParsed = await parseWithGeminiFallback(rawText, req.user!.gemini_api_key);
      if (aiParsed) {
        let matchedCatId: string | null = null;
        if (aiParsed.categorySlug && workspaceId) {
          const catRow = db
            .prepare(
              'SELECT id FROM categories WHERE user_id = ? AND workspace_id = ? AND slug = ?'
            )
            .get(userId, workspaceId, aiParsed.categorySlug) as { id: string } | undefined;
          matchedCatId = catRow?.id ?? null;
        }

        const result = ingestAndCleanTransaction(db, {
          userId,
          workspaceId,
          accountId,
          institutionId: aiParsed.walletHint,
          categoryId: matchedCatId,
          direction: aiParsed.direction,
          amountVnd: aiParsed.amountVnd,
          note: aiParsed.note,
          rawSourceText: rawText,
          source: 'NLP',
          occurredAt,
          isReimbursable: aiParsed.isReimbursable,
          forceConfirmed: true,
        });

        res.status(201).json({
          parsedBy: 'GEMINI_AI',
          ...result,
        });
        return;
      }
    }

    res.status(422).json({
      error:
        'Chưa nhận diện được số tiền trong câu. Thử gõ kèm con số như: "phở 45k tiền mặt" hoặc "đổ xăng 60k momo".',
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Lỗi ghi nhận giao dịch.',
    });
  }
});

financeRouter.get('/transactions', (req: AuthedRequest, res) => {
  const db = getDb();
  const workspaceId =
    typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const typeFilter =
    typeof req.query.type === 'string' ? req.query.type : undefined;
  const reimbursableOnly = req.query.reimbursable === '1';
  const limit = Math.min(
    300,
    Math.max(1, Number.parseInt(String(req.query.limit ?? '100'), 10) || 100)
  );

  const clauses: string[] = ['t.user_id = ?', "t.review_status != 'IGNORED'"];
  const args: Array<string | number> = [req.user!.id];

  if (workspaceId) {
    clauses.push('t.workspace_id = ?');
    args.push(workspaceId);
  }
  if (typeFilter && ['EXPENSE', 'INCOME', 'TRANSFER'].includes(typeFilter)) {
    clauses.push('t.type = ?');
    args.push(typeFilter);
  }
  if (reimbursableOnly) {
    clauses.push('t.is_reimbursable = 1');
  }

  args.push(limit);

  const rows = db
    .prepare(
      `SELECT
         t.*,
         a.name as account_name,
         a.kind as account_kind,
         c.name as category_name,
         c.slug as category_slug,
         c.color as category_color
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY t.occurred_at DESC, t.created_at DESC
       LIMIT ?`
    )
    .all(...args) as Array<Record<string, unknown>>;

  const links = db
    .prepare(
      `SELECT rl.*, ref.note as refund_note, ref.counterparty as refund_counterparty, ref.occurred_at as refund_date,
              exp.note as expense_note
       FROM reimbursement_links rl
       JOIN transactions ref ON ref.id = rl.refund_tx_id
       JOIN transactions exp ON exp.id = rl.expense_tx_id
       WHERE rl.user_id = ?`
    )
    .all(req.user!.id);

  const enrichedRows = attachHistoricalBalances(db, req.user!.id, rows);

  res.json({
    transactions: enrichedRows,
    reimbursementLinks: links,
  });
});

financeRouter.get('/stats', (req: AuthedRequest, res) => {
  const db = getDb();
  const workspaceId =
    typeof req.query.workspaceId === 'string' && req.query.workspaceId
      ? req.query.workspaceId
      : undefined;
  const monthKey =
    typeof req.query.month === 'string' && req.query.month ? req.query.month : undefined;

  try {
    const stats = computeMonthlyStatsAndCalendar(db, {
      userId: req.user!.id,
      workspaceId,
      monthKey,
    });
    res.json({ stats });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể tải thống kê thu chi.',
    });
  }
});

financeRouter.delete('/transactions/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const tx = db
    .prepare('SELECT id, account_id, type, amount_vnd FROM transactions WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as
    | { id: string; account_id: string; type: string; amount_vnd: number }
    | undefined;

  if (!tx) {
    res.status(404).json({ error: 'Không tìm thấy giao dịch.' });
    return;
  }

  db.transaction(() => {
    if (tx.type === 'EXPENSE') {
      db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ?').run(
        tx.amount_vnd,
        tx.account_id
      );
    } else if (tx.type === 'INCOME') {
      db.prepare('UPDATE accounts SET balance_vnd = balance_vnd - ? WHERE id = ?').run(
        tx.amount_vnd,
        tx.account_id
      );
    }
    db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(
      tx.id,
      req.user!.id
    );
  })();

  res.json({ ok: true });
});

// 60-Second Daily Swipe Review Queue
financeRouter.get('/review-queue', (req: AuthedRequest, res) => {
  const db = getDb();
  const workspaceId =
    typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;

  const args: string[] = [req.user!.id];
  let wsClause = '';
  if (workspaceId) {
    wsClause = 'AND t.workspace_id = ?';
    args.push(workspaceId);
  }

  const cards = db
    .prepare(
      `SELECT
         t.*,
         a.name as account_name,
         a.kind as account_kind,
         w.name as workspace_name,
         c.name as suggested_category_name,
         c.slug as suggested_category_slug,
         c.color as suggested_category_color
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN workspaces w ON w.id = t.workspace_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = ? AND t.review_status = 'NEEDS_REVIEW' ${wsClause}
       ORDER BY t.occurred_at DESC`
    )
    .all(...args);

  const openReimbursables = db
    .prepare(
      `SELECT id, note, counterparty, amount_vnd, net_amount_vnd, expected_self_share_vnd, occurred_at
       FROM transactions
       WHERE user_id = ? AND type = 'EXPENSE' AND is_reimbursable = 1 AND net_amount_vnd > 0 AND review_status != 'IGNORED'
       ORDER BY occurred_at DESC`
    )
    .all(req.user!.id);

  res.json({
    cards,
    openReimbursables,
  });
});

financeRouter.post('/review/:id/decide', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const txId = String(req.params.id);
  const {
    action,
    categoryId,
    learnRule = true,
    ruleKeyword,
    isReimbursable,
    expectedSelfShareVnd,
    counterAccountId,
    reimburseExpenseTxId,
  } = req.body as {
    action: 'CONFIRM' | 'TRANSFER' | 'REIMBURSE_LINK' | 'IGNORE';
    categoryId?: string;
    learnRule?: boolean;
    ruleKeyword?: string;
    isReimbursable?: boolean;
    expectedSelfShareVnd?: number | null;
    counterAccountId?: string;
    reimburseExpenseTxId?: string;
  };

  const tx = db
    .prepare('SELECT * FROM transactions WHERE id = ? AND user_id = ?')
    .get(txId, userId) as
    | {
        id: string;
        workspace_id: string;
        category_id: string | null;
        counterparty: string | null;
        counterparty_account: string | null;
        note: string | null;
      }
    | undefined;

  if (!tx) {
    res.status(404).json({ error: 'Không tìm thấy thẻ giao dịch cần duyệt.' });
    return;
  }

  try {
    if (action === 'IGNORE') {
      db.prepare(
        "UPDATE transactions SET review_status = 'IGNORED' WHERE id = ? AND user_id = ?"
      ).run(txId, userId);
      res.json({ ok: true, action: 'IGNORE' });
      return;
    }

    if (action === 'TRANSFER') {
      markTransactionAsInternalTransfer(db, userId, txId, counterAccountId);
      res.json({ ok: true, action: 'TRANSFER' });
      return;
    }

    if (action === 'REIMBURSE_LINK') {
      if (!reimburseExpenseTxId) {
        res.status(400).json({ error: 'Vui lòng chọn khoản chi hộ cần khấu trừ.' });
        return;
      }
      const linkResult = linkReimbursement(db, {
        userId,
        expenseTxId: reimburseExpenseTxId,
        refundTxId: txId,
      });
      res.json({ ok: true, action: 'REIMBURSE_LINK', linkResult });
      return;
    }

    // Default: CONFIRM (with optional category override & Personal Auto-Rule learning)
    const finalCategoryId = categoryId ?? tx.category_id;
    db.prepare(
      `UPDATE transactions
       SET category_id = ?,
           review_status = 'CONFIRMED',
           confidence = 1.0,
           is_reimbursable = COALESCE(?, is_reimbursable),
           expected_self_share_vnd = COALESCE(?, expected_self_share_vnd)
       WHERE id = ? AND user_id = ?`
    ).run(
      finalCategoryId,
      typeof isReimbursable === 'boolean' ? (isReimbursable ? 1 : 0) : null,
      expectedSelfShareVnd !== undefined ? expectedSelfShareVnd : null,
      txId,
      userId
    );

    let learnedRule = null;
    if (learnRule && finalCategoryId) {
      learnedRule = learnPersonalAutoRule(db, {
        userId,
        workspaceId: tx.workspace_id,
        categoryId: finalCategoryId,
        counterparty: tx.counterparty,
        counterpartyAccount: tx.counterparty_account,
        note: tx.note,
        explicitKeyword: ruleKeyword,
      });
    }

    res.json({
      ok: true,
      action: 'CONFIRM',
      learnedRule,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể xử lý thẻ giao dịch.',
    });
  }
});

// Reimbursements & Chi hộ management
financeRouter.post('/transactions/:id/toggle-reimbursable', (req: AuthedRequest, res) => {
  const db = getDb();
  const { isReimbursable, expectedSelfShareVnd } = req.body as {
    isReimbursable: boolean;
    expectedSelfShareVnd?: number | null;
  };

  const txId = String(req.params.id);
  const tx = db
    .prepare('SELECT id FROM transactions WHERE id = ? AND user_id = ?')
    .get(txId, req.user!.id);
  if (!tx) {
    res.status(404).json({ error: 'Không tìm thấy giao dịch.' });
    return;
  }

  db.prepare(
    'UPDATE transactions SET is_reimbursable = ?, expected_self_share_vnd = ? WHERE id = ? AND user_id = ?'
  ).run(
    isReimbursable ? 1 : 0,
    expectedSelfShareVnd ?? null,
    txId,
    req.user!.id
  );

  res.json({ ok: true });
});

financeRouter.post('/reimbursements/link', (req: AuthedRequest, res) => {
  const db = getDb();
  const { expenseTxId, refundTxId, allocatedVnd } = req.body as {
    expenseTxId?: string;
    refundTxId?: string;
    allocatedVnd?: number;
  };

  if (!expenseTxId || !refundTxId) {
    res.status(400).json({ error: 'Thiếu mã giao dịch chi hộ hoặc giao dịch hoàn tiền.' });
    return;
  }

  try {
    const result = linkReimbursement(db, {
      userId: req.user!.id,
      expenseTxId,
      refundTxId,
      allocatedVnd,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể gắn link hoàn tiền.',
    });
  }
});

financeRouter.delete('/reimbursements/:linkId', (req: AuthedRequest, res) => {
  const db = getDb();
  try {
    unlinkReimbursement(db, req.user!.id, String(req.params.linkId));
    res.json({ ok: true });
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : 'Không thể gỡ liên kết hoàn tiền.',
    });
  }
});

// Commitments: Fixed Savings, Fixed Bills & Sinking Funds
financeRouter.post('/commitments', (req: AuthedRequest, res) => {
  const db = getDb();
  const {
    workspaceId,
    kind,
    name,
    targetAmountVnd,
    accumulatedVnd,
    monthlySliceVnd,
    monthsToGoal,
    dueDayOfMonth,
    targetDate,
  } = req.body as {
    workspaceId?: string;
    kind?: 'FIXED_SAVING' | 'FIXED_BILL' | 'SINKING_FUND';
    name?: string;
    targetAmountVnd?: number;
    accumulatedVnd?: number;
    monthlySliceVnd?: number;
    monthsToGoal?: number;
    dueDayOfMonth?: number;
    targetDate?: string;
  };

  if (!workspaceId || !kind || !name?.trim()) {
    res.status(400).json({ error: 'Vui lòng điền đủ tên và loại quỹ/hóa đơn.' });
    return;
  }

  const ws = db
    .prepare('SELECT id FROM workspaces WHERE id = ? AND user_id = ?')
    .get(workspaceId, req.user!.id);
  if (!ws) {
    res.status(404).json({ error: 'Workspace không tồn tại.' });
    return;
  }

  const target = Math.max(0, Math.round(targetAmountVnd ?? monthlySliceVnd ?? 0));
  const accum = Math.max(0, Math.round(accumulatedVnd ?? 0));
  const computedSlice =
    typeof monthlySliceVnd === 'number' && monthlySliceVnd > 0
      ? Math.round(monthlySliceVnd)
      : monthsToGoal && monthsToGoal > 0
        ? Math.round(Math.max(0, target - accum) / monthsToGoal)
        : target;

  const id = generateId('cmt');
  db.prepare(
    `INSERT INTO commitments (
      id, user_id, workspace_id, kind, name, target_amount_vnd,
      accumulated_vnd, monthly_slice_vnd, due_day_of_month, target_date, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    id,
    req.user!.id,
    workspaceId,
    kind,
    name.trim(),
    target,
    accum,
    computedSlice,
    dueDayOfMonth ?? null,
    targetDate ?? null,
    new Date().toISOString()
  );

  const created = db.prepare('SELECT * FROM commitments WHERE id = ?').get(id);
  res.status(201).json({ commitment: created });
});

financeRouter.delete('/commitments/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM commitments WHERE id = ? AND user_id = ?').run(
    String(req.params.id),
    req.user!.id
  );
  res.json({ ok: true });
});

// Personal Auto-Rules management
financeRouter.delete('/rules/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM auto_rules WHERE id = ? AND user_id = ?').run(
    String(req.params.id),
    req.user!.id
  );
  res.json({ ok: true });
});

// Weekly Quick Cash Reconcile ("Khớp số dư tiền mặt thông minh")
financeRouter.post('/reconcile-cash', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const { accountId, actualCashVnd } = req.body as {
    accountId?: string;
    actualCashVnd?: number;
  };

  if (typeof actualCashVnd !== 'number' || actualCashVnd < 0) {
    res.status(400).json({ error: 'Số tiền mặt thực tế không hợp lệ.' });
    return;
  }

  const cashAcc = accountId
    ? (db
        .prepare('SELECT id, workspace_id, name, balance_vnd FROM accounts WHERE id = ? AND user_id = ?')
        .get(accountId, userId) as
        | { id: string; workspace_id: string; name: string; balance_vnd: number }
        | undefined)
    : (db
        .prepare(
          "SELECT id, workspace_id, name, balance_vnd FROM accounts WHERE user_id = ? AND kind = 'CASH' ORDER BY created_at ASC LIMIT 1"
        )
        .get(userId) as
        | { id: string; workspace_id: string; name: string; balance_vnd: number }
        | undefined);

  if (!cashAcc) {
    res.status(404).json({ error: 'Không tìm thấy ví Tiền mặt để đối soát.' });
    return;
  }

  const actual = Math.round(actualCashVnd);
  const book = cashAcc.balance_vnd;
  const diff = actual - book; // negative means cash missing (unrecorded petty cash spent!)

  let adjustmentTxId: string | null = null;
  const nowIso = new Date().toISOString();

  db.transaction(() => {
    if (diff < 0) {
      const pettyCat = db
        .prepare(
          "SELECT id FROM categories WHERE user_id = ? AND workspace_id = ? AND slug = 'petty_cash' LIMIT 1"
        )
        .get(userId, cashAcc.workspace_id) as { id: string } | undefined;

      const missingVnd = Math.abs(diff);
      adjustmentTxId = generateId('tx');
      db.prepare(
        `INSERT INTO transactions (
          id, user_id, workspace_id, account_id, category_id, type,
          amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
          raw_source_text, source, confidence, review_status, transfer_pair_id,
          is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, 'EXPENSE', ?, ?, NULL, NULL, ?, NULL, 'RECONCILE', 1.0, 'CONFIRMED', NULL, 0, NULL, ?, NULL, ?)`
      ).run(
        adjustmentTxId,
        userId,
        cashAcc.workspace_id,
        cashAcc.id,
        pettyCat?.id ?? null,
        missingVnd,
        missingVnd,
        `Khớp ví tiền mặt cuối tuần (Sổ: ${book.toLocaleString('vi-VN')}đ -> Thực tế: ${actual.toLocaleString('vi-VN')}đ)`,
        nowIso,
        nowIso
      );
    } else if (diff > 0) {
      const incomeCat = db
        .prepare(
          "SELECT id FROM categories WHERE user_id = ? AND workspace_id = ? AND kind = 'INCOME' LIMIT 1"
        )
        .get(userId, cashAcc.workspace_id) as { id: string } | undefined;

      adjustmentTxId = generateId('tx');
      db.prepare(
        `INSERT INTO transactions (
          id, user_id, workspace_id, account_id, category_id, type,
          amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
          raw_source_text, source, confidence, review_status, transfer_pair_id,
          is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, 'INCOME', ?, ?, NULL, NULL, ?, NULL, 'RECONCILE', 1.0, 'CONFIRMED', NULL, 0, NULL, ?, NULL, ?)`
      ).run(
        adjustmentTxId,
        userId,
        cashAcc.workspace_id,
        cashAcc.id,
        incomeCat?.id ?? null,
        diff,
        diff,
        `Điều chỉnh tăng tiền mặt thực tế trong bóp (+${diff.toLocaleString('vi-VN')}đ)`,
        nowIso,
        nowIso
      );
    }

    db.prepare('UPDATE accounts SET balance_vnd = ? WHERE id = ? AND user_id = ?').run(
      actual,
      cashAcc.id,
      userId
    );

    db.prepare(
      `INSERT INTO cash_reconciliations (
        id, user_id, workspace_id, account_id, book_balance_vnd, actual_balance_vnd, diff_vnd, adjustment_tx_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      generateId('rec'),
      userId,
      cashAcc.workspace_id,
      cashAcc.id,
      book,
      actual,
      diff,
      adjustmentTxId,
      nowIso
    );
  })();

  const updatedDashboard = computeSafeToSpendDashboard(db, {
    userId,
    workspaceId: cashAcc.workspace_id,
  });

  res.json({
    ok: true,
    bookBalanceVnd: book,
    actualBalanceVnd: actual,
    diffVnd: diff,
    adjustmentTxId,
    pettyCashLeakage: updatedDashboard.pettyCashLeakage,
  });
});

// UTF-8 BOM CSV Export (Excel & Google Sheets friendly for Vietnamese diacritics)
financeRouter.get('/export.csv', (req: AuthedRequest, res) => {
  const db = getDb();
  const workspaceId =
    typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;

  const args: string[] = [req.user!.id];
  let wsFilter = '';
  if (workspaceId) {
    wsFilter = 'AND t.workspace_id = ?';
    args.push(workspaceId);
  }

  const rows = db
    .prepare(
      `SELECT
         t.occurred_at,
         w.name as workspace_name,
         a.name as account_name,
         t.type,
         COALESCE(c.name, 'Chuyển ví nội bộ') as category_name,
         t.amount_vnd,
         t.net_amount_vnd,
         t.counterparty,
         t.note,
         t.source,
         t.review_status,
         t.is_reimbursable
       FROM transactions t
       JOIN workspaces w ON w.id = t.workspace_id
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = ? AND t.review_status != 'IGNORED' ${wsFilter}
       ORDER BY t.occurred_at DESC`
    )
    .all(...args) as Array<Record<string, unknown>>;

  const esc = (val: unknown) => {
    const str = val === null || val === undefined ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const header = [
    'Thoi_Gian',
    'Workspace',
    'Vi_Tai_Khoan',
    'Loai_GD',
    'Hang_Muc',
    'So_Tien_Goc_VND',
    'Chi_Thuc_Net_VND',
    'Doi_Tac',
    'Ghi_Chu',
    'Nguon_Thu_Thap',
    'Trang_Thai',
    'Chi_Ho',
  ].join(',');

  const lines = rows.map((r) =>
    [
      r.occurred_at,
      r.workspace_name,
      r.account_name,
      r.type,
      r.category_name,
      r.amount_vnd,
      r.net_amount_vnd,
      r.counterparty,
      r.note,
      r.source,
      r.review_status,
      r.is_reimbursable ? 'Co' : 'Khong',
    ]
      .map(esc)
      .join(',')
  );

  const csvWithBom = `\uFEFF${[header, ...lines].join('\r\n')}`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="so-chi-tieu-${new Date().toISOString().slice(0, 10)}.csv"`
  );
  res.send(csvWithBom);
});

financeRouter.get('/backup', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;

  const payload = {
    app: 'so-thu-chi',
    exportedAt: new Date().toISOString(),
    workspaces: db.prepare('SELECT * FROM workspaces WHERE user_id = ?').all(userId),
    accounts: db.prepare('SELECT * FROM accounts WHERE user_id = ?').all(userId),
    categories: db.prepare('SELECT * FROM categories WHERE user_id = ?').all(userId),
    commitments: db.prepare('SELECT * FROM commitments WHERE user_id = ?').all(userId),
    autoRules: db.prepare('SELECT * FROM auto_rules WHERE user_id = ?').all(userId),
    debts: db.prepare('SELECT * FROM debts WHERE user_id = ?').all(userId),
    transactions: db
      .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY occurred_at DESC')
      .all(userId),
    reimbursementLinks: db
      .prepare('SELECT * FROM reimbursement_links WHERE user_id = ?')
      .all(userId),
  };

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="so-thu-chi-backup-${new Date().toISOString().slice(0, 10)}.json"`
  );
  res.send(JSON.stringify(payload, null, 2));
});
