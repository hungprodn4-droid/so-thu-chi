export type WorkspaceType = 'PERSONAL' | 'BUSINESS' | 'CUSTODIAL';

export interface Workspace {
  id: string;
  name: string;
  type: WorkspaceType;
  is_default: number;
  monthly_income_vnd: number;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  isOwner: boolean;
  webhookKey: string;
  telegramLinked: boolean;
  telegramChatId: string | null;
  telegramLinkCode: string | null;
  telegramLinkExpiresAt: string | null;
  hasGeminiKey: boolean;
  inviteCode?: string;
  hasTelegramBotToken: boolean;
  workspaces: Workspace[];
}

export interface Account {
  id: string;
  workspace_id: string;
  name: string;
  kind: 'BANK' | 'EWALLET' | 'CASH' | 'CREDIT';
  institution_id: string | null;
  account_number_hint: string | null;
  balance_vnd: number;
  credit_limit_vnd?: number;
  statement_day?: number | null;
  due_day?: number | null;
  color?: string | null;
}

export interface DebtItem {
  id: string;
  workspace_id: string;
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
  created_at: string;
}

export interface Category {
  id: string;
  workspace_id: string;
  slug: string;
  name: string;
  kind: 'EXPENSE' | 'INCOME';
  icon: string;
  color: string;
  monthly_budget_vnd: number;
}

export interface Commitment {
  id: string;
  workspace_id: string;
  kind: 'FIXED_SAVING' | 'FIXED_BILL' | 'SINKING_FUND';
  name: string;
  target_amount_vnd: number;
  accumulated_vnd: number;
  monthly_slice_vnd: number;
  due_day_of_month: number | null;
  target_date: string | null;
  is_active: number;
}

export interface AutoRule {
  id: string;
  workspace_id: string;
  pattern_keyword: string | null;
  counterparty_account: string | null;
  category_id: string;
  category_name: string;
  hit_count: number;
}

export interface TransactionItem {
  id: string;
  workspace_id: string;
  account_id: string;
  account_name: string;
  account_kind: string;
  account_color?: string | null;
  category_id: string | null;
  category_name: string | null;
  category_slug: string | null;
  category_icon?: string | null;
  category_color: string | null;
  suggested_category_name?: string | null;
  type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
  amount_vnd: number;
  net_amount_vnd: number;
  counterparty: string | null;
  counterparty_account: string | null;
  note: string | null;
  raw_source_text: string | null;
  source: string;
  confidence: number;
  review_status: 'CONFIRMED' | 'NEEDS_REVIEW' | 'IGNORED';
  transfer_pair_id: string | null;
  is_reimbursable: number;
  expected_self_share_vnd: number | null;
  balance_after_vnd?: number | null;
  vn_date?: string;
  occurred_at: string;
}

export interface ReimbursementLinkItem {
  id: string;
  expense_tx_id: string;
  refund_tx_id: string;
  allocated_vnd: number;
  refund_note: string | null;
  refund_counterparty: string | null;
  refund_date: string;
  expense_note: string | null;
}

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
  workspaceType: WorkspaceType;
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
  creditRepayVnd?: number;
  transferCount?: number;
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
  transactions: TransactionItem[];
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
  transactions: TransactionItem[];
  topExpenses: TransactionItem[];
  creditCardStats: CreditCardMonthlyStats;
}
