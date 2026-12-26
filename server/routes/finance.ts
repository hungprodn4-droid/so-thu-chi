import { Router } from 'express';
import { getDb } from '../db/schema.ts';
import { parseWithGeminiFallback } from '../engine/aiFallback.ts';
import {
  attachHistoricalBalances,
  computeMonthlyStatsAndCalendar,
} from '../engine/analytics.ts';
import {
  ensureCreditRepayCategory,
  ingestAndCleanTransaction,
  linkReimbursement,
  markTransactionAsInternalTransfer,
  recalculateReimbursementNetAmounts,
  unlinkReimbursement,
} from '../engine/antiDoubleCount.ts';
import { parseBankNotification } from '../engine/bankParser.ts';
import { learnPersonalAutoRule } from '../engine/categorizer.ts';
import { computeSafeToSpendDashboard } from '../engine/proactiveControl.ts';
import { importMbBankStatementToAccount } from '../engine/statementCsvParser.ts';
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
      'SELECT id, workspace_id, name, kind, institution_id, account_number_hint, balance_vnd, credit_limit_vnd, statement_day, due_day, color FROM accounts WHERE user_id = ? ORDER BY created_at ASC'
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
             a.color as account_color,
             c.name as category_name,
             c.slug as category_slug,
             c.icon as category_icon,
             c.color as category_color
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           LEFT JOIN categories c ON c.id = t.category_id
           WHERE t.user_id = ? AND t.workspace_id = ? AND t.review_status != 'IGNORED'
           ORDER BY t.occurred_at DESC, t.created_at DESC
           LIMIT 60`
        )
        .all(userId, targetWsId) as Array<Record<string, unknown>>)
    : [];

  const recentTransactions = attachHistoricalBalances(db, userId, txRows);

  const reimbursementLinks = db
    .prepare(
      `SELECT rl.*, ref.note as refund_note, ref.counterparty as refund_counterparty, ref.occurred_at as refund_date,
              exp.note as expense_note
       FROM reimbursement_links rl
       JOIN transactions ref ON ref.id = rl.refund_tx_id
       JOIN transactions exp ON exp.id = rl.expense_tx_id
       WHERE rl.user_id = ?`
    )
    .all(userId);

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
    reimbursementLinks,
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
      'SELECT id, workspace_id, name, kind, institution_id, account_number_hint, balance_vnd, credit_limit_vnd, statement_day, due_day, color FROM accounts WHERE user_id = ? ORDER BY created_at ASC'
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
    color,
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
    color?: string | null;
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
      balance_vnd, credit_limit_vnd, statement_day, due_day, color, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
    color?.trim() || null,
    new Date().toISOString()
  );

  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
  res.status(201).json({ account });
});

financeRouter.patch('/accounts/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const accId = String(req.params.id);
  const { name, balanceVnd, accountNumberHint, creditLimitVnd, statementDay, dueDay, color } =
    req.body as {
      name?: string;
      balanceVnd?: number;
      accountNumberHint?: string | null;
      creditLimitVnd?: number;
      statementDay?: number | null;
      dueDay?: number | null;
      color?: string | null;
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
  if (color !== undefined) {
    db.prepare('UPDATE accounts SET color = ? WHERE id = ? AND user_id = ?').run(
      color ? color.trim() : null,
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

financeRouter.post('/categories', (req: AuthedRequest, res) => {
  const db = getDb();
  const { workspaceId, name, kind, icon, color, monthlyBudgetVnd } = req.body as {
    workspaceId?: string;
    name?: string;
    kind?: 'EXPENSE' | 'INCOME';
    icon?: string;
    color?: string;
    monthlyBudgetVnd?: number;
  };

  const cleanName = (name ?? '').trim();
  if (!cleanName) {
    res.status(400).json({ error: 'Vui lòng nhập tên danh mục.' });
    return;
  }

  const finalKind: 'EXPENSE' | 'INCOME' = kind === 'INCOME' ? 'INCOME' : 'EXPENSE';
  const ws = workspaceId
    ? (db
        .prepare('SELECT id FROM workspaces WHERE id = ? AND user_id = ?')
        .get(workspaceId, req.user!.id) as { id: string } | undefined)
    : (db
        .prepare(
          'SELECT id FROM workspaces WHERE user_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1'
        )
        .get(req.user!.id) as { id: string } | undefined);

  if (!ws) {
    res.status(404).json({ error: 'Không tìm thấy sổ chi tiêu.' });
    return;
  }

  const id = generateId('cat');
  const slug = `custom_${id.slice(-8)}`;
  const finalIcon = (icon ?? '').trim() || (finalKind === 'INCOME' ? '💰' : '🧾');
  const finalColor =
    (color ?? '').trim() || (finalKind === 'INCOME' ? '#00A88F' : '#EE4D2D');
  const finalBudget =
    finalKind === 'EXPENSE' && typeof monthlyBudgetVnd === 'number' && monthlyBudgetVnd >= 0
      ? Math.round(monthlyBudgetVnd)
      : 0;

  db.prepare(
    `INSERT INTO categories (id, user_id, workspace_id, slug, name, kind, icon, color, monthly_budget_vnd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.user!.id, ws.id, slug, cleanName, finalKind, finalIcon, finalColor, finalBudget);

  const created = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  res.status(201).json({ category: created });
});

