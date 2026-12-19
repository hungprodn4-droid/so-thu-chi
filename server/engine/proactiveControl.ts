import type { DbInstance } from '../db/schema.ts';

export interface BurnRateAlert {
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  categoryColor: string;
  monthlyBudgetVnd: number;
  spentVnd: number;
  spentPercent: number;
  monthElapsedPercent: number;
  dailyBurnVelocityVnd: number;
  projectedRunOutDay: number;
  newDailyCeilingVnd: number;
  severity: 'WARNING' | 'CRITICAL' | 'OVER';
  message: string;
}

export interface SafeToSpendSummary {
  workspaceId: string;
  workspaceName: string;
  workspaceType: 'PERSONAL' | 'BUSINESS' | 'CUSTODIAL';
  monthKey: string;
  currentDay: number;
  daysInMonth: number;
  daysRemainingIncludingToday: number;
  monthlyIncomeVnd: number;
  fixedSavingVnd: number;
  fixedBillVnd: number;
  sinkingFundMonthlyVnd: number;
  installmentMonthlyVnd: number;
  totalCommitmentsVnd: number;
  discretionaryPoolVnd: number;
  baselineDailyVnd: number;
  spentBeforeTodayVnd: number;
  spentTodayVnd: number;
  spentMonthNetVnd: number;
  grossSpentMonthVnd: number;
  reimbursedOffsetMonthVnd: number;
  extraIncomeMonthVnd: number;
  dailyOpeningAllowanceVnd: number;
  remainingTodayVnd: number;
  tomorrowProjectedAllowanceVnd: number;
  totalAccountBalanceVnd: number;
  creditCardDebtVnd: number;
  totalDebtPayableVnd: number;
  totalDebtReceivableVnd: number;
  pendingReviewCount: number;
  openReceivableVnd: number;
  pettyCashLeakage: {
    pettyCashVnd: number;
    ratioOfTotalSpend: number;
    exceedsThreshold: boolean;
  };
  burnRateAlerts: BurnRateAlert[];
}

function getMonthBounds(refDate: Date): {
  year: number;
  monthIndex: number;
  monthKey: string;
  currentDay: number;
  daysInMonth: number;
  monthStartIso: string;
  todayStartIso: string;
  todayEndIso: string;
  monthEndIso: string;
} {
  const year = refDate.getUTCFullYear();
  const monthIndex = refDate.getUTCMonth();
  const currentDay = refDate.getUTCDate();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const mm = String(monthIndex + 1).padStart(2, '0');
  const dd = String(currentDay).padStart(2, '0');
  const lastDd = String(daysInMonth).padStart(2, '0');

  return {
    year,
    monthIndex,
    monthKey: `${year}-${mm}`,
    currentDay,
    daysInMonth,
    monthStartIso: `${year}-${mm}-01T00:00:00.000Z`,
    todayStartIso: `${year}-${mm}-${dd}T00:00:00.000Z`,
    todayEndIso: `${year}-${mm}-${dd}T23:59:59.999Z`,
    monthEndIso: `${year}-${mm}-${lastDd}T23:59:59.999Z`,
  };
}

