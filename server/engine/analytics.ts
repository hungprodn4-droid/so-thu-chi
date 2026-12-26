import type { DbInstance } from '../db/schema.ts';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export function toVietnamDateString(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export function getCurrentVietnamMonthKey(refDate: Date = new Date()): string {
  return new Date(refDate.getTime() + VN_OFFSET_MS).toISOString().slice(0, 7);
}

/**
 * Attaches `balance_after_vnd` to every transaction row.
 * - Uses the stored `balance_after_vnd` snapshot whenever available (authoritative, e.g., from bank SMS or write time).
 * - For historical transactions created before this column existed, accurately walks backwards from the account's current balance.
 */
export function attachHistoricalBalances<T extends Record<string, unknown>>(
  db: DbInstance,
  userId: string,
  rows: T[]
): Array<T & { balance_after_vnd: number | null }> {
  if (rows.length === 0) return [];

  const accountIds = Array.from(
    new Set(
      rows
        .map((r) => (typeof r.account_id === 'string' ? r.account_id : ''))
        .filter((id) => id.length > 0)
    )
  );

  const computedByTxId = new Map<string, number>();

  for (const accId of accountIds) {
    const acc = db
      .prepare('SELECT balance_vnd FROM accounts WHERE id = ? AND user_id = ?')
      .get(accId, userId) as { balance_vnd: number } | undefined;
    if (!acc) continue;

    const accTxs = db
      .prepare(
        `SELECT id, type, amount_vnd, balance_after_vnd
         FROM transactions
         WHERE user_id = ?
           AND account_id = ?
           AND review_status != 'IGNORED'
         ORDER BY occurred_at DESC, created_at DESC`
      )
      .all(userId, accId) as Array<{
      id: string;
      type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
      amount_vnd: number;
      balance_after_vnd: number | null;
    }>;

    let runningBalance = acc.balance_vnd;

    for (const tx of accTxs) {
      if (typeof tx.balance_after_vnd === 'number' && Number.isFinite(tx.balance_after_vnd)) {
        runningBalance = tx.balance_after_vnd;
      }
      computedByTxId.set(tx.id, runningBalance);

      // Step backwards to balance immediately before this transaction
      if (tx.type === 'EXPENSE') {
        runningBalance += tx.amount_vnd;
      } else if (tx.type === 'INCOME') {
        runningBalance -= tx.amount_vnd;
      }
    }
  }

  return rows.map((row) => {
    const id = typeof row.id === 'string' ? row.id : '';
    const existing =
      typeof row.balance_after_vnd === 'number' && Number.isFinite(row.balance_after_vnd)
        ? row.balance_after_vnd
        : null;
    const resolved = existing ?? computedByTxId.get(id) ?? null;
    return {
      ...row,
      balance_after_vnd: resolved,
    };
  });
}

export interface CategoryStatItem {
  categoryId: string;
  slug: string;
  name: string;
  icon?: string;
  color: string;
  amountVnd: number;
  percent: number;
  count: number;
}

export interface CalendarDayStat {
  date: string;
  day: number;
  incomeVnd: number;
  expenseVnd: number;
  netVnd: number;
  txCount: number;
  creditRepayVnd: number;
  transferCount: number;
}

export interface MonthlyTrendPoint {
  monthKey: string;
  label: string;
  incomeVnd: number;
  expenseVnd: number;
}

export interface CreditCardAccountStat {
  accountId: string;
  name: string;
  accountHint: string | null;
  spentMonthVnd: number;
  refundMonthVnd: number;
  paidMonthVnd: number;
  txCount: number;
  currentDebtVnd: number;
  creditLimitVnd: number;
  utilizationPercent: number;
}

export interface CreditCardMonthlyStats {
  totalSpentVnd: number;
  totalRefundVnd: number;
  totalPaidVnd: number;
  txCount: number;
  shareOfMonthlyExpensePercent: number;
  totalCurrentDebtVnd: number;
  totalCreditLimitVnd: number;
  cards: CreditCardAccountStat[];
  byCategory: CategoryStatItem[];
  monthlyTrend: Array<{ monthKey: string; label: string; spentVnd: number }>;
  transactions: Array<Record<string, unknown>>;
}

export interface MonthlyStatsResponse {
  workspaceId: string;
  workspaceName: string;
  monthKey: string;
  year: number;
  month: number;
  daysInMonth: number;
  firstWeekdayMon0: number;
  todayVnDate: string;
  totalIncomeVnd: number;
  totalExpenseVnd: number;
  totalTransferVnd: number;
  netCashflowVnd: number;
  txCount: number;
  avgDailyExpenseVnd: number;
  calendarDays: CalendarDayStat[];
  expenseByCategory: CategoryStatItem[];
  incomeByCategory: CategoryStatItem[];
  monthlyTrend: MonthlyTrendPoint[];
  transactions: Array<Record<string, unknown>>;
  topExpenses: Array<Record<string, unknown>>;
  creditCardStats: CreditCardMonthlyStats;
}

function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function computeMonthlyStatsAndCalendar(
  db: DbInstance,
  params: {
    userId: string;
    workspaceId?: string;
    monthKey?: string;
  }
): MonthlyStatsResponse {
  const ws = params.workspaceId
    ? (db
        .prepare('SELECT id, name FROM workspaces WHERE id = ? AND user_id = ?')
        .get(params.workspaceId, params.userId) as { id: string; name: string } | undefined)
    : (db
        .prepare(
          'SELECT id, name FROM workspaces WHERE user_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1'
        )
        .get(params.userId) as { id: string; name: string } | undefined);

  if (!ws) {
    throw new Error('Không tìm thấy sổ chi tiêu.');
  }

  const rawMonth = params.monthKey && /^\d{4}-\d{2}$/.test(params.monthKey)
    ? params.monthKey
    : getCurrentVietnamMonthKey();

  const [year, month] = rawMonth.split('-').map((n) => Number.parseInt(n, 10));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const jsWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const firstWeekdayMon0 = (jsWeekday + 6) % 7; // 0=Mon..6=Sun
  const todayVnDate = toVietnamDateString(new Date().toISOString());

  // Fetch 6 months of transactions for trend + target month detail
  const sixMonthsStart = shiftMonthKey(rawMonth, -5);
  const queryStartIso = `${sixMonthsStart}-01T00:00:00.000Z`;
  const nextMonthKey = shiftMonthKey(rawMonth, 1);
  const queryEndIso = `${nextMonthKey}-02T00:00:00.000Z`;

  const rawRows = db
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
       WHERE t.user_id = ?
         AND t.workspace_id = ?
         AND t.review_status != 'IGNORED'
         AND t.occurred_at >= ?
         AND t.occurred_at < ?
       ORDER BY t.occurred_at DESC, t.created_at DESC`
    )
    .all(params.userId, ws.id, queryStartIso, queryEndIso) as Array<Record<string, unknown>>;

  const enrichedAll: Array<
    Record<string, unknown> & { balance_after_vnd: number | null; vn_date: string }
  > = attachHistoricalBalances(db, params.userId, rawRows).map((r) => ({
    ...r,
    vn_date: toVietnamDateString(String(r.occurred_at)),
  }));

  // 6-Month trend buckets
  const trendKeys: string[] = [];
  for (let i = -5; i <= 0; i++) {
    trendKeys.push(shiftMonthKey(rawMonth, i));
  }
  const trendMap = new Map<string, MonthlyTrendPoint>();
  for (const mk of trendKeys) {
    const mNum = Number.parseInt(mk.slice(5, 7), 10);
    trendMap.set(mk, { monthKey: mk, label: `T${mNum}`, incomeVnd: 0, expenseVnd: 0 });
  }

  for (const r of enrichedAll) {
    const mk = String(r.vn_date).slice(0, 7);
    const bucket = trendMap.get(mk);
    if (!bucket) continue;
    if (r.type === 'INCOME') bucket.incomeVnd += Number(r.net_amount_vnd ?? 0);
    if (r.type === 'EXPENSE') bucket.expenseVnd += Number(r.net_amount_vnd ?? 0);
  }

  // Filter strictly to selected Vietnam month
  const monthTxs = enrichedAll.filter((r) => String(r.vn_date).startsWith(rawMonth));

  let totalIncomeVnd = 0;
  let totalExpenseVnd = 0;
  let totalTransferVnd = 0;
  let txCount = 0;

  const dayMap = new Map<string, CalendarDayStat>();
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${rawMonth}-${String(d).padStart(2, '0')}`;
    dayMap.set(dateStr, {
      date: dateStr,
      day: d,
      incomeVnd: 0,
      expenseVnd: 0,
      netVnd: 0,
      txCount: 0,
      creditRepayVnd: 0,
      transferCount: 0,
    });
  }

  const expCatMap = new Map<string, CategoryStatItem>();
  const incCatMap = new Map<string, CategoryStatItem>();

  for (const r of monthTxs) {
    const type = String(r.type);
    const netAmt = Number(r.net_amount_vnd ?? 0);
    const grossAmt = Number(r.amount_vnd ?? 0);
    const vnDate = String(r.vn_date);
    const dayBucket = dayMap.get(vnDate);

    if (type === 'TRANSFER') {
      totalTransferVnd += grossAmt;
      if (dayBucket) {
        dayBucket.transferCount += 1;
        const noteStr = String(r.note ?? '');
        const isCreditLimitRestore =
          String(r.account_kind) === 'CREDIT' ||
          /^(?:Cộng hạn mức|Hoàn hạn mức|Đã thanh toán dư nợ)/i.test(noteStr);
        if (isCreditLimitRestore) {
          dayBucket.creditRepayVnd += grossAmt;
        }
      }
      continue;
    }

    txCount += 1;
    if (type === 'INCOME') {
      totalIncomeVnd += netAmt;
      if (dayBucket) {
        dayBucket.incomeVnd += netAmt;
        dayBucket.netVnd += netAmt;
        dayBucket.txCount += 1;
      }
      const catId = String(r.category_id ?? 'uncategorized_income');
      const existing = incCatMap.get(catId) ?? {
        categoryId: catId,
        slug: String(r.category_slug ?? 'side_income'),
        name: String(r.category_name ?? 'Thu nhập khác'),
        icon: typeof r.category_icon === 'string' ? r.category_icon : undefined,
        color: String(r.category_color ?? '#00A88F'),
        amountVnd: 0,
        percent: 0,
        count: 0,
      };
      existing.amountVnd += netAmt;
      existing.count += 1;
      incCatMap.set(catId, existing);
    } else if (type === 'EXPENSE') {
      totalExpenseVnd += netAmt;
      if (dayBucket) {
        dayBucket.expenseVnd += netAmt;
        dayBucket.netVnd -= netAmt;
        dayBucket.txCount += 1;
      }
      const catId = String(r.category_id ?? 'uncategorized_expense');
      const existing = expCatMap.get(catId) ?? {
        categoryId: catId,
        slug: String(r.category_slug ?? 'other_expense'),
        name: String(r.category_name ?? 'Chi tiêu khác'),
        icon: typeof r.category_icon === 'string' ? r.category_icon : undefined,
        color: String(r.category_color ?? '#EE4D2D'),
        amountVnd: 0,
        percent: 0,
        count: 0,
      };
      existing.amountVnd += netAmt;
      existing.count += 1;
      expCatMap.set(catId, existing);
    }
  }

  const finalizeCats = (map: Map<string, CategoryStatItem>, total: number): CategoryStatItem[] =>
    Array.from(map.values())
      .filter((c) => c.amountVnd > 0)
      .sort((a, b) => b.amountVnd - a.amountVnd)
      .map((c) => ({
        ...c,
        percent: total > 0 ? Math.round((c.amountVnd / total) * 1000) / 10 : 0,
      }));

  const isCurrentMonth = rawMonth === getCurrentVietnamMonthKey();
  const elapsedDays = isCurrentMonth
    ? Math.max(1, Number.parseInt(todayVnDate.slice(8, 10), 10))
    : daysInMonth;

  const topExpenses = monthTxs
    .filter((r) => r.type === 'EXPENSE' && Number(r.net_amount_vnd ?? 0) > 0)
    .sort((a, b) => Number(b.net_amount_vnd ?? 0) - Number(a.net_amount_vnd ?? 0))
    .slice(0, 5);

  // =========================================================================
  // CREDIT CARD DEDICATED STATISTICS (per-card spend, debt/limit, category donut, 6-month trend)
  // =========================================================================
  const creditAccounts = db
    .prepare(
      `SELECT id, name, account_number_hint, balance_vnd, credit_limit_vnd
       FROM accounts
       WHERE user_id = ? AND workspace_id = ? AND kind = 'CREDIT'
       ORDER BY created_at ASC`
    )
    .all(params.userId, ws.id) as Array<{
    id: string;
    name: string;
    account_number_hint: string | null;
    balance_vnd: number;
    credit_limit_vnd: number;
  }>;

  const cardStatMap = new Map<string, CreditCardAccountStat>();
  for (const cc of creditAccounts) {
    const currentDebt = Math.max(0, -cc.balance_vnd);
    const limit = cc.credit_limit_vnd || 0;
    cardStatMap.set(cc.id, {
      accountId: cc.id,
      name: cc.name,
      accountHint: cc.account_number_hint,
      spentMonthVnd: 0,
      refundMonthVnd: 0,
      paidMonthVnd: 0,
      txCount: 0,
      currentDebtVnd: currentDebt,
      creditLimitVnd: limit,
      utilizationPercent: limit > 0 ? Math.min(100, Math.round((currentDebt / limit) * 100)) : 0,
    });
  }

  const ccTrendMap = new Map<string, { monthKey: string; label: string; spentVnd: number }>();
  for (const mk of trendKeys) {
    const mNum = Number.parseInt(mk.slice(5, 7), 10);
    ccTrendMap.set(mk, { monthKey: mk, label: `T${mNum}`, spentVnd: 0 });
  }
  for (const r of enrichedAll) {
    if (String(r.account_kind) !== 'CREDIT') continue;
    if (String(r.type) !== 'EXPENSE') continue;
    const mk = String(r.vn_date).slice(0, 7);
    const b = ccTrendMap.get(mk);
    if (b) b.spentVnd += Number(r.net_amount_vnd ?? 0);
  }

  const ccCatMap = new Map<string, CategoryStatItem>();
  const ccMonthTxs = monthTxs.filter((r) => String(r.account_kind) === 'CREDIT');
  let ccTotalSpentVnd = 0;
  let ccTotalRefundVnd = 0;
  let ccTotalPaidVnd = 0;
  let ccTxCount = 0;

  for (const r of ccMonthTxs) {
    const type = String(r.type);
    const accId = String(r.account_id);
    const netAmt = Number(r.net_amount_vnd ?? 0);
    const grossAmt = Number(r.amount_vnd ?? 0);
    const cardEntry = cardStatMap.get(accId);

    if (type === 'EXPENSE') {
      ccTotalSpentVnd += netAmt;
      ccTxCount += 1;
      if (cardEntry) {
        cardEntry.spentMonthVnd += netAmt;
        cardEntry.txCount += 1;
      }
      const catId = String(r.category_id ?? 'uncategorized_expense');
      const existing = ccCatMap.get(catId) ?? {
        categoryId: catId,
        slug: String(r.category_slug ?? 'other_expense'),
        name: String(r.category_name ?? 'Chi tiêu khác'),
        icon: typeof r.category_icon === 'string' ? r.category_icon : undefined,
        color: String(r.category_color ?? '#EE4D2D'),
        amountVnd: 0,
        percent: 0,
        count: 0,
      };
      existing.amountVnd += netAmt;
      existing.count += 1;
      ccCatMap.set(catId, existing);
    } else if (type === 'INCOME') {
      ccTotalRefundVnd += netAmt;
      if (cardEntry) cardEntry.refundMonthVnd += netAmt;
    } else if (type === 'TRANSFER') {
      ccTotalPaidVnd += grossAmt;
      if (cardEntry) cardEntry.paidMonthVnd += grossAmt;
    }
  }

  const cardsList = Array.from(cardStatMap.values());
  const totalCurrentDebtVnd = cardsList.reduce((acc, c) => acc + c.currentDebtVnd, 0);
  const totalCreditLimitVnd = cardsList.reduce((acc, c) => acc + c.creditLimitVnd, 0);

  const creditCardStats: CreditCardMonthlyStats = {
    totalSpentVnd: ccTotalSpentVnd,
    totalRefundVnd: ccTotalRefundVnd,
    totalPaidVnd: ccTotalPaidVnd,
    txCount: ccTxCount,
    shareOfMonthlyExpensePercent:
      totalExpenseVnd > 0 ? Math.round((ccTotalSpentVnd / totalExpenseVnd) * 1000) / 10 : 0,
    totalCurrentDebtVnd,
    totalCreditLimitVnd,
    cards: cardsList,
    byCategory: finalizeCats(ccCatMap, ccTotalSpentVnd),
    monthlyTrend: trendKeys.map((k) => ccTrendMap.get(k)!),
    transactions: ccMonthTxs,
  };

  return {
    workspaceId: ws.id,
    workspaceName: ws.name,
    monthKey: rawMonth,
    year,
    month,
    daysInMonth,
    firstWeekdayMon0,
    todayVnDate,
    totalIncomeVnd,
    totalExpenseVnd,
    totalTransferVnd,
    netCashflowVnd: totalIncomeVnd - totalExpenseVnd,
    txCount,
    avgDailyExpenseVnd: Math.round(totalExpenseVnd / elapsedDays),
    calendarDays: Array.from(dayMap.values()),
    expenseByCategory: finalizeCats(expCatMap, totalExpenseVnd),
    incomeByCategory: finalizeCats(incCatMap, totalIncomeVnd),
    monthlyTrend: trendKeys.map((k) => trendMap.get(k)!),
    transactions: monthTxs,
    topExpenses,
    creditCardStats,
  };
}