financeRouter.patch('/categories/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const { monthlyBudgetVnd, name, icon, color, kind } = req.body as {
    monthlyBudgetVnd?: number;
    name?: string;
    icon?: string;
    color?: string;
    kind?: 'EXPENSE' | 'INCOME';
  };

  const cat = db
    .prepare('SELECT id, workspace_id, kind FROM categories WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as
    | { id: string; workspace_id: string; kind: 'EXPENSE' | 'INCOME' }
    | undefined;
  if (!cat) {
    res.status(404).json({ error: 'Không tìm thấy danh mục.' });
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
  if (typeof icon === 'string' && icon.trim()) {
    db.prepare('UPDATE categories SET icon = ? WHERE id = ? AND user_id = ?').run(
      icon.trim(),
      req.params.id,
      req.user!.id
    );
  }
  if (typeof color === 'string' && color.trim()) {
    db.prepare('UPDATE categories SET color = ? WHERE id = ? AND user_id = ?').run(
      color.trim(),
      req.params.id,
      req.user!.id
    );
  }
  if (kind === 'EXPENSE' || kind === 'INCOME') {
    db.prepare('UPDATE categories SET kind = ? WHERE id = ? AND user_id = ?').run(
      kind,
      req.params.id,
      req.user!.id
    );
  }

  const updated = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  res.json({ category: updated });
});

financeRouter.delete('/categories/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const catId = String(req.params.id);
  const cat = db
    .prepare('SELECT id, workspace_id, kind FROM categories WHERE id = ? AND user_id = ?')
    .get(catId, req.user!.id) as
    | { id: string; workspace_id: string; kind: 'EXPENSE' | 'INCOME' }
    | undefined;

  if (!cat) {
    res.status(404).json({ error: 'Không tìm thấy danh mục.' });
    return;
  }

  const countRow = db
    .prepare(
      'SELECT COUNT(*) as cnt FROM categories WHERE user_id = ? AND workspace_id = ? AND kind = ?'
    )
    .get(req.user!.id, cat.workspace_id, cat.kind) as { cnt: number };

  if (countRow.cnt <= 1) {
    res.status(400).json({
      error: `Mỗi sổ cần giữ lại ít nhất 1 danh mục ${cat.kind === 'EXPENSE' ? 'Chi' : 'Thu'}.`,
    });
    return;
  }

  db.prepare('DELETE FROM categories WHERE id = ? AND user_id = ?').run(catId, req.user!.id);
  res.json({ ok: true });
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
         c.icon as category_icon,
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

// Direct manual transaction creation (accurate categoryId, accountId, isReimbursable, occurredAt)
financeRouter.post('/transactions', (req: AuthedRequest, res) => {
  const db = getDb();
  const {
    workspaceId,
    accountId,
    categoryId,
    type,
    amountVnd,
    note,
    occurredAt,
    isReimbursable,
  } = req.body as {
    workspaceId?: string;
    accountId?: string;
    categoryId?: string | null;
    type?: 'EXPENSE' | 'INCOME';
    amountVnd?: number;
    note?: string;
    occurredAt?: string;
    isReimbursable?: boolean;
  };

  if (!amountVnd || !Number.isFinite(amountVnd) || amountVnd <= 0) {
    res.status(400).json({ error: 'Vui lòng nhập số tiền lớn hơn 0đ.' });
    return;
  }

  const direction: 'EXPENSE' | 'INCOME' = type === 'INCOME' ? 'INCOME' : 'EXPENSE';

  let cleanNote = (note ?? '').trim();
  if (!cleanNote && categoryId) {
    const cat = db
      .prepare('SELECT name FROM categories WHERE id = ? AND user_id = ?')
      .get(categoryId, req.user!.id) as { name: string } | undefined;
    cleanNote = cat?.name ?? '';
  }
  if (!cleanNote) {
    cleanNote = direction === 'INCOME' ? 'Khoản thu' : 'Khoản chi';
  }

  try {
    const result = ingestAndCleanTransaction(db, {
      userId: req.user!.id,
      workspaceId,
      accountId,
      categoryId: categoryId ?? null,
      direction,
      amountVnd: Math.round(amountVnd),
      note: cleanNote,
      source: 'MANUAL',
      occurredAt,
      isReimbursable: direction === 'EXPENSE' && Boolean(isReimbursable),
      forceConfirmed: true,
    });

    // If user backdated the transaction, clear cached balance_after_vnd on that wallet so historical balances stay exact
    const txAccId = typeof result.transaction?.account_id === 'string' ? result.transaction.account_id : null;
    if (occurredAt && txAccId && Date.parse(occurredAt) < Date.now() - 60_000) {
      db.prepare(
        'UPDATE transactions SET balance_after_vnd = NULL WHERE user_id = ? AND account_id = ?'
      ).run(req.user!.id, txAccId);
    }

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể lưu giao dịch.',
    });
  }
});

