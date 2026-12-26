import { Router } from 'express';
import { getDb } from '../db/schema.ts';
import { ensureCreditRepayCategory } from '../engine/antiDoubleCount.ts';
import { requireAuth } from '../middleware/auth.ts';
import type { AuthedRequest } from '../middleware/auth.ts';
import { generateId } from '../utils/crypto.ts';

export const debtsRouter = Router();

debtsRouter.use(requireAuth);

debtsRouter.get('/', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const workspaceId =
    typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;

  const args: string[] = [userId];
  let wsClause = '';
  if (workspaceId) {
    wsClause = 'AND workspace_id = ?';
    args.push(workspaceId);
  }

  const debts = db
    .prepare(
      `SELECT * FROM debts
       WHERE user_id = ? ${wsClause}
       ORDER BY status ASC, created_at DESC`
    )
    .all(...args);

  const payments = db
    .prepare(
      `SELECT dp.*, a.name as account_name
       FROM debt_payments dp
       LEFT JOIN accounts a ON a.id = dp.account_id
       WHERE dp.user_id = ?
       ORDER BY dp.paid_at DESC`
    )
    .all(userId);

  const creditCards = db
    .prepare(
      `SELECT id, workspace_id, name, institution_id, account_number_hint,
              balance_vnd, credit_limit_vnd, statement_day, due_day
       FROM accounts
       WHERE user_id = ? ${wsClause} AND kind = 'CREDIT'
       ORDER BY created_at ASC`
    )
    .all(...args);

  res.json({
    debts,
    payments,
    creditCards,
  });
});

debtsRouter.post('/', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const {
    workspaceId,
    kind,
    personOrTitle,
    totalAmountVnd,
    totalMonths,
    paidMonths,
    monthlyInstallmentVnd,
    dueDayOfMonth,
    dueDate,
    note,
    affectAccountId,
  } = req.body as {
    workspaceId?: string;
    kind?: 'LEND' | 'BORROW' | 'INSTALLMENT';
    personOrTitle?: string;
    totalAmountVnd?: number;
    totalMonths?: number;
    paidMonths?: number;
    monthlyInstallmentVnd?: number;
    dueDayOfMonth?: number | null;
    dueDate?: string | null;
    note?: string | null;
    affectAccountId?: string | null;
  };

  if (!workspaceId || !kind || !['LEND', 'BORROW', 'INSTALLMENT'].includes(kind)) {
    res.status(400).json({ error: 'Thiếu Workspace hoặc loại khoản nợ hợp lệ.' });
    return;
  }
  if (!personOrTitle?.trim()) {
    res.status(400).json({ error: 'Vui lòng nhập tên người vay / chủ nợ hoặc tên món trả góp.' });
    return;
  }
  if (!totalAmountVnd || totalAmountVnd <= 0) {
    res.status(400).json({ error: 'Số tiền phải lớn hơn 0đ.' });
    return;
  }

  const ws = db
    .prepare('SELECT id FROM workspaces WHERE id = ? AND user_id = ?')
    .get(workspaceId, userId);
  if (!ws) {
    res.status(404).json({ error: 'Workspace không tồn tại.' });
    return;
  }

  const total = Math.round(totalAmountVnd);
  const months = kind === 'INSTALLMENT' ? Math.max(1, Math.round(totalMonths ?? 12)) : 0;
  const alreadyPaidMonths =
    kind === 'INSTALLMENT' ? Math.min(months, Math.max(0, Math.round(paidMonths ?? 0))) : 0;
  const monthly =
    kind === 'INSTALLMENT'
      ? Math.round(
          monthlyInstallmentVnd && monthlyInstallmentVnd > 0
            ? monthlyInstallmentVnd
            : total / months
        )
      : 0;
  const remaining =
    kind === 'INSTALLMENT'
      ? Math.max(0, total - alreadyPaidMonths * monthly)
      : total;
  const status = remaining === 0 ? 'SETTLED' : 'OPEN';
  const id = generateId('debt');
  const nowIso = new Date().toISOString();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO debts (
        id, user_id, workspace_id, kind, person_or_title, total_amount_vnd,
        remaining_amount_vnd, monthly_installment_vnd, total_months, paid_months,
        due_day_of_month, due_date, note, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      userId,
      workspaceId,
      kind,
      personOrTitle.trim(),
      total,
      remaining,
      monthly,
      months,
      alreadyPaidMonths,
      dueDayOfMonth ?? null,
      dueDate ?? null,
      note?.trim() || null,
      status,
      nowIso
    );

    // Optional cashflow effect on wallet when lending/borrowing (does NOT inflate Expense/Income!)
    if (affectAccountId && (kind === 'LEND' || kind === 'BORROW')) {
      const acc = db
        .prepare('SELECT id FROM accounts WHERE id = ? AND user_id = ?')
        .get(affectAccountId, userId);
      if (acc) {
        const delta = kind === 'LEND' ? -total : total;
        db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ?').run(
          delta,
          affectAccountId
        );
      }
    }
  })();

  const created = db.prepare('SELECT * FROM debts WHERE id = ?').get(id);
  res.status(201).json({ debt: created });
});