export function computeSafeToSpendDashboard(
  db: DbInstance,
  params: {
    userId: string;
    workspaceId?: string;
    referenceDate?: Date;
  }
): SafeToSpendSummary {
  const ws = params.workspaceId
    ? (db
        .prepare(
          'SELECT id, name, type, monthly_income_vnd FROM workspaces WHERE id = ? AND user_id = ?'
        )
        .get(params.workspaceId, params.userId) as
        | {
            id: string;
            name: string;
            type: 'PERSONAL' | 'BUSINESS' | 'CUSTODIAL';
            monthly_income_vnd: number;
          }
        | undefined)
    : (db
        .prepare(
          'SELECT id, name, type, monthly_income_vnd FROM workspaces WHERE user_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1'
        )
        .get(params.userId) as
        | {
            id: string;
            name: string;
            type: 'PERSONAL' | 'BUSINESS' | 'CUSTODIAL';
            monthly_income_vnd: number;
          }
        | undefined);

  if (!ws) {
    throw new Error('Không tìm thấy không gian tài chính (Workspace).');
  }

  const refDate = params.referenceDate ?? new Date();
  const bounds = getMonthBounds(refDate);
  const daysRemainingIncludingToday = Math.max(1, bounds.daysInMonth - bounds.currentDay + 1);

  // 1. Commitments (Fixed Savings, Fixed Bills, Sinking Funds) + Active Monthly Installments
  const commitments = db
    .prepare(
      `SELECT kind, COALESCE(SUM(monthly_slice_vnd), 0) as total
       FROM commitments
       WHERE user_id = ? AND workspace_id = ? AND is_active = 1
       GROUP BY kind`
    )
    .all(params.userId, ws.id) as Array<{
    kind: 'FIXED_SAVING' | 'FIXED_BILL' | 'SINKING_FUND';
    total: number;
  }>;

  const installmentRow = db
    .prepare(
      `SELECT COALESCE(SUM(monthly_installment_vnd), 0) as total
       FROM debts
       WHERE user_id = ? AND workspace_id = ? AND kind = 'INSTALLMENT' AND status = 'OPEN'`
    )
    .get(params.userId, ws.id) as { total: number };

  const fixedSavingVnd = commitments.find((c) => c.kind === 'FIXED_SAVING')?.total ?? 0;
  const fixedBillVnd = commitments.find((c) => c.kind === 'FIXED_BILL')?.total ?? 0;
  const sinkingFundMonthlyVnd = commitments.find((c) => c.kind === 'SINKING_FUND')?.total ?? 0;
  const installmentMonthlyVnd = installmentRow.total;
  const totalCommitmentsVnd =
    fixedSavingVnd + fixedBillVnd + sinkingFundMonthlyVnd + installmentMonthlyVnd;

  const monthlyIncomeVnd = ws.monthly_income_vnd;
  const discretionaryPoolVnd = monthlyIncomeVnd - totalCommitmentsVnd;
  const baselineDailyVnd = Math.round(discretionaryPoolVnd / bounds.daysInMonth);

  // 2. Net spending before today vs today (strictly excluding TRANSFER and IGNORED, and using net_amount_vnd after reimbursements!)
  const spendBeforeRow = db
    .prepare(
      `SELECT COALESCE(SUM(net_amount_vnd), 0) as net_spent
       FROM transactions
       WHERE user_id = ?
         AND workspace_id = ?
         AND type = 'EXPENSE'
         AND review_status != 'IGNORED'
         AND occurred_at >= ?
         AND occurred_at < ?`
    )
    .get(params.userId, ws.id, bounds.monthStartIso, bounds.todayStartIso) as {
    net_spent: number;
  };

  const spendTodayRow = db
    .prepare(
      `SELECT COALESCE(SUM(net_amount_vnd), 0) as net_spent
       FROM transactions
       WHERE user_id = ?
         AND workspace_id = ?
         AND type = 'EXPENSE'
         AND review_status != 'IGNORED'
         AND occurred_at >= ?
         AND occurred_at <= ?`
    )
    .get(params.userId, ws.id, bounds.todayStartIso, bounds.todayEndIso) as {
    net_spent: number;
  };

  const monthTotalsRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'EXPENSE' THEN amount_vnd ELSE 0 END), 0) as gross_spent,
         COALESCE(SUM(CASE WHEN type = 'EXPENSE' THEN net_amount_vnd ELSE 0 END), 0) as net_spent,
         COALESCE(SUM(CASE WHEN type = 'INCOME' THEN net_amount_vnd ELSE 0 END), 0) as net_income
       FROM transactions
       WHERE user_id = ?
         AND workspace_id = ?
         AND review_status != 'IGNORED'
         AND occurred_at >= ?
         AND occurred_at <= ?`
    )
    .get(params.userId, ws.id, bounds.monthStartIso, bounds.monthEndIso) as {
    gross_spent: number;
    net_spent: number;
    net_income: number;
  };

  const spentBeforeTodayVnd = spendBeforeRow.net_spent;
  const spentTodayVnd = spendTodayRow.net_spent;
  const spentMonthNetVnd = monthTotalsRow.net_spent;
  const grossSpentMonthVnd = monthTotalsRow.gross_spent;
  const reimbursedOffsetMonthVnd = Math.max(0, grossSpentMonthVnd - spentMonthNetVnd);

  // Core Safe-to-Spend Formula:
  // Opening daily limit = (Monthly Income - Savings - Bills - Sinking Funds - Net Spent Before Today) / Days Remaining Including Today
  const dailyOpeningAllowanceVnd = Math.round(
    (discretionaryPoolVnd - spentBeforeTodayVnd) / daysRemainingIncludingToday
  );
  const remainingTodayVnd = dailyOpeningAllowanceVnd - spentTodayVnd;

  const daysAfterToday = Math.max(1, daysRemainingIncludingToday - 1);
  const tomorrowProjectedAllowanceVnd = Math.round(
    (discretionaryPoolVnd - (spentBeforeTodayVnd + spentTodayVnd)) / daysAfterToday
  );

  // 3. Liquid account balances (excluding CREDIT debt), Credit Card Debt, Debts Receivable/Payable, and Pending Swipe Review cards
  const accBalRow = db
    .prepare(
      "SELECT COALESCE(SUM(balance_vnd), 0) as total FROM accounts WHERE user_id = ? AND workspace_id = ? AND kind != 'CREDIT'"
    )
    .get(params.userId, ws.id) as { total: number };

  const ccDebtRow = db
    .prepare(
      "SELECT COALESCE(SUM(CASE WHEN balance_vnd < 0 THEN -balance_vnd ELSE 0 END), 0) as cc_debt FROM accounts WHERE user_id = ? AND workspace_id = ? AND kind = 'CREDIT'"
    )
    .get(params.userId, ws.id) as { cc_debt: number };

  const debtTotals = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN kind = 'LEND' THEN remaining_amount_vnd ELSE 0 END), 0) as total_lend,
         COALESCE(SUM(CASE WHEN kind IN ('BORROW', 'INSTALLMENT') THEN remaining_amount_vnd ELSE 0 END), 0) as total_borrow
       FROM debts
       WHERE user_id = ? AND workspace_id = ? AND status = 'OPEN'`
    )
    .get(params.userId, ws.id) as { total_lend: number; total_borrow: number };

  const pendingRow = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM transactions WHERE user_id = ? AND workspace_id = ? AND review_status = 'NEEDS_REVIEW'"
    )
    .get(params.userId, ws.id) as { cnt: number };

  const receivableRow = db
    .prepare(
      `SELECT COALESCE(SUM(
         CASE
           WHEN expected_self_share_vnd IS NOT NULL
             THEN MAX(0, net_amount_vnd - expected_self_share_vnd)
           ELSE net_amount_vnd
         END
       ), 0) as receivable
       FROM transactions
       WHERE user_id = ?
         AND workspace_id = ?
         AND type = 'EXPENSE'
         AND is_reimbursable = 1
         AND net_amount_vnd > 0
         AND review_status != 'IGNORED'`
    )
    .get(params.userId, ws.id) as { receivable: number };

  // 4. Petty Cash Leakage check (> 5% of total monthly spend triggers alert)
  const pettyCashRow = db
    .prepare(
      `SELECT COALESCE(SUM(t.net_amount_vnd), 0) as petty_total
       FROM transactions t
       JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = ?
         AND t.workspace_id = ?
         AND t.type = 'EXPENSE'
         AND t.review_status != 'IGNORED'
         AND c.slug = 'petty_cash'
         AND t.occurred_at >= ?
         AND t.occurred_at <= ?`
    )
    .get(params.userId, ws.id, bounds.monthStartIso, bounds.monthEndIso) as {
    petty_total: number;
  };

  const pettyRatio =
    spentMonthNetVnd > 0 ? pettyCashRow.petty_total / spentMonthNetVnd : 0;

  // 5. Category Burn Rate Alerts
  const categorySpends = db
    .prepare(
      `SELECT
         c.id,
         c.name,
         c.slug,
         c.color,
         c.monthly_budget_vnd,
         COALESCE(SUM(t.net_amount_vnd), 0) as spent_vnd
       FROM categories c
       LEFT JOIN transactions t
         ON t.category_id = c.id
         AND t.type = 'EXPENSE'
         AND t.review_status != 'IGNORED'
         AND t.occurred_at >= ?
         AND t.occurred_at <= ?
       WHERE c.user_id = ?
         AND c.workspace_id = ?
         AND c.kind = 'EXPENSE'
         AND c.monthly_budget_vnd > 0
       GROUP BY c.id
       ORDER BY (CAST(COALESCE(SUM(t.net_amount_vnd), 0) AS REAL) / c.monthly_budget_vnd) DESC`
    )
    .all(bounds.monthStartIso, bounds.monthEndIso, params.userId, ws.id) as Array<{
    id: string;
    name: string;
    slug: string;
    color: string;
    monthly_budget_vnd: number;
    spent_vnd: number;
  }>;

  const monthElapsedRatio = bounds.currentDay / bounds.daysInMonth;
  const monthElapsedPercent = Math.round(monthElapsedRatio * 100);
  const remainingFutureDays = Math.max(1, bounds.daysInMonth - bounds.currentDay);

  const burnRateAlerts: BurnRateAlert[] = [];
  for (const cat of categorySpends) {
    const spentRatio = cat.spent_vnd / cat.monthly_budget_vnd;
    const spentPercent = Math.round(spentRatio * 100);

    const isBurningTooFast =
      spentRatio >= 0.85 ||
      (spentRatio >= 0.35 && spentRatio - monthElapsedRatio >= 0.15);

    if (!isBurningTooFast) continue;

    const dailyBurnVelocityVnd = Math.round(cat.spent_vnd / Math.max(1, bounds.currentDay));
    const projectedRunOutDay =
      dailyBurnVelocityVnd > 0
        ? Math.min(
            bounds.daysInMonth,
            Math.max(bounds.currentDay, Math.ceil(cat.monthly_budget_vnd / dailyBurnVelocityVnd))
          )
        : bounds.daysInMonth;
    const newDailyCeilingVnd = Math.max(
      0,
      Math.round((cat.monthly_budget_vnd - cat.spent_vnd) / remainingFutureDays)
    );

    const severity: BurnRateAlert['severity'] =
      spentRatio >= 1.0
        ? 'OVER'
        : spentRatio - monthElapsedRatio >= 0.25 || spentRatio >= 0.85
          ? 'CRITICAL'
          : 'WARNING';

    const message =
      severity === 'OVER'
        ? `Đã vượt ngân sách ${cat.name} (${spentPercent}%). Cần khóa chi mục này trong ${remainingFutureDays} ngày còn lại.`
        : `Ngày ${bounds.currentDay}/${bounds.daysInMonth} nhưng ${cat.name} đã chạm ${spentPercent}% ngân sách (dự kiến cạn vào ngày ${projectedRunOutDay}). Trần mới: ${newDailyCeilingVnd.toLocaleString('vi-VN')}đ/ngày.`;

    burnRateAlerts.push({
      categoryId: cat.id,
      categoryName: cat.name,
      categorySlug: cat.slug,
      categoryColor: cat.color,
      monthlyBudgetVnd: cat.monthly_budget_vnd,
      spentVnd: cat.spent_vnd,
      spentPercent,
      monthElapsedPercent,
      dailyBurnVelocityVnd,
      projectedRunOutDay,
      newDailyCeilingVnd,
      severity,
      message,
    });
  }

  return {
    workspaceId: ws.id,
    workspaceName: ws.name,
    workspaceType: ws.type,
    monthKey: bounds.monthKey,
    currentDay: bounds.currentDay,
    daysInMonth: bounds.daysInMonth,
    daysRemainingIncludingToday,
    monthlyIncomeVnd,
    fixedSavingVnd,
    fixedBillVnd,
    sinkingFundMonthlyVnd,
    installmentMonthlyVnd,
    totalCommitmentsVnd,
    discretionaryPoolVnd,
    baselineDailyVnd,
    spentBeforeTodayVnd,
    spentTodayVnd,
    spentMonthNetVnd,
    grossSpentMonthVnd,
    reimbursedOffsetMonthVnd,
    extraIncomeMonthVnd: monthTotalsRow.net_income,
    dailyOpeningAllowanceVnd,
    remainingTodayVnd,
    tomorrowProjectedAllowanceVnd,
    totalAccountBalanceVnd: accBalRow.total,
    creditCardDebtVnd: ccDebtRow.cc_debt,
    totalDebtPayableVnd: debtTotals.total_borrow + ccDebtRow.cc_debt,
    totalDebtReceivableVnd: debtTotals.total_lend,
    pendingReviewCount: pendingRow.cnt,
    openReceivableVnd: receivableRow.receivable,
    pettyCashLeakage: {
      pettyCashVnd: pettyCashRow.petty_total,
      ratioOfTotalSpend: Number((pettyRatio * 100).toFixed(1)),
      exceedsThreshold: pettyRatio > 0.05 && pettyCashRow.petty_total > 0,
    },
    burnRateAlerts,
  };
}