// Clear transactions with 3 flexible scopes:
// - ACCOUNTS: selectively delete transactions from checked wallets/cards (e.g. only Credit Cards, or all EXCEPT Credit Cards!)
// - WORKSPACE: delete transactions in a single workspace
// - ALL: delete all transactions across every workspace
financeRouter.post('/transactions/clear-all', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const {
    scope = 'ALL',
    workspaceId,
    accountIds,
    resetBalancesToZero = false,
  } = req.body as {
    scope?: 'ALL' | 'WORKSPACE' | 'ACCOUNTS';
    workspaceId?: string;
    accountIds?: string[];
    resetBalancesToZero?: boolean;
  };

  if (scope === 'ACCOUNTS') {
    const cleanIds = Array.isArray(accountIds)
      ? Array.from(new Set(accountIds.map((id) => String(id).trim()).filter(Boolean)))
      : [];
    if (cleanIds.length === 0) {
      res.status(400).json({ error: 'Vui lòng tích chọn ít nhất 1 ví hoặc thẻ cần xóa giao dịch.' });
      return;
    }

    const placeholders = cleanIds.map(() => '?').join(', ');
    const ownedAccounts = db
      .prepare(`SELECT id, name FROM accounts WHERE user_id = ? AND id IN (${placeholders})`)
      .all(userId, ...cleanIds) as Array<{ id: string; name: string }>;

    if (ownedAccounts.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy ví/thẻ hợp lệ để xóa.' });
      return;
    }

    const ownedIds = ownedAccounts.map((a) => a.id);
    const ownedPh = ownedIds.map(() => '?').join(', ');

    let deletedTransactions = 0;
    db.transaction(() => {
      db.prepare(
        `DELETE FROM reimbursement_links
         WHERE user_id = ?
           AND (
             expense_tx_id IN (SELECT id FROM transactions WHERE user_id = ? AND account_id IN (${ownedPh}))
             OR refund_tx_id IN (SELECT id FROM transactions WHERE user_id = ? AND account_id IN (${ownedPh}))
           )`
      ).run(userId, userId, ...ownedIds, userId, ...ownedIds);

      const delRes = db
        .prepare(`DELETE FROM transactions WHERE user_id = ? AND account_id IN (${ownedPh})`)
        .run(userId, ...ownedIds);
      deletedTransactions = delRes.changes;

      if (resetBalancesToZero) {
        db.prepare(`UPDATE accounts SET balance_vnd = 0 WHERE user_id = ? AND id IN (${ownedPh})`).run(
          userId,
          ...ownedIds
        );
      }
    })();

    res.json({
      ok: true,
      scope: 'ACCOUNTS',
      accountNames: ownedAccounts.map((a) => a.name),
      deletedTransactions,
      resetBalancesToZero: Boolean(resetBalancesToZero),
    });
    return;
  }

  if (scope === 'WORKSPACE') {
    if (!workspaceId) {
      res.status(400).json({ error: 'Thiếu mã sổ cần xóa giao dịch.' });
      return;
    }
    const ws = db
      .prepare('SELECT id, name FROM workspaces WHERE id = ? AND user_id = ?')
      .get(workspaceId, userId) as { id: string; name: string } | undefined;
    if (!ws) {
      res.status(404).json({ error: 'Không tìm thấy sổ chi tiêu.' });
      return;
    }

    let deletedTransactions = 0;
    db.transaction(() => {
      db.prepare(
        `DELETE FROM reimbursement_links
         WHERE user_id = ?
           AND (
             expense_tx_id IN (SELECT id FROM transactions WHERE user_id = ? AND workspace_id = ?)
             OR refund_tx_id IN (SELECT id FROM transactions WHERE user_id = ? AND workspace_id = ?)
           )`
      ).run(userId, userId, ws.id, userId, ws.id);

      const delRes = db
        .prepare('DELETE FROM transactions WHERE user_id = ? AND workspace_id = ?')
        .run(userId, ws.id);
      deletedTransactions = delRes.changes;

      if (resetBalancesToZero) {
        db.prepare('UPDATE accounts SET balance_vnd = 0 WHERE user_id = ? AND workspace_id = ?').run(
          userId,
          ws.id
        );
      }
    })();

    res.json({
      ok: true,
      scope: 'WORKSPACE',
      workspaceName: ws.name,
      deletedTransactions,
      resetBalancesToZero: Boolean(resetBalancesToZero),
    });
    return;
  }

  let deletedTransactions = 0;
  db.transaction(() => {
    db.prepare('DELETE FROM reimbursement_links WHERE user_id = ?').run(userId);
    const delRes = db.prepare('DELETE FROM transactions WHERE user_id = ?').run(userId);
    deletedTransactions = delRes.changes;

    if (resetBalancesToZero) {
      db.prepare('UPDATE accounts SET balance_vnd = 0 WHERE user_id = ?').run(userId);
    }
  })();

  res.json({
    ok: true,
    scope: 'ALL',
    deletedTransactions,
    resetBalancesToZero: Boolean(resetBalancesToZero),
  });
});