// Record partial/full repayment or pay 1 installment period (does NOT double-count as daily expense/income!)
debtsRouter.post('/:id/pay', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const debtId = String(req.params.id);
  const { amountVnd, accountId, note } = req.body as {
    amountVnd?: number;
    accountId?: string;
    note?: string;
  };

  const debt = db
    .prepare('SELECT * FROM debts WHERE id = ? AND user_id = ?')
    .get(debtId, userId) as
    | {
        id: string;
        workspace_id: string;
        kind: 'LEND' | 'BORROW' | 'INSTALLMENT';
        person_or_title: string;
        remaining_amount_vnd: number;
        monthly_installment_vnd: number;
        total_months: number;
        paid_months: number;
        status: string;
      }
    | undefined;

  if (!debt) {
    res.status(404).json({ error: 'Không tìm thấy khoản nợ.' });
    return;
  }

  const payAmount = Math.min(
    debt.remaining_amount_vnd,
    Math.round(
      amountVnd && amountVnd > 0
        ? amountVnd
        : debt.kind === 'INSTALLMENT' && debt.monthly_installment_vnd > 0
          ? debt.monthly_installment_vnd
          : debt.remaining_amount_vnd
    )
  );

  if (payAmount <= 0) {
    res.status(400).json({ error: 'Khoản nợ này đã tất toán xong.' });
    return;
  }

  const resolvedAcc = accountId
    ? (db
        .prepare('SELECT id, name FROM accounts WHERE id = ? AND user_id = ?')
        .get(accountId, userId) as { id: string; name: string } | undefined)
    : (db
        .prepare(
          "SELECT id, name FROM accounts WHERE user_id = ? AND workspace_id = ? AND kind != 'CREDIT' ORDER BY created_at ASC LIMIT 1"
        )
        .get(userId, debt.workspace_id) as { id: string; name: string } | undefined);

  const nowIso = new Date().toISOString();
  const newRemaining = Math.max(0, debt.remaining_amount_vnd - payAmount);
  const newPaidMonths =
    debt.kind === 'INSTALLMENT'
      ? Math.min(debt.total_months, debt.paid_months + 1)
      : debt.paid_months;
  const newStatus = newRemaining === 0 ? 'SETTLED' : 'OPEN';

  db.transaction(() => {
    db.prepare(
      'UPDATE debts SET remaining_amount_vnd = ?, paid_months = ?, status = ? WHERE id = ? AND user_id = ?'
    ).run(newRemaining, newPaidMonths, newStatus, debt.id, userId);

    db.prepare(
      `INSERT INTO debt_payments (id, user_id, debt_id, account_id, amount_vnd, note, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      generateId('dpay'),
      userId,
      debt.id,
      resolvedAcc?.id ?? null,
      payAmount,
      note?.trim() ||
        (debt.kind === 'LEND'
          ? `Thu nợ từ ${debt.person_or_title}`
          : debt.kind === 'INSTALLMENT'
            ? `Đóng trả góp kỳ ${newPaidMonths}/${debt.total_months}: ${debt.person_or_title}`
            : `Trả nợ cho ${debt.person_or_title}`),
      nowIso
    );

    if (resolvedAcc) {
      // LEND collected -> money enters wallet (+); BORROW / INSTALLMENT paid -> money leaves wallet (-)
      const delta = debt.kind === 'LEND' ? payAmount : -payAmount;
      db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ?').run(
        delta,
        resolvedAcc.id
      );

      // Record a clean TRANSFER ledger entry (net_amount_vnd = 0) so bank balance matches without double-counting expense/income!
      db.prepare(
        `INSERT INTO transactions (
          id, user_id, workspace_id, account_id, category_id, type,
          amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
          raw_source_text, source, confidence, review_status, transfer_pair_id,
          is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
        ) VALUES (?, ?, ?, ?, NULL, 'TRANSFER', ?, 0, ?, NULL, ?, NULL, 'MANUAL', 1.0, 'CONFIRMED', ?, 0, NULL, ?, NULL, ?)`
      ).run(
        generateId('tx'),
        userId,
        debt.workspace_id,
        resolvedAcc.id,
        payAmount,
        debt.person_or_title,
        debt.kind === 'LEND'
          ? `Thu nợ từ ${debt.person_or_title} (Không tính Thu nhập)`
          : debt.kind === 'INSTALLMENT'
            ? `Đóng trả góp kỳ ${newPaidMonths}/${debt.total_months} (${debt.person_or_title})`
            : `Trả nợ cho ${debt.person_or_title} (Không tính Chi tiêu lần 2)`,
        generateId('debtpair'),
        nowIso,
        nowIso
      );
    }
  })();

  const updated = db.prepare('SELECT * FROM debts WHERE id = ?').get(debt.id);
  res.json({
    ok: true,
    paidAmountVnd: payAmount,
    debt: updated,
  });
});

// Pay Credit Card Statement from Bank/E-Wallet -> Zero Double Counting!
debtsRouter.post('/pay-credit-card', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const { creditCardAccountId, sourceAccountId, amountVnd } = req.body as {
    creditCardAccountId?: string;
    sourceAccountId?: string;
    amountVnd?: number;
  };

  const cc = creditCardAccountId
    ? (db
        .prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ? AND kind = 'CREDIT'")
        .get(creditCardAccountId, userId) as
        | { id: string; workspace_id: string; name: string; balance_vnd: number }
        | undefined)
    : (db
        .prepare("SELECT * FROM accounts WHERE user_id = ? AND kind = 'CREDIT' LIMIT 1")
        .get(userId) as
        | { id: string; workspace_id: string; name: string; balance_vnd: number }
        | undefined);

  if (!cc) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản Thẻ tín dụng.' });
    return;
  }

  const currentDebt = Math.max(0, -cc.balance_vnd);
  const payAmount = Math.round(amountVnd && amountVnd > 0 ? amountVnd : currentDebt);
  if (payAmount <= 0) {
    res.status(400).json({ error: 'Thẻ tín dụng hiện không có dư nợ cần thanh toán.' });
    return;
  }

  const src = sourceAccountId
    ? (db
        .prepare("SELECT id, name FROM accounts WHERE id = ? AND user_id = ? AND kind != 'CREDIT'")
        .get(sourceAccountId, userId) as { id: string; name: string } | undefined)
    : (db
        .prepare(
          "SELECT id, name FROM accounts WHERE user_id = ? AND workspace_id = ? AND kind != 'CREDIT' ORDER BY created_at ASC LIMIT 1"
        )
        .get(userId, cc.workspace_id) as { id: string; name: string } | undefined);

  if (!src) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản ngân hàng nguồn để trả thẻ.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const pairId = generateId('ccpay');

  db.transaction(() => {
    const creditRepayCatId = ensureCreditRepayCategory(db, userId, cc.workspace_id);

    // 1. Deduct source bank account and reduce credit card debt (increase negative balance toward 0)
    db.prepare('UPDATE accounts SET balance_vnd = balance_vnd - ? WHERE id = ?').run(
      payAmount,
      src.id
    );
    db.prepare('UPDATE accounts SET balance_vnd = balance_vnd + ? WHERE id = ?').run(
      payAmount,
      cc.id
    );

    // 2. Main bank account leg = EXPENSE (Trả nợ thẻ tín dụng); Credit Card leg = TRANSFER (Cộng hạn mức, 0đ income)
    db.prepare(`
      INSERT INTO transactions (
        id, user_id, workspace_id, account_id, category_id, type,
        amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
        raw_source_text, source, confidence, review_status, transfer_pair_id,
        is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, 'EXPENSE', ?, ?, ?, NULL, ?, NULL, 'MANUAL', 1.0, 'CONFIRMED', ?, 0, NULL, ?, NULL, ?)
    `).run(
      generateId('tx'),
      userId,
      cc.workspace_id,
      src.id,
      creditRepayCatId,
      payAmount,
      payAmount,
      cc.name,
      `Thanh toán sao kê thẻ ${cc.name}`,
      pairId,
      nowIso,
      nowIso
    );

    db.prepare(`
      INSERT INTO transactions (
        id, user_id, workspace_id, account_id, category_id, type,
        amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
        raw_source_text, source, confidence, review_status, transfer_pair_id,
        is_reimbursable, expected_self_share_vnd, occurred_at, dedup_hash, created_at
      ) VALUES (?, ?, ?, ?, NULL, 'TRANSFER', ?, 0, ?, NULL, ?, NULL, 'MANUAL', 1.0, 'CONFIRMED', ?, 0, NULL, ?, NULL, ?)
    `).run(
      generateId('tx'),
      userId,
      cc.workspace_id,
      cc.id,
      payAmount,
      src.name,
      `Cộng hạn mức từ ${src.name}`,
      pairId,
      nowIso,
      nowIso
    );
  })();

  const updatedCc = db
    .prepare('SELECT id, name, balance_vnd, credit_limit_vnd FROM accounts WHERE id = ?')
    .get(cc.id) as { id: string; name: string; balance_vnd: number; credit_limit_vnd: number };

  res.json({
    ok: true,
    paidAmountVnd: payAmount,
    remainingCreditDebtVnd: Math.max(0, -updatedCc.balance_vnd),
    creditCard: updatedCc,
  });
});

// Flexibly edit any debt or installment (title, kind, amounts, installments, due date, status, note)
debtsRouter.patch('/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const debtId = String(req.params.id);

  const existing = db
    .prepare('SELECT * FROM debts WHERE id = ? AND user_id = ?')
    .get(debtId, userId) as
    | {
        id: string;
        kind: 'LEND' | 'BORROW' | 'INSTALLMENT';
        person_or_title: string;
        total_amount_vnd: number;
        remaining_amount_vnd: number;
        monthly_installment_vnd: number;
        total_months: number;
        paid_months: number;
        due_day_of_month: number | null;
        due_date: string | null;
        note: string | null;
        status: 'OPEN' | 'SETTLED';
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Không tìm thấy khoản nợ/trả góp cần sửa.' });
    return;
  }

  const {
    kind,
    personOrTitle,
    totalAmountVnd,
    remainingAmountVnd,
    totalMonths,
    paidMonths,
    monthlyInstallmentVnd,
    dueDayOfMonth,
    dueDate,
    note,
    status,
  } = req.body as {
    kind?: 'LEND' | 'BORROW' | 'INSTALLMENT';
    personOrTitle?: string;
    totalAmountVnd?: number;
    remainingAmountVnd?: number;
    totalMonths?: number;
    paidMonths?: number;
    monthlyInstallmentVnd?: number;
    dueDayOfMonth?: number | null;
    dueDate?: string | null;
    note?: string | null;
    status?: 'OPEN' | 'SETTLED';
  };

  const nextKind: 'LEND' | 'BORROW' | 'INSTALLMENT' =
    kind === 'LEND' || kind === 'BORROW' || kind === 'INSTALLMENT' ? kind : existing.kind;
  const nextTitle =
    typeof personOrTitle === 'string' && personOrTitle.trim()
      ? personOrTitle.trim()
      : existing.person_or_title;
  const nextTotal =
    typeof totalAmountVnd === 'number' && Number.isFinite(totalAmountVnd) && totalAmountVnd > 0
      ? Math.round(totalAmountVnd)
      : existing.total_amount_vnd;

  let nextTotalMonths = existing.total_months;
  let nextPaidMonths = existing.paid_months;
  let nextMonthly = existing.monthly_installment_vnd;
  let nextRemaining = existing.remaining_amount_vnd;

  if (nextKind === 'INSTALLMENT') {
    nextTotalMonths =
      typeof totalMonths === 'number' && Number.isFinite(totalMonths) && totalMonths >= 1
        ? Math.round(totalMonths)
        : Math.max(1, existing.total_months || 12);
    nextPaidMonths =
      typeof paidMonths === 'number' && Number.isFinite(paidMonths)
        ? Math.min(nextTotalMonths, Math.max(0, Math.round(paidMonths)))
        : Math.min(nextTotalMonths, existing.paid_months);
    nextMonthly =
      typeof monthlyInstallmentVnd === 'number' &&
      Number.isFinite(monthlyInstallmentVnd) &&
      monthlyInstallmentVnd > 0
        ? Math.round(monthlyInstallmentVnd)
        : Math.round(nextTotal / nextTotalMonths);

    if (typeof remainingAmountVnd === 'number' && Number.isFinite(remainingAmountVnd) && remainingAmountVnd >= 0) {
      nextRemaining = Math.round(remainingAmountVnd);
    } else if (
      totalAmountVnd !== undefined ||
      totalMonths !== undefined ||
      paidMonths !== undefined
    ) {
      nextRemaining = Math.max(0, nextTotal - nextPaidMonths * nextMonthly);
    }
  } else {
    nextTotalMonths = 0;
    nextPaidMonths = 0;
    nextMonthly = 0;
    if (typeof remainingAmountVnd === 'number' && Number.isFinite(remainingAmountVnd) && remainingAmountVnd >= 0) {
      nextRemaining = Math.round(remainingAmountVnd);
    } else if (totalAmountVnd !== undefined) {
      const paidSoFar = Math.max(0, existing.total_amount_vnd - existing.remaining_amount_vnd);
      nextRemaining = Math.max(0, nextTotal - paidSoFar);
    }
  }

  let nextStatus: 'OPEN' | 'SETTLED' =
    status === 'OPEN' || status === 'SETTLED'
      ? status
      : nextRemaining === 0
        ? 'SETTLED'
        : 'OPEN';
  if (status === 'SETTLED') {
    nextRemaining = 0;
    if (nextKind === 'INSTALLMENT') nextPaidMonths = nextTotalMonths;
  } else if (status === 'OPEN' && nextRemaining === 0) {
    nextRemaining = nextTotal;
  }

  const nextDueDay =
    nextKind === 'INSTALLMENT'
      ? dueDayOfMonth !== undefined
        ? dueDayOfMonth
        : existing.due_day_of_month ?? 25
      : null;
  const nextDueDate = dueDate !== undefined ? dueDate || null : existing.due_date;
  const nextNote = note !== undefined ? (note ? note.trim() : null) : existing.note;

  db.prepare(
    `UPDATE debts
     SET kind = ?,
         person_or_title = ?,
         total_amount_vnd = ?,
         remaining_amount_vnd = ?,
         monthly_installment_vnd = ?,
         total_months = ?,
         paid_months = ?,
         due_day_of_month = ?,
         due_date = ?,
         note = ?,
         status = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    nextKind,
    nextTitle,
    nextTotal,
    nextRemaining,
    nextMonthly,
    nextTotalMonths,
    nextPaidMonths,
    nextDueDay,
    nextDueDate,
    nextNote,
    nextStatus,
    debtId,
    userId
  );

  const updated = db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
  res.json({ ok: true, debt: updated });
});

debtsRouter.delete('/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  db.prepare('DELETE FROM debts WHERE id = ? AND user_id = ?').run(
    String(req.params.id),
    req.user!.id
  );
  res.json({ ok: true });
});