// Import MB Bank Statement CSV directly into a chosen wallet (deduplicated, smart anti-double-counting!)
financeRouter.post('/import-statement-csv', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const {
    accountId,
    csvText,
    treatSelfTransfersAsTransfer = true,
    syncClosingBalance = true,
  } = req.body as {
    accountId?: string;
    csvText?: string;
    treatSelfTransfersAsTransfer?: boolean;
    syncClosingBalance?: boolean;
  };

  if (!accountId || !csvText || csvText.trim().length < 20) {
    res.status(400).json({ error: 'Vui lòng chọn ví đích và tải file sao kê (.csv) hợp lệ.' });
    return;
  }

  try {
    const result = importMbBankStatementToAccount(db, {
      userId,
      accountId,
      csvText,
      treatSelfTransfersAsTransfer,
      syncClosingBalance,
    });
    res.status(201).json({ ok: true, result });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể nhập file sao kê CSV.',
    });
  }
});

// Direct Wallet-to-Wallet Transfer (Chuyển ví: deducts source wallet, credits destination wallet, 0đ expense/income!)
financeRouter.post('/transfers', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const { fromAccountId, toAccountId, amountVnd, note, occurredAt } = req.body as {
    fromAccountId?: string;
    toAccountId?: string;
    amountVnd?: number;
    note?: string;
    occurredAt?: string;
  };

  if (!fromAccountId || !toAccountId) {
    res.status(400).json({ error: 'Vui lòng chọn ví nguồn và ví nhận.' });
    return;
  }
  if (fromAccountId === toAccountId) {
    res.status(400).json({ error: 'Ví nguồn và ví nhận phải khác nhau.' });
    return;
  }
  if (!amountVnd || !Number.isFinite(amountVnd) || amountVnd <= 0) {
    res.status(400).json({ error: 'Số tiền chuyển ví phải lớn hơn 0đ.' });
    return;
  }

  const fromAcc = db
    .prepare('SELECT id, workspace_id, name, kind FROM accounts WHERE id = ? AND user_id = ?')
    .get(fromAccountId, userId) as
    | { id: string; workspace_id: string; name: string; kind: string }
    | undefined;
  const toAcc = db
    .prepare('SELECT id, workspace_id, name, kind FROM accounts WHERE id = ? AND user_id = ?')
    .get(toAccountId, userId) as
    | { id: string; workspace_id: string; name: string; kind: string }
    | undefined;

  if (!fromAcc || !toAcc) {
    res.status(404).json({ error: 'Không tìm thấy ví nguồn hoặc ví nhận.' });
    return;
  }

  const cleanAmt = Math.round(amountVnd);
  const tsIso = occurredAt && Number.isFinite(Date.parse(occurredAt))
    ? new Date(occurredAt).toISOString()
    : new Date().toISOString();
  const nowIso = new Date().toISOString();
  const pairId = generateId('pair');
  const outTxId = generateId('tx');
  const inTxId = generateId('tx');
  const userNote = (note ?? '').trim();
  const isToCredit = toAcc.kind === 'CREDIT' && fromAcc.kind !== 'CREDIT';
  const outNote = isToCredit
    ? userNote
      ? `Thanh toán sao kê thẻ ${toAcc.name}: ${userNote}`
      : `Thanh toán sao kê thẻ ${toAcc.name}`
    : userNote
      ? `Chuyển sang ${toAcc.name}: ${userNote}`
      : `Chuyển sang ${toAcc.name}`;
  const inNote = isToCredit
    ? userNote
      ? `Cộng hạn mức từ ${fromAcc.name}: ${userNote}`
      : `Cộng hạn mức từ ${fromAcc.name}`
    : userNote
      ? `Nhận từ ${fromAcc.name}: ${userNote}`
      : `Nhận từ ${fromAcc.name}`;

  db.transaction(() => {
    const outCategoryId = isToCredit
      ? ensureCreditRepayCategory(db, userId, fromAcc.workspace_id)
      : null;
    const outType = isToCredit ? 'EXPENSE' : 'TRANSFER';
    const outNetAmount = isToCredit ? cleanAmt : 0;

    db.prepare('UPDATE accounts SET balance_vnd = balance_vnd - ? WHERE id = ? AND user_id = ?').run(
      cleanAmt,
      fromAcc.id,
      userId
    );
    const updatedFrom = db
      .prepare('SELECT balance_vnd FROM accounts WHERE id = ?')
      .get(fromAcc.id) as { balance_vnd: number };

    db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ? AND user_id = ?').run(
      cleanAmt,
      toAcc.id,
      userId
    );
    const updatedTo = db
      .prepare('SELECT balance_vnd FROM accounts WHERE id = ?')
      .get(toAcc.id) as { balance_vnd: number };

    db.prepare(
      `INSERT INTO transactions (
        id, user_id, workspace_id, account_id, category_id, type,
        amount_vnd, net_amount_vnd, counterparty, note, source, confidence,
        review_status, transfer_pair_id, is_reimbursable, balance_after_vnd, occurred_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', 1.0, 'CONFIRMED', ?, 0, ?, ?, ?)`
    ).run(
      outTxId,
      userId,
      fromAcc.workspace_id,
      fromAcc.id,
      outCategoryId,
      outType,
      cleanAmt,
      outNetAmount,
      toAcc.name,
      outNote,
      pairId,
      updatedFrom.balance_vnd,
      tsIso,
      nowIso
    );

    db.prepare(
      `INSERT INTO transactions (
        id, user_id, workspace_id, account_id, category_id, type,
        amount_vnd, net_amount_vnd, counterparty, note, source, confidence,
        review_status, transfer_pair_id, is_reimbursable, balance_after_vnd, occurred_at, created_at
      ) VALUES (?, ?, ?, ?, NULL, 'TRANSFER', ?, 0, ?, ?, 'MANUAL', 1.0, 'CONFIRMED', ?, 0, ?, ?, ?)`
    ).run(
      inTxId,
      userId,
      toAcc.workspace_id,
      toAcc.id,
      cleanAmt,
      fromAcc.name,
      inNote,
      pairId,
      updatedTo.balance_vnd,
      tsIso,
      nowIso
    );
  })();

  res.status(201).json({
    ok: true,
    pairId,
    amountVnd: cleanAmt,
    fromAccountName: fromAcc.name,
    toAccountName: toAcc.name,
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

// Full Transaction Edit (from Home, Stats Calendar, Stats Top Expenses, or Ledger!)
financeRouter.patch('/transactions/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const txId = String(req.params.id);

  const oldTx = db
    .prepare(
      `SELECT id, workspace_id, account_id, category_id, type, amount_vnd, net_amount_vnd,
              note, counterparty, counterparty_account, is_reimbursable, occurred_at, transfer_pair_id
       FROM transactions WHERE id = ? AND user_id = ?`
    )
    .get(txId, userId) as
    | {
        id: string;
        workspace_id: string;
        account_id: string;
        category_id: string | null;
        type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
        amount_vnd: number;
        net_amount_vnd: number;
        note: string | null;
        counterparty: string | null;
        counterparty_account: string | null;
        is_reimbursable: number;
        occurred_at: string;
        transfer_pair_id: string | null;
      }
    | undefined;

  if (!oldTx) {
    res.status(404).json({ error: 'Không tìm thấy giao dịch cần sửa.' });
    return;
  }

  const {
    amountVnd,
    type,
    categoryId,
    accountId,
    note,
    occurredAt,
    isReimbursable,
    counterAccountId,
    learnRule,
  } = req.body as {
    amountVnd?: number;
    type?: 'EXPENSE' | 'INCOME' | 'TRANSFER';
    categoryId?: string | null;
    accountId?: string;
    note?: string;
    occurredAt?: string;
    isReimbursable?: boolean;
    counterAccountId?: string;
    learnRule?: boolean;
  };

  const newAmount =
    typeof amountVnd === 'number' && Number.isFinite(amountVnd) && amountVnd > 0
      ? Math.round(amountVnd)
      : oldTx.amount_vnd;
  const newType: 'EXPENSE' | 'INCOME' | 'TRANSFER' =
    type === 'EXPENSE' || type === 'INCOME' || type === 'TRANSFER' ? type : oldTx.type;

  let newAccountId = oldTx.account_id;
  let newWorkspaceId = oldTx.workspace_id;
  if (accountId && accountId !== oldTx.account_id) {
    const targetAcc = db
      .prepare('SELECT id, workspace_id FROM accounts WHERE id = ? AND user_id = ?')
      .get(accountId, userId) as { id: string; workspace_id: string } | undefined;
    if (!targetAcc) {
      res.status(404).json({ error: 'Không tìm thấy ví/tài khoản đã chọn.' });
      return;
    }
    newAccountId = targetAcc.id;
    newWorkspaceId = targetAcc.workspace_id;
  }

  const newOccurredAt =
    occurredAt && Number.isFinite(Date.parse(occurredAt))
      ? new Date(occurredAt).toISOString()
      : oldTx.occurred_at;
  const newNote = note !== undefined ? note.trim() : oldTx.note;
  const newCategoryId =
    newType === 'TRANSFER'
      ? null
      : categoryId !== undefined
        ? categoryId
        : oldTx.category_id;
  const newIsReimb =
    newType === 'EXPENSE'
      ? typeof isReimbursable === 'boolean'
        ? isReimbursable
          ? 1
          : 0
        : oldTx.is_reimbursable
      : 0;

  db.transaction(() => {
    // 1. Adjust wallet balances accurately
    const getBalanceDelta = (
      t: 'EXPENSE' | 'INCOME' | 'TRANSFER',
      amt: number,
      noteStr: string | null
    ): number => {
      if (t === 'EXPENSE') return -amt;
      if (t === 'INCOME') return amt;
      if (noteStr && /^(?:Nhận từ|Cộng hạn mức|Đã thanh toán dư nợ)/i.test(noteStr)) return amt;
      if (noteStr && /^(?:Chuyển sang|Trả\/Nạp thẻ|Trả sao kê)/i.test(noteStr)) return -amt;
      return 0;
    };

    if (oldTx.type !== 'TRANSFER' && newType === 'TRANSFER') {
      // Converting an existing EXPENSE/INCOME into an internal TRANSFER:
      // The source wallet already had oldDelta applied; update if amount or account changed
      const oldDelta = oldTx.type === 'EXPENSE' ? -oldTx.amount_vnd : oldTx.amount_vnd;
      const keepDirDelta = oldTx.type === 'EXPENSE' ? -newAmount : newAmount;
      if (newAccountId !== oldTx.account_id || newAmount !== oldTx.amount_vnd) {
        db.prepare('UPDATE accounts SET balance_vnd = balance_vnd - ? WHERE id = ? AND user_id = ?').run(
          oldDelta,
          oldTx.account_id,
          userId
        );
        db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ? AND user_id = ?').run(
          keepDirDelta,
          newAccountId,
          userId
        );
      }

      const pairId = oldTx.transfer_pair_id || generateId('pair');
      db.prepare('UPDATE transactions SET transfer_pair_id = ? WHERE id = ? AND user_id = ?').run(
        pairId,
        txId,
        userId
      );

      // Optional mirror leg on destination wallet
      if (counterAccountId && counterAccountId !== newAccountId) {
        const counterAcc = db
          .prepare('SELECT id, workspace_id, name FROM accounts WHERE id = ? AND user_id = ?')
          .get(counterAccountId, userId) as
          | { id: string; workspace_id: string; name: string }
          | undefined;
        if (counterAcc) {
          const mirrorDelta = oldTx.type === 'EXPENSE' ? newAmount : -newAmount;
          db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ?').run(
            mirrorDelta,
            counterAcc.id
          );
          const updatedMirror = db
            .prepare('SELECT balance_vnd FROM accounts WHERE id = ?')
            .get(counterAcc.id) as { balance_vnd: number };
          db.prepare(
            `INSERT INTO transactions (
              id, user_id, workspace_id, account_id, category_id, type,
              amount_vnd, net_amount_vnd, counterparty, note, source, confidence,
              review_status, transfer_pair_id, is_reimbursable, balance_after_vnd, occurred_at, created_at
            ) VALUES (?, ?, ?, ?, NULL, 'TRANSFER', ?, 0, NULL, ?, 'MANUAL', 1.0, 'CONFIRMED', ?, 0, ?, ?, ?)`
          ).run(
            generateId('tx'),
            userId,
            counterAcc.workspace_id,
            counterAcc.id,
            newAmount,
            mirrorDelta > 0 ? `Nhận chuyển ví nội bộ` : `Chuyển ví nội bộ`,
            pairId,
            updatedMirror.balance_vnd,
            newOccurredAt,
            new Date().toISOString()
          );
        }
      }
    } else {
      const oldDelta = getBalanceDelta(oldTx.type, oldTx.amount_vnd, oldTx.note);
      const newDelta = getBalanceDelta(newType, newAmount, newNote);
      if (oldDelta !== 0) {
        db.prepare('UPDATE accounts SET balance_vnd = balance_vnd - ? WHERE id = ? AND user_id = ?').run(
          oldDelta,
          oldTx.account_id,
          userId
        );
      }
      if (newDelta !== 0) {
        db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ? AND user_id = ?').run(
          newDelta,
          newAccountId,
          userId
        );
      }
    }

    // 2. Recalculate net_amount_vnd honoring any linked reimbursements
    let newNetAmount = 0;
    if (newType !== 'TRANSFER') {
      const allocRow =
        newType === 'EXPENSE'
          ? (db
              .prepare(
                'SELECT COALESCE(SUM(allocated_vnd), 0) as total FROM reimbursement_links WHERE expense_tx_id = ? AND user_id = ?'
              )
              .get(txId, userId) as { total: number })
          : (db
              .prepare(
                'SELECT COALESCE(SUM(allocated_vnd), 0) as total FROM reimbursement_links WHERE refund_tx_id = ? AND user_id = ?'
              )
              .get(txId, userId) as { total: number });
      newNetAmount = Math.max(0, newAmount - allocRow.total);
    }

    db.prepare(
      `UPDATE transactions
       SET workspace_id = ?,
           account_id = ?,
           category_id = ?,
           type = ?,
           amount_vnd = ?,
           net_amount_vnd = ?,
           note = ?,
           is_reimbursable = ?,
           occurred_at = ?,
           review_status = 'CONFIRMED',
           confidence = 1.0
       WHERE id = ? AND user_id = ?`
    ).run(
      newWorkspaceId,
      newAccountId,
      newCategoryId,
      newType,
      newAmount,
      newNetAmount,
      newNote,
      newIsReimb,
      newOccurredAt,
      txId,
      userId
    );

    // Clear cached balance_after_vnd on affected wallets if amount/type/wallet/date changed so historical walk stays 100% accurate
    if (
      newAmount !== oldTx.amount_vnd ||
      newType !== oldTx.type ||
      newAccountId !== oldTx.account_id ||
      newOccurredAt !== oldTx.occurred_at
    ) {
      db.prepare(
        'UPDATE transactions SET balance_after_vnd = NULL WHERE user_id = ? AND account_id = ?'
      ).run(userId, oldTx.account_id);
      if (newAccountId !== oldTx.account_id) {
        db.prepare(
          'UPDATE transactions SET balance_after_vnd = NULL WHERE user_id = ? AND account_id = ?'
        ).run(userId, newAccountId);
      }
    }

    if (learnRule && newCategoryId && newType !== 'TRANSFER') {
      learnPersonalAutoRule(db, {
        userId,
        workspaceId: newWorkspaceId,
        categoryId: newCategoryId,
        counterparty: oldTx.counterparty,
        counterpartyAccount: oldTx.counterparty_account,
        note: newNote,
      });
    }
  })();

  const updated = db
    .prepare(
      `SELECT t.*, a.name as account_name, a.kind as account_kind,
              c.name as category_name, c.slug as category_slug, c.icon as category_icon, c.color as category_color
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.id = ?`
    )
    .get(txId);

  res.json({ ok: true, transaction: updated });
});

financeRouter.delete('/transactions/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const tx = db
    .prepare(
      'SELECT id, account_id, type, amount_vnd, note, transfer_pair_id FROM transactions WHERE id = ? AND user_id = ?'
    )
    .get(req.params.id, userId) as
    | {
        id: string;
        account_id: string;
        type: string;
        amount_vnd: number;
        note: string | null;
        transfer_pair_id: string | null;
      }
    | undefined;

  if (!tx) {
    res.status(404).json({ error: 'Không tìm thấy giao dịch.' });
    return;
  }

  const linkedPairs = db
    .prepare(
      'SELECT expense_tx_id, refund_tx_id FROM reimbursement_links WHERE user_id = ? AND (expense_tx_id = ? OR refund_tx_id = ?)'
    )
    .all(userId, tx.id, tx.id) as Array<{ expense_tx_id: string; refund_tx_id: string }>;

  db.transaction(() => {
    if (
      tx.type === 'EXPENSE' ||
      (tx.type === 'TRANSFER' && tx.note && /^(?:Chuyển sang|Trả\/Nạp thẻ|Trả sao kê)/i.test(tx.note))
    ) {
      db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ?').run(
        tx.amount_vnd,
        tx.account_id
      );
    } else if (
      tx.type === 'INCOME' ||
      (tx.type === 'TRANSFER' && tx.note && /^(?:Nhận từ|Cộng hạn mức|Đã thanh toán dư nợ)/i.test(tx.note))
    ) {
      db.prepare('UPDATE accounts SET balance_vnd = balance_vnd - ? WHERE id = ?').run(
        tx.amount_vnd,
        tx.account_id
      );
    }

    db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(tx.id, userId);

    db.prepare(
      'UPDATE transactions SET balance_after_vnd = NULL WHERE user_id = ? AND account_id = ?'
    ).run(userId, tx.account_id);

    for (const lp of linkedPairs) {
      recalculateReimbursementNetAmounts(db, userId, lp.expense_tx_id, lp.refund_tx_id);
    }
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

// 1-Tap Record Friend Refund for Chi hộ (creates INCOME into chosen wallet + links & deducts from Chi hộ net spend!)
financeRouter.post('/reimbursements/record-refund', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const { expenseTxId, accountId, amountVnd, friendName, note } = req.body as {
    expenseTxId?: string;
    accountId?: string;
    amountVnd?: number;
    friendName?: string;
    note?: string;
  };

  if (!expenseTxId) {
    res.status(400).json({ error: 'Thiếu khoản chi hộ cần thu tiền.' });
    return;
  }
  if (!amountVnd || !Number.isFinite(amountVnd) || amountVnd <= 0) {
    res.status(400).json({ error: 'Vui lòng nhập số tiền bạn bè hoàn trả.' });
    return;
  }

  const expense = db
    .prepare('SELECT id, workspace_id, account_id, note, net_amount_vnd FROM transactions WHERE id = ? AND user_id = ? AND type = \'EXPENSE\'')
    .get(expenseTxId, userId) as
    | { id: string; workspace_id: string; account_id: string; note: string | null; net_amount_vnd: number }
    | undefined;

  if (!expense) {
    res.status(404).json({ error: 'Không tìm thấy khoản chi hộ gốc.' });
    return;
  }

  const targetAccId = accountId || expense.account_id;
  const cleanAmt = Math.round(amountVnd);
  const cleanFriend = (friendName ?? '').trim();
  const cleanNote =
    (note ?? '').trim() ||
    (cleanFriend
      ? `${cleanFriend} trả lại: ${expense.note || 'Chi hộ'}`
      : `Thu hồi chi hộ: ${expense.note || 'Chi hộ'}`);

  try {
    const ingestRes = ingestAndCleanTransaction(db, {
      userId,
      workspaceId: expense.workspace_id,
      accountId: targetAccId,
      direction: 'INCOME',
      amountVnd: cleanAmt,
      counterparty: cleanFriend || null,
      note: cleanNote,
      source: 'MANUAL',
      forceConfirmed: true,
    });

    const refundTxId = String(ingestRes.transaction.id);
    const linkResult = linkReimbursement(db, {
      userId,
      expenseTxId: expense.id,
      refundTxId,
      allocatedVnd: Math.min(cleanAmt, expense.net_amount_vnd > 0 ? expense.net_amount_vnd : cleanAmt),
    });

    res.status(201).json({
      ok: true,
      refundTransaction: ingestRes.transaction,
      linkResult,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Không thể ghi nhận hoàn tiền chi hộ.',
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

// Personal Auto-Rules management (Create, Update, Delete)
financeRouter.post('/rules', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const { workspaceId, patternKeyword, counterpartyAccount, categoryId } = req.body as {
    workspaceId?: string;
    patternKeyword?: string;
    counterpartyAccount?: string;
    categoryId?: string;
  };

  const kw = patternKeyword?.trim() || null;
  const acc = counterpartyAccount?.trim() || null;
  if (!kw && !acc) {
    res.status(400).json({ error: 'Vui lòng nhập từ khóa hoặc số tài khoản nhận diện.' });
    return;
  }
  if (!categoryId) {
    res.status(400).json({ error: 'Vui lòng chọn danh mục phân loại.' });
    return;
  }

  const cat = db
    .prepare('SELECT id, workspace_id, name FROM categories WHERE id = ? AND user_id = ?')
    .get(categoryId, userId) as { id: string; workspace_id: string; name: string } | undefined;
  if (!cat) {
    res.status(404).json({ error: 'Không tìm thấy danh mục đã chọn.' });
    return;
  }

  const targetWsId = workspaceId || cat.workspace_id;
  const id = generateId('rule');
  db.prepare(
    `INSERT INTO auto_rules (
      id, user_id, workspace_id, pattern_keyword, counterparty_account, category_id, hit_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, userId, targetWsId, kw, acc, cat.id, new Date().toISOString());

  const created = db
    .prepare(
      `SELECT r.*, c.name as category_name
       FROM auto_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.id = ?`
    )
    .get(id);
  res.status(201).json({ rule: created });
});

financeRouter.patch('/rules/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const ruleId = String(req.params.id);

  const existing = db
    .prepare('SELECT * FROM auto_rules WHERE id = ? AND user_id = ?')
    .get(ruleId, userId) as
    | {
        id: string;
        workspace_id: string;
        pattern_keyword: string | null;
        counterparty_account: string | null;
        category_id: string;
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Không tìm thấy quy tắc tự phân loại.' });
    return;
  }

  const { patternKeyword, counterpartyAccount, categoryId } = req.body as {
    patternKeyword?: string | null;
    counterpartyAccount?: string | null;
    categoryId?: string;
  };

  const nextKw =
    patternKeyword !== undefined ? (patternKeyword?.trim() || null) : existing.pattern_keyword;
  const nextAcc =
    counterpartyAccount !== undefined
      ? (counterpartyAccount?.trim() || null)
      : existing.counterparty_account;

  if (!nextKw && !nextAcc) {
    res.status(400).json({ error: 'Quy tắc phải có ít nhất từ khóa hoặc số tài khoản.' });
    return;
  }

  let nextCatId = existing.category_id;
  if (categoryId) {
    const cat = db
      .prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?')
      .get(categoryId, userId) as { id: string } | undefined;
    if (!cat) {
      res.status(404).json({ error: 'Không tìm thấy danh mục đã chọn.' });
      return;
    }
    nextCatId = cat.id;
  }

  db.prepare(
    `UPDATE auto_rules
     SET pattern_keyword = ?, counterparty_account = ?, category_id = ?
     WHERE id = ? AND user_id = ?`
  ).run(nextKw, nextAcc, nextCatId, ruleId, userId);

  const updated = db
    .prepare(
      `SELECT r.*, c.name as category_name
       FROM auto_rules r
       JOIN categories c ON c.id = r.category_id
       WHERE r.id = ?`
    )
    .get(ruleId);
  res.json({ rule: updated });
});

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
