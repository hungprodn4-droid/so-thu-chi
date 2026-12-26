import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { TransactionEditSheet } from '../components/TransactionEditSheet.tsx';
import {
  apiFetch,
  formatShortDateTime,
  formatVnd,
  getStoredToken,
} from '../lib/api.ts';
import { resolveCategoryEmoji } from '../lib/categoryIcons.ts';
import {
  getWalletVisual,
  isCreditCardOutflowTransfer,
  isCreditLimitRestoreTx,
} from '../lib/walletStyles.ts';
import type {
  Account,
  Category,
  CategoryStatItem,
  MonthlyStatsResponse,
  ReimbursementLinkItem,
  TransactionItem,
} from '../types.ts';

interface StatsPageProps {
  workspaceId: string;
  workspaceName: string;
  accounts: Account[];
  categories: Category[];
  reimbursementLinks?: ReimbursementLinkItem[];
  onRefreshFinance: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function getCurrentVnMonthKey(): string {
  const vnMs = Date.now() + 7 * 60 * 60 * 1000;
  return new Date(vnMs).toISOString().slice(0, 7);
}

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map((n) => Number.parseInt(n, 10));
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatCompactMoney(amount: number): string {
  const abs = Math.abs(amount);
  if (abs === 0) return '';
  if (abs >= 1_000_000_000) {
    const v = abs / 1_000_000_000;
    return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}tỷ`;
  }
  if (abs >= 1_000_000) {
    const v = abs / 1_000_000;
    return `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}tr`;
  }
  if (abs >= 1_000) {
    return `${Math.round(abs / 1_000)}k`;
  }
  return String(abs);
}

const DonutChart: React.FC<{ items: CategoryStatItem[]; totalVnd: number; label: string }> = ({
  items,
  totalVnd,
  label,
}) => {
  const radius = 56;
  const stroke = 18;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div style={{ display: 'flex', justifyContent: 'center', margin: '8px 0 12px' }}>
      <div style={{ position: 'relative', width: 152, height: 152 }}>
        <svg width="152" height="152" viewBox="0 0 152 152" style={{ transform: 'rotate(-90deg)' }}>
          <circle
            cx="76"
            cy="76"
            r={radius}
            fill="none"
            stroke="var(--bg-muted)"
            strokeWidth={stroke}
          />
          {totalVnd > 0 &&
            items.map((item) => {
              const frac = item.amountVnd / totalVnd;
              const dashLen = Math.max(0, frac * circumference - 1.5);
              const segOffset = offset;
              offset += frac * circumference;
              return (
                <circle
                  key={item.categoryId}
                  cx="76"
                  cy="76"
                  r={radius}
                  fill="none"
                  stroke={item.color || '#EE4D2D'}
                  strokeWidth={stroke}
                  strokeDasharray={`${dashLen} ${circumference}`}
                  strokeDashoffset={-segOffset}
                />
              );
            })}
        </svg>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            padding: '0 16px',
          }}
        >
          <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>{label}</div>
          <div className="num" style={{ fontSize: 13.5, fontWeight: 800, marginTop: 2 }}>
            {formatVnd(totalVnd)}
          </div>
        </div>
      </div>
    </div>
  );
};

export const StatsPage: React.FC<StatsPageProps> = ({
  workspaceId,
  workspaceName,
  accounts,
  categories,
  reimbursementLinks = [],
  onRefreshFinance,
  onNotify,
}) => {
  const [monthKey, setMonthKey] = useState<string>(getCurrentVnMonthKey);
  const [stats, setStats] = useState<MonthlyStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<'EXPENSE' | 'INCOME'>('EXPENSE');
  const [activeView, setActiveView] = useState<'CALENDAR' | 'CHARTS' | 'CREDIT'>('CALENDAR');
  const [selectedCardId, setSelectedCardId] = useState<string>('ALL');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedCreditCatId, setSelectedCreditCatId] = useState<string | null>(null);
  const [editingTx, setEditingTx] = useState<TransactionItem | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ stats: MonthlyStatsResponse }>(
        `/api/finance/stats?workspaceId=${encodeURIComponent(workspaceId)}&month=${encodeURIComponent(monthKey)}`
      );
      setStats(res.stats);
      setSelectedDate((prev) => {
        if (prev && prev.startsWith(res.stats.monthKey)) return prev;
        return res.stats.todayVnDate.startsWith(res.stats.monthKey)
          ? res.stats.todayVnDate
          : null;
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải thống kê.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, monthKey, onNotify]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleExportCsv = async () => {
    try {
      const token = getStoredToken();
      const resp = await fetch(
        `/api/finance/export.csv?workspaceId=${encodeURIComponent(workspaceId)}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        }
      );
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `so-thu-chi-${monthKey}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Đã tải file Excel (CSV)!');
    } catch {
      onNotify('Không thể tải file CSV.');
    }
  };

  const monthTitle = stats
    ? `Tháng ${String(stats.month).padStart(2, '0')} / ${stats.year}`
    : monthKey;

  const selectedDayInfo = stats?.calendarDays.find((d) => d.date === selectedDate) ?? null;
  const visibleTxs = stats
    ? selectedDate
      ? stats.transactions.filter((t) => t.vn_date === selectedDate)
      : stats.transactions
    : [];

  const activeCategories = stats
    ? chartMode === 'EXPENSE'
      ? stats.expenseByCategory
      : stats.incomeByCategory
    : [];
  const activeCatTotal = stats
    ? chartMode === 'EXPENSE'
      ? stats.totalExpenseVnd
      : stats.totalIncomeVnd
    : 0;

  const maxTrendVal = stats
    ? Math.max(
        1,
        ...stats.monthlyTrend.flatMap((m) => [m.incomeVnd, m.expenseVnd])
      )
    : 1;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Month Navigator Header */}
      <section
        className="surface-card"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 12px',
          marginBottom: 0,
        }}
      >
        <button
          id="stats-prev-month-btn"
          type="button"
          className="secondary-btn"
          style={{ padding: '6px 10px', height: 34 }}
          onClick={() => setMonthKey((m) => shiftMonth(m, -1))}
          aria-label="Tháng trước"
        >
          <ChevronLeft size={16} />
        </button>

        <div style={{ textAlign: 'center' }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>{monthTitle}</div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
            Sổ: {workspaceName}
          </div>
        </div>

        <button
          id="stats-next-month-btn"
          type="button"
          className="secondary-btn"
          style={{ padding: '6px 10px', height: 34 }}
          onClick={() => setMonthKey((m) => shiftMonth(m, 1))}
          aria-label="Tháng sau"
        >
          <ChevronRight size={16} />
        </button>
      </section>

      {/* Clean Monthly Summary Strip: Thu / Chi / Chênh lệch + Tổng giao dịch */}
      <section
        className="surface-card"
        style={{
          padding: '12px 10px 10px',
          marginBottom: 0,
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 6,
            textAlign: 'center',
          }}
        >
          <div>
            <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Tổng Thu</div>
            <div
              className="num"
              style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--brand-teal)', marginTop: 2 }}
            >
              +{formatVnd(stats?.totalIncomeVnd ?? 0)}
            </div>
          </div>
          <div
            style={{
              borderLeft: '1px solid var(--hairline)',
              borderRight: '1px solid var(--hairline)',
            }}
          >
            <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Tổng Chi</div>
            <div
              className="num"
              style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--brand-orange)', marginTop: 2 }}
            >
              -{formatVnd(stats?.totalExpenseVnd ?? 0)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Chênh lệch</div>
            <div
              className="num"
              style={{
                fontSize: 13.5,
                fontWeight: 800,
                color:
                  (stats?.netCashflowVnd ?? 0) >= 0 ? 'var(--brand-teal)' : 'var(--coral-700)',
                marginTop: 2,
              }}
            >
              {(stats?.netCashflowVnd ?? 0) >= 0 ? '+' : ''}
              {formatVnd(stats?.netCashflowVnd ?? 0)}
            </div>
          </div>
        </div>

        {/* Monthly Total Transactions Counter Row */}
        {(() => {
          const allMonthTxs = stats?.transactions ?? [];
          const expCount = allMonthTxs.filter((t) => t.type === 'EXPENSE').length;
          const incCount = allMonthTxs.filter((t) => t.type === 'INCOME').length;
          const trfCount = allMonthTxs.filter((t) => t.type === 'TRANSFER').length;
          return (
            <div
              id="stats-monthly-total-tx"
              style={{
                marginTop: 10,
                paddingTop: 9,
                borderTop: '1px solid var(--hairline)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
              }}
            >
              <span>
                🧾 Tổng giao dịch tháng:{' '}
                <strong className="num" style={{ color: 'var(--ink-primary)' }}>
                  {allMonthTxs.length} GD
                </strong>
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }} className="num">
                {expCount} chi • {incCount} thu
                {trfCount > 0 ? ` • ${trfCount} chuyển ví` : ''}
              </span>
            </div>
          );
        })()}

        {/* Quick Credit Card Spending Strip inside Monthly Summary */}
        {stats?.creditCardStats &&
          (stats.creditCardStats.txCount > 0 || stats.creditCardStats.totalCurrentDebtVnd > 0) && (
            <button
              id="stats-credit-quick-row"
              type="button"
              onClick={() => setActiveView('CREDIT')}
              style={{
                width: '100%',
                marginTop: 7,
                paddingTop: 7,
                borderTop: '1px dashed var(--hairline)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                textAlign: 'left',
              }}
            >
              <span>
                💳 Chi thẻ tín dụng:{' '}
                <strong className="num" style={{ color: 'var(--brand-orange)' }}>
                  {formatVnd(stats.creditCardStats.totalSpentVnd)}
                </strong>{' '}
                <span style={{ color: 'var(--ink-secondary)' }} className="num">
                  ({stats.creditCardStats.txCount} GD
                  {stats.creditCardStats.shareOfMonthlyExpensePercent > 0
                    ? ` • ${stats.creditCardStats.shareOfMonthlyExpensePercent}%`
                    : ''}
                  )
                </span>
              </span>
              <span style={{ color: 'var(--brand-orange)', fontWeight: 700, fontSize: 11.5 }}>
                Xem ›
              </span>
            </button>
          )}
      </section>

      {/* Clean 3-Mode View Switcher: Daily Calendar | Category Charts | Credit Card Stats */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 5,
          background: 'var(--bg-surface)',
          padding: 4,
          borderRadius: 12,
          border: '1px solid var(--hairline)',
        }}
      >
        <button
          id="stats-tab-calendar"
          type="button"
          className={activeView === 'CALENDAR' ? 'primary-btn' : 'secondary-btn'}
          style={{ height: 36, borderRadius: 9, fontSize: 12.5, padding: '0 6px' }}
          onClick={() => setActiveView('CALENDAR')}
        >
          📅 Lịch ngày
        </button>
        <button
          id="stats-tab-charts"
          type="button"
          className={activeView === 'CHARTS' ? 'primary-btn' : 'secondary-btn'}
          style={{ height: 36, borderRadius: 9, fontSize: 12.5, padding: '0 6px' }}
          onClick={() => setActiveView('CHARTS')}
        >
          🍩 Danh mục
        </button>
        <button
          id="stats-tab-credit"
          type="button"
          className={activeView === 'CREDIT' ? 'primary-btn' : 'secondary-btn'}
          style={{ height: 36, borderRadius: 9, fontSize: 12.5, padding: '0 6px' }}
          onClick={() => setActiveView('CREDIT')}
        >
          💳 Thẻ TD
          {(stats?.creditCardStats?.txCount ?? 0) > 0
            ? ` (${stats!.creditCardStats.txCount})`
            : ''}
        </button>
      </div>

      {loading && !stats ? (
        <div style={{ textAlign: 'center', padding: 32, color: 'var(--ink-secondary)', fontSize: 13 }}>
          Đang tải thống kê...
        </div>
      ) : stats && activeView === 'CALENDAR' ? (
        <>
          {/* Full-Month Daily Calendar Grid (All days of the month in ONE screen!) */}
          <section className="surface-card" style={{ padding: '12px 8px', marginBottom: 0 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '0 4px 8px',
              }}
            >
              <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                Thu chi từng ngày ({monthTitle})
              </span>
              <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }} className="num">
                TB chi: {formatVnd(stats.avgDailyExpenseVnd)}/ngày
              </span>
            </div>

            <div className="cal-weekdays">
              {WEEKDAY_LABELS.map((w) => (
                <div key={w} className="cal-weekday">
                  {w}
                </div>
              ))}
            </div>

            <div className="cal-grid">
              {Array.from({ length: stats.firstWeekdayMon0 }).map((_, idx) => (
                <div key={`pad-${idx}`} className="cal-cell empty" />
              ))}
              {stats.calendarDays.map((day) => {
                const isSelected = selectedDate === day.date;
                const isToday = stats.todayVnDate === day.date;
                const hasActivity =
                  day.incomeVnd > 0 ||
                  day.expenseVnd > 0 ||
                  day.txCount > 0 ||
                  (day.transferCount ?? 0) > 0;
                return (
                  <button
                    key={day.date}
                    type="button"
                    className={`cal-cell ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''} ${hasActivity ? 'has-data' : ''}`}
                    onClick={() => setSelectedDate(isSelected ? null : day.date)}
                  >
                    <span className="cal-day-num">{day.day}</span>
                    {day.incomeVnd > 0 && (
                      <span className="cal-amt inc">+{formatCompactMoney(day.incomeVnd)}</span>
                    )}
                    {day.expenseVnd > 0 && (
                      <span className="cal-amt exp">-{formatCompactMoney(day.expenseVnd)}</span>
                    )}
                    {(day.creditRepayVnd ?? 0) > 0 && (
                      <span className="cal-amt trf">⇄ Thẻ</span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Selected Day (or Whole Month) Transaction History with Wallet Colors & Clean Credit-Card Limit Restore */}
          <section className="surface-card" style={{ marginBottom: 0 }}>
            <div className="section-heading" style={{ marginBottom: 8 }}>
              <span>
                {selectedDayInfo
                  ? `Chi tiết ngày ${String(selectedDayInfo.day).padStart(2, '0')}/${String(stats.month).padStart(2, '0')} (${visibleTxs.length} GD)`
                  : `Tất cả giao dịch ${monthTitle} (${stats.transactions.length} GD)`}
              </span>
              {selectedDate ? (
                <button
                  type="button"
                  onClick={() => setSelectedDate(null)}
                  style={{ fontSize: 'var(--fs-sub)', color: 'var(--brand-orange)', fontWeight: 800 }}
                >
                  Xem cả tháng
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleExportCsv()}
                  style={{
                    fontSize: 'var(--fs-sub)',
                    color: 'var(--brand-teal)',
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <Download size={14} /> Excel
                </button>
              )}
            </div>

            {selectedDayInfo && (
              <>
                <div
                  id="stats-daily-summary-strip"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 6,
                    background: 'var(--bg-subtle)',
                    padding: '9px 10px',
                    borderRadius: 12,
                    marginBottom: (selectedDayInfo.creditRepayVnd ?? 0) > 0 ? 8 : 10,
                    textAlign: 'center',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 'calc(11px * var(--zoom-factor))', color: 'var(--ink-secondary)', fontWeight: 700 }}>
                      Tổng GD
                    </div>
                    <strong className="num" style={{ fontSize: 'var(--fs-sub)', color: 'var(--ink-primary)' }}>
                      {visibleTxs.length} GD
                    </strong>
                  </div>
                  <div
                    style={{
                      borderLeft: '1px solid var(--hairline)',
                      borderRight: '1px solid var(--hairline)',
                    }}
                  >
                    <div style={{ fontSize: 'calc(11px * var(--zoom-factor))', color: 'var(--ink-secondary)', fontWeight: 700 }}>
                      Thu thực tế
                    </div>
                    <strong className="num" style={{ fontSize: 'var(--fs-sub)', color: 'var(--brand-teal)' }}>
                      {selectedDayInfo.incomeVnd > 0 ? `+${formatVnd(selectedDayInfo.incomeVnd)}` : '0đ'}
                    </strong>
                  </div>
                  <div>
                    <div style={{ fontSize: 'calc(11px * var(--zoom-factor))', color: 'var(--ink-secondary)', fontWeight: 700 }}>
                      Chi thực tế
                    </div>
                    <strong className="num" style={{ fontSize: 'var(--fs-sub)', color: 'var(--brand-orange)' }}>
                      {selectedDayInfo.expenseVnd > 0 ? `-${formatVnd(selectedDayInfo.expenseVnd)}` : '0đ'}
                    </strong>
                  </div>
                </div>

                {(selectedDayInfo.creditRepayVnd ?? 0) > 0 && (
                  <div
                    className="info-callout"
                    style={{
                      marginBottom: 10,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span>🔄 Hoàn hạn mức thẻ (0đ Thu/Chi):</span>
                    <strong className="num">⇄ {formatVnd(selectedDayInfo.creditRepayVnd ?? 0)}</strong>
                  </div>
                )}
              </>
            )}

            {visibleTxs.length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: '22px 10px',
                  fontSize: 'var(--fs-sub)',
                  color: 'var(--ink-secondary)',
                }}
              >
                {selectedDate
                  ? 'Ngày này không phát sinh giao dịch nào.'
                  : 'Chưa có giao dịch nào trong tháng này.'}
              </div>
            ) : (
              <div className="tx-list">
                {visibleTxs.map((tx) => {
                  const isDarkTheme = document.documentElement.getAttribute('data-theme') === 'dark';
                  const customColor =
                    tx.account_color ?? accounts.find((a) => a.id === tx.account_id)?.color ?? null;
                  const wVis = getWalletVisual(
                    tx.account_kind,
                    tx.account_name,
                    tx.account_id,
                    customColor
                  );
                  const wBg = isDarkTheme ? wVis.bgDark : wVis.bgLight;
                  const wInk = isDarkTheme ? wVis.inkDark : wVis.inkLight;
                  const isCcRestore = isCreditLimitRestoreTx(tx);
                  const isCcPayOut = isCreditCardOutflowTransfer(tx);
                  const emoji = isCcRestore
                    ? '🔄'
                    : tx.type === 'TRANSFER'
                      ? '⇄'
                      : resolveCategoryEmoji(tx.category_icon, tx.category_slug);

                  return (
                    <div
                      key={tx.id}
                      className="tx-item with-wallet-strip"
                      role="button"
                      tabIndex={0}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setEditingTx(tx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setEditingTx(tx);
                      }}
                    >
                      <div
                        className="wallet-left-strip"
                        style={{ background: isCcRestore ? '#0284C7' : wVis.accent }}
                      />
                      <div
                        className="tx-avatar"
                        style={{
                          background: isCcRestore ? 'var(--info-bg)' : wBg,
                          borderColor: isCcRestore ? 'var(--info-border)' : wVis.accent,
                        }}
                      >
                        {emoji}
                      </div>
                      <div className="tx-main">
                        <div className="tx-title">
                          {isCcRestore
                            ? tx.note || 'Hoàn hạn mức thẻ tín dụng'
                            : tx.note || tx.counterparty || 'Giao dịch'}
                        </div>
                        <div className="tx-sub">
                          <span
                            className="wallet-badge-pill"
                            style={{
                              background: wBg,
                              color: wInk,
                              border: `1.5px solid ${wVis.accent}`,
                            }}
                          >
                            {wVis.icon} {tx.account_name}
                          </span>
                          <span>
                            {isCcRestore
                              ? 'Khôi phục HM • 0đ Thu'
                              : isCcPayOut
                                ? 'Trả thẻ TD • 0đ Chi'
                                : tx.type === 'TRANSFER'
                                  ? 'Chuyển ví (0đ)'
                                  : tx.category_name ?? 'Khác'}
                          </span>
                          {tx.is_reimbursable === 1 && (
                            <span className="tx-badge reimb">Chi hộ</span>
                          )}
                        </div>
                        {typeof tx.balance_after_vnd === 'number' && (
                          <div
                            style={{
                              fontSize: 'calc(11.5px * var(--zoom-factor))',
                              fontWeight: 600,
                              color: 'var(--ink-tertiary)',
                              marginTop: 2,
                            }}
                            className="num"
                          >
                            {tx.account_kind === 'CREDIT' ? 'Dư nợ lúc đó:' : 'Dư ví lúc đó:'}{' '}
                            <strong>
                              {formatVnd(
                                tx.account_kind === 'CREDIT'
                                  ? Math.abs(Math.min(0, tx.balance_after_vnd))
                                  : tx.balance_after_vnd
                              )}
                            </strong>
                          </div>
                        )}
                      </div>
                      <div className="tx-amount-col">
                        <div
                          className={`tx-amount ${
                            isCcRestore ? 'credit-repay' : tx.type.toLowerCase()
                          }`}
                        >
                          {tx.type === 'EXPENSE'
                            ? `-${formatVnd(tx.net_amount_vnd)}`
                            : tx.type === 'INCOME'
                              ? `+${formatVnd(tx.net_amount_vnd)}`
                              : isCcRestore || isCcPayOut
                                ? `⇄ ${formatVnd(tx.amount_vnd)}`
                                : tx.note && /^Nhận từ/i.test(tx.note)
                                  ? `+${formatVnd(tx.amount_vnd)}`
                                  : tx.note && /^Chuyển sang/i.test(tx.note)
                                    ? `-${formatVnd(tx.amount_vnd)}`
                                    : `⇄ ${formatVnd(tx.amount_vnd)}`}
                        </div>
                        {tx.net_amount_vnd < tx.amount_vnd && tx.type !== 'TRANSFER' && (
                          <div className="tx-gross-strike">{formatVnd(tx.amount_vnd)}</div>
                        )}
                        <div
                          style={{
                            fontSize: 'calc(11.5px * var(--zoom-factor))',
                            fontWeight: 600,
                            color: isCcRestore ? 'var(--info-ink)' : 'var(--ink-tertiary)',
                          }}
                        >
                          {isCcRestore ? 'Hạn mức · ✎' : `${formatShortDateTime(tx.occurred_at)} · ✎`}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : stats && activeView === 'CHARTS' ? (
        <>
          {/* Donut Chart + Category Breakdown */}
          <section className="surface-card" style={{ marginBottom: 0 }}>
            <div className="section-heading" style={{ marginBottom: 8 }}>
              <span>Cơ cấu theo danh mục</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className={chartMode === 'EXPENSE' ? 'tx-badge reimb' : 'tx-badge'}
                  style={
                    chartMode === 'EXPENSE'
                      ? { background: 'var(--brand-orange-soft)', color: 'var(--brand-orange)', fontWeight: 700 }
                      : undefined
                  }
                  onClick={() => {
                    setChartMode('EXPENSE');
                    setSelectedCategoryId(null);
                  }}
                >
                  Khoản Chi
                </button>
                <button
                  type="button"
                  className="tx-badge"
                  style={
                    chartMode === 'INCOME'
                      ? { background: 'var(--brand-teal-soft)', color: 'var(--brand-teal)', fontWeight: 700 }
                      : undefined
                  }
                  onClick={() => {
                    setChartMode('INCOME');
                    setSelectedCategoryId(null);
                  }}
                >
                  Khoản Thu
                </button>
              </div>
            </div>

            <DonutChart
              items={activeCategories}
              totalVnd={activeCatTotal}
              label={chartMode === 'EXPENSE' ? 'Tổng Chi' : 'Tổng Thu'}
            />

            {activeCategories.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 16, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                Chưa có số liệu {chartMode === 'EXPENSE' ? 'chi tiêu' : 'thu nhập'} trong tháng này.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)', textAlign: 'right' }}>
                  Chạm vào danh mục để xem chi tiết giao dịch ▾
                </div>
                {activeCategories.map((cat) => {
                  const isOpen = selectedCategoryId === cat.categoryId;
                  const fallbackCatId =
                    chartMode === 'INCOME' ? 'uncategorized_income' : 'uncategorized_expense';
                  const catTxs = isOpen
                    ? stats.transactions.filter(
                        (t) =>
                          t.type === chartMode &&
                          (t.category_id ?? fallbackCatId) === cat.categoryId
                      )
                    : [];

                  return (
                    <div
                      key={cat.categoryId}
                      style={{
                        borderRadius: 10,
                        border: isOpen
                          ? `1.5px solid ${cat.color || 'var(--brand-orange)'}`
                          : '1px solid transparent',
                        background: isOpen ? 'var(--bg-subtle)' : 'transparent',
                        padding: isOpen ? '8px 9px' : '2px 0',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedCategoryId(isOpen ? null : cat.categoryId)
                        }
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          display: 'block',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: 13,
                            marginBottom: 4,
                            gap: 6,
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, minWidth: 0 }}>
                            <span>{resolveCategoryEmoji(cat.icon, cat.slug)}</span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {cat.name}
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--ink-tertiary)', fontWeight: 500, flexShrink: 0 }}>
                              ({cat.count} GD • {cat.percent}%)
                            </span>
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                            <strong className="num" style={{ fontSize: 13 }}>
                              {formatVnd(cat.amountVnd)}
                            </strong>
                            <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                              {isOpen ? '▴' : '▾'}
                            </span>
                          </span>
                        </div>
                        <div className="progress-track" style={{ height: 6 }}>
                          <div
                            className="progress-fill"
                            style={{
                              width: `${Math.min(100, cat.percent)}%`,
                              background: cat.color || 'var(--brand-orange)',
                            }}
                          />
                        </div>
                      </button>

                      {isOpen && (
                        <div
                          style={{
                            marginTop: 8,
                            paddingTop: 8,
                            borderTop: '1px dashed var(--hairline)',
                          }}
                        >
                          {catTxs.length === 0 ? (
                            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', textAlign: 'center', padding: 8 }}>
                              Không có giao dịch nào.
                            </div>
                          ) : (
                            <div className="tx-list">
                              {catTxs.map((tx) => (
                                <div
                                  key={tx.id}
                                  className="tx-item"
                                  role="button"
                                  tabIndex={0}
                                  style={{ cursor: 'pointer', padding: '7px 4px' }}
                                  onClick={() => setEditingTx(tx)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') setEditingTx(tx);
                                  }}
                                >
                                  <div className="tx-main">
                                    <div className="tx-title" style={{ fontSize: 12.5 }}>
                                      {tx.note || tx.counterparty || cat.name}
                                    </div>
                                    <div className="tx-sub" style={{ fontSize: 11 }}>
                                      <span>{tx.account_name}</span>
                                      <span>•</span>
                                      <span>{formatShortDateTime(tx.occurred_at)}</span>
                                    </div>
                                  </div>
                                  <div className="tx-amount-col">
                                    <div className={`tx-amount ${tx.type.toLowerCase()}`} style={{ fontSize: 12.5 }}>
                                      {tx.type === 'EXPENSE'
                                        ? `-${formatVnd(tx.net_amount_vnd)}`
                                        : `+${formatVnd(tx.net_amount_vnd)}`}
                                    </div>
                                    <div style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                                      Chạm sửa ✎
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 6-Month Thu vs Chi Comparison */}
          <section className="surface-card" style={{ marginBottom: 0 }}>
            <div className="section-heading" style={{ marginBottom: 10 }}>
              <span>Xu hướng 6 tháng gần nhất</span>
              <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                <span style={{ color: 'var(--brand-teal)', fontWeight: 700 }}>■ Thu</span>{' '}
                <span style={{ color: 'var(--brand-orange)', fontWeight: 700 }}>■ Chi</span>
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${stats.monthlyTrend.length}, 1fr)`,
                gap: 6,
                alignItems: 'end',
                height: 116,
                paddingTop: 8,
              }}
            >
              {stats.monthlyTrend.map((m) => {
                const incH = Math.max(3, Math.round((m.incomeVnd / maxTrendVal) * 76));
                const expH = Math.max(3, Math.round((m.expenseVnd / maxTrendVal) * 76));
                const isActive = m.monthKey === stats.monthKey;
                return (
                  <button
                    key={m.monthKey}
                    type="button"
                    onClick={() => setMonthKey(m.monthKey)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 2px',
                      borderRadius: 8,
                      background: isActive ? 'var(--brand-orange-soft)' : 'transparent',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-end',
                        gap: 3,
                        height: 80,
                      }}
                    >
                      <div
                        style={{
                          width: 10,
                          height: m.incomeVnd > 0 ? incH : 2,
                          borderRadius: '3px 3px 0 0',
                          background: 'var(--brand-teal)',
                        }}
                        title={`Thu: ${formatVnd(m.incomeVnd)}`}
                      />
                      <div
                        style={{
                          width: 10,
                          height: m.expenseVnd > 0 ? expH : 2,
                          borderRadius: '3px 3px 0 0',
                          background: 'var(--brand-orange)',
                        }}
                        title={`Chi: ${formatVnd(m.expenseVnd)}`}
                      />
                    </div>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: isActive ? 800 : 600,
                        color: isActive ? 'var(--brand-orange)' : 'var(--ink-secondary)',
                      }}
                    >
                      {m.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Top 5 Largest Expenses with Historical Balance */}
          {stats.topExpenses.length > 0 && (
            <section className="surface-card" style={{ marginBottom: 0 }}>
              <div className="section-heading" style={{ marginBottom: 6 }}>
                <span>Top khoản chi lớn nhất {monthTitle}</span>
              </div>
              <div className="tx-list">
                {stats.topExpenses.map((tx) => (
                  <div
                    key={tx.id}
                    className="tx-item"
                    role="button"
                    tabIndex={0}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setEditingTx(tx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setEditingTx(tx);
                    }}
                  >
                    <div className="tx-avatar">
                      {resolveCategoryEmoji(tx.category_icon, tx.category_slug)}
                    </div>
                    <div className="tx-main">
                      <div className="tx-title">{tx.note || tx.counterparty || 'Khoản chi'}</div>
                      <div className="tx-sub">
                        <span>{tx.account_name}</span>
                        <span>•</span>
                        <span>{tx.category_name ?? 'Khác'}</span>
                        {tx.is_reimbursable === 1 && (
                          <span className="tx-badge reimb">Chi hộ</span>
                        )}
                      </div>
                      {typeof tx.balance_after_vnd === 'number' && (
                        <div
                          style={{ fontSize: 11, color: 'var(--ink-tertiary)', marginTop: 2 }}
                          className="num"
                        >
                          Dư ví lúc đó: <strong>{formatVnd(tx.balance_after_vnd)}</strong>
                        </div>
                      )}
                    </div>
                    <div className="tx-amount-col">
                      <div className="tx-amount expense">-{formatVnd(tx.net_amount_vnd)}</div>
                      {tx.net_amount_vnd < tx.amount_vnd && (
                        <div className="tx-gross-strike">{formatVnd(tx.amount_vnd)}</div>
                      )}
                      <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                        {formatShortDateTime(tx.occurred_at)} · ✎
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : stats && activeView === 'CREDIT' ? (
        (() => {
          const cc = stats.creditCardStats;
          const filteredCardTxs =
            selectedCardId === 'ALL'
              ? cc.transactions
              : cc.transactions.filter((t) => t.account_id === selectedCardId);
          const maxCcTrend = Math.max(1, ...cc.monthlyTrend.map((m) => m.spentVnd));

          return (
            <>
              {/* 1. Credit Card Monthly KPI Strip */}
              <section className="surface-card" style={{ padding: '12px 10px', marginBottom: 0 }}>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 6,
                    textAlign: 'center',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Đã quẹt tháng</div>
                    <div
                      className="num"
                      style={{
                        fontSize: 13.5,
                        fontWeight: 800,
                        color: 'var(--brand-orange)',
                        marginTop: 2,
                      }}
                    >
                      {formatVnd(cc.totalSpentVnd)}
                    </div>
                  </div>
                  <div
                    style={{
                      borderLeft: '1px solid var(--hairline)',
                      borderRight: '1px solid var(--hairline)',
                    }}
                  >
                    <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Số GD thẻ</div>
                    <div
                      className="num"
                      style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--ink-primary)', marginTop: 2 }}
                    >
                      {cc.txCount} GD
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Dư nợ hiện tại</div>
                    <div
                      className="num"
                      style={{
                        fontSize: 13.5,
                        fontWeight: 800,
                        color: cc.totalCurrentDebtVnd > 0 ? 'var(--coral-700)' : 'var(--brand-teal)',
                        marginTop: 2,
                      }}
                    >
                      {formatVnd(cc.totalCurrentDebtVnd)}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    marginTop: 9,
                    paddingTop: 8,
                    borderTop: '1px solid var(--hairline)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11.5,
                    color: 'var(--ink-secondary)',
                  }}
                  className="num"
                >
                  <span>
                    Chiếm <strong style={{ color: 'var(--ink-primary)' }}>{cc.shareOfMonthlyExpensePercent}%</strong> tổng chi tháng
                  </span>
                  <span>
                    Đã trả sao kê: <strong style={{ color: 'var(--brand-teal)' }}>{formatVnd(cc.totalPaidVnd)}</strong>
                  </span>
                </div>
              </section>

              {/* 2. Per-Card Breakdown & Card Filter */}
              <section className="surface-card" style={{ marginBottom: 0 }}>
                <div className="section-heading" style={{ marginBottom: 8 }}>
                  <span>💳 Chi tiết từng Thẻ tín dụng ({cc.cards.length})</span>
                  {selectedCardId !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setSelectedCardId('ALL')}
                      style={{ fontSize: 11.5, color: 'var(--brand-orange)', fontWeight: 700 }}
                    >
                      Xem tất cả thẻ
                    </button>
                  )}
                </div>

                {cc.cards.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', padding: '6px 0' }}>
                    Chưa có thẻ tín dụng nào trong sổ này. Bạn có thể thêm thẻ ở tab <strong>Sổ Nợ</strong>!
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {cc.cards.map((card) => {
                      const picked = selectedCardId === card.accountId;
                      return (
                        <button
                          key={card.accountId}
                          type="button"
                          onClick={() =>
                            setSelectedCardId(picked ? 'ALL' : card.accountId)
                          }
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            padding: '10px 12px',
                            borderRadius: 10,
                            background: picked ? 'var(--brand-orange-soft)' : 'var(--bg-subtle)',
                            border: picked
                              ? '1.5px solid var(--brand-orange)'
                              : '1px solid var(--hairline)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 700, fontSize: 13 }}>
                              💳 {card.name} {card.accountHint ? `*${card.accountHint}` : ''}
                            </span>
                            <strong className="num" style={{ fontSize: 13, color: 'var(--brand-orange)' }}>
                              -{formatVnd(card.spentMonthVnd)}
                            </strong>
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              fontSize: 11.5,
                              color: 'var(--ink-secondary)',
                            }}
                            className="num"
                          >
                            <span>{card.txCount} GD • Hạn mức còn: <strong style={{ color: 'var(--brand-teal)' }}>{formatVnd(Math.max(0, card.creditLimitVnd - card.currentDebtVnd))}</strong></span>
                            <span>
                              Nợ: {formatVnd(card.currentDebtVnd)} ({card.utilizationPercent}%)
                            </span>
                          </div>
                          <div className="progress-track" style={{ height: 5 }}>
                            <div
                              className="progress-fill"
                              style={{
                                width: `${Math.min(100, card.utilizationPercent)}%`,
                                background:
                                  card.utilizationPercent >= 80
                                    ? 'var(--coral-700)'
                                    : 'var(--brand-orange)',
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 3. Credit Card Spending by Category */}
              {cc.byCategory.length > 0 && (
                <section className="surface-card" style={{ marginBottom: 0 }}>
                  <div className="section-heading" style={{ marginBottom: 6 }}>
                    <span>🍩 Quẹt thẻ chi vào mục nào?</span>
                  </div>
                  <DonutChart
                    items={cc.byCategory}
                    totalVnd={cc.totalSpentVnd}
                    label="Chi bằng thẻ"
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)', textAlign: 'right' }}>
                      Chạm vào danh mục để xem giao dịch quẹt thẻ ▾
                    </div>
                    {cc.byCategory.map((cat) => {
                      const isOpen = selectedCreditCatId === cat.categoryId;
                      const catCardTxs = isOpen
                        ? cc.transactions.filter(
                            (t) =>
                              t.type === 'EXPENSE' &&
                              (t.category_id ?? 'uncategorized_expense') === cat.categoryId
                          )
                        : [];

                      return (
                        <div
                          key={cat.categoryId}
                          style={{
                            borderRadius: 10,
                            border: isOpen
                              ? `1.5px solid ${cat.color || 'var(--brand-orange)'}`
                              : '1px solid transparent',
                            background: isOpen ? 'var(--bg-subtle)' : 'transparent',
                            padding: isOpen ? '8px 9px' : '2px 0',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedCreditCatId(isOpen ? null : cat.categoryId)
                            }
                            style={{ width: '100%', textAlign: 'left', display: 'block' }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                fontSize: 12.5,
                                marginBottom: 4,
                                gap: 6,
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                                <span>{resolveCategoryEmoji(cat.icon, cat.slug)}</span>
                                <span>{cat.name}</span>
                                <span style={{ fontSize: 11, color: 'var(--ink-tertiary)', fontWeight: 500 }}>
                                  ({cat.count} GD • {cat.percent}%)
                                </span>
                              </span>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <strong className="num">{formatVnd(cat.amountVnd)}</strong>
                                <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                                  {isOpen ? '▴' : '▾'}
                                </span>
                              </span>
                            </div>
                            <div className="progress-track" style={{ height: 5 }}>
                              <div
                                className="progress-fill"
                                style={{
                                  width: `${Math.min(100, cat.percent)}%`,
                                  background: cat.color || 'var(--brand-orange)',
                                }}
                              />
                            </div>
                          </button>

                          {isOpen && (
                            <div
                              style={{
                                marginTop: 8,
                                paddingTop: 8,
                                borderTop: '1px dashed var(--hairline)',
                              }}
                            >
                              <div className="tx-list">
                                {catCardTxs.map((tx) => (
                                  <div
                                    key={tx.id}
                                    className="tx-item"
                                    role="button"
                                    tabIndex={0}
                                    style={{ cursor: 'pointer', padding: '7px 4px' }}
                                    onClick={() => setEditingTx(tx)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') setEditingTx(tx);
                                    }}
                                  >
                                    <div className="tx-main">
                                      <div className="tx-title" style={{ fontSize: 12.5 }}>
                                        {tx.note || tx.counterparty || cat.name}
                                      </div>
                                      <div className="tx-sub" style={{ fontSize: 11 }}>
                                        <span>💳 {tx.account_name}</span>
                                        <span>•</span>
                                        <span>{formatShortDateTime(tx.occurred_at)}</span>
                                      </div>
                                    </div>
                                    <div className="tx-amount-col">
                                      <div className="tx-amount expense" style={{ fontSize: 12.5 }}>
                                        -{formatVnd(tx.net_amount_vnd)}
                                      </div>
                                      <div style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                                        Chạm sửa ✎
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 4. 6-Month Credit Card Spend Trend */}
              <section className="surface-card" style={{ marginBottom: 0 }}>
                <div className="section-heading" style={{ marginBottom: 10 }}>
                  <span>📈 Xu hướng chi thẻ 6 tháng</span>
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${cc.monthlyTrend.length}, 1fr)`,
                    gap: 6,
                    alignItems: 'end',
                    height: 112,
                    paddingTop: 6,
                  }}
                >
                  {cc.monthlyTrend.map((m) => {
                    const barH = Math.max(3, Math.round((m.spentVnd / maxCcTrend) * 74));
                    const isActive = m.monthKey === stats.monthKey;
                    return (
                      <button
                        key={m.monthKey}
                        type="button"
                        onClick={() => setMonthKey(m.monthKey)}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 5,
                          padding: '4px 2px',
                          borderRadius: 8,
                          background: isActive ? 'var(--brand-orange-soft)' : 'transparent',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-end', height: 78 }}>
                          <div
                            style={{
                              width: 16,
                              height: m.spentVnd > 0 ? barH : 2,
                              borderRadius: '4px 4px 0 0',
                              background: isActive ? 'var(--brand-orange)' : '#F59E0B',
                            }}
                            title={`Chi thẻ: ${formatVnd(m.spentVnd)}`}
                          />
                        </div>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: isActive ? 800 : 600,
                            color: isActive ? 'var(--brand-orange)' : 'var(--ink-secondary)',
                          }}
                        >
                          {m.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 5. All Credit Card Transactions in This Month (Tap to Edit!) */}
              <section className="surface-card" style={{ marginBottom: 0 }}>
                <div className="section-heading" style={{ marginBottom: 8 }}>
                  <span>
                    🧾 Giao dịch Thẻ tín dụng {monthTitle} ({filteredCardTxs.length} GD)
                  </span>
                </div>

                {filteredCardTxs.length === 0 ? (
                  <div
                    style={{
                      textAlign: 'center',
                      padding: '20px 10px',
                      fontSize: 12.5,
                      color: 'var(--ink-secondary)',
                    }}
                  >
                    Chưa có giao dịch quẹt thẻ nào trong {monthTitle}.
                  </div>
                ) : (
                  <div className="tx-list">
                    {filteredCardTxs.map((tx) => {
                      const emoji =
                        tx.type === 'TRANSFER'
                          ? '🏦'
                          : resolveCategoryEmoji(tx.category_icon, tx.category_slug);
                      return (
                        <div
                          key={tx.id}
                          className="tx-item"
                          role="button"
                          tabIndex={0}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setEditingTx(tx)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') setEditingTx(tx);
                          }}
                        >
                          <div className="tx-avatar">{emoji}</div>
                          <div className="tx-main">
                            <div className="tx-title">
                              {tx.note || tx.counterparty || 'Giao dịch thẻ'}
                            </div>
                            <div className="tx-sub">
                              <span>💳 {tx.account_name}</span>
                              <span>•</span>
                              <span>
                                {tx.type === 'TRANSFER'
                                  ? 'Cộng hạn mức thẻ (0đ chi/thu)'
                                  : tx.category_name ?? 'Khác'}
                              </span>
                            </div>
                          </div>
                          <div className="tx-amount-col">
                            <div
                              className={`tx-amount ${tx.type.toLowerCase()}`}
                              style={
                                tx.type === 'TRANSFER'
                                  ? { color: 'var(--brand-teal)' }
                                  : undefined
                              }
                            >
                              {tx.type === 'EXPENSE'
                                ? `-${formatVnd(tx.net_amount_vnd)}`
                                : tx.type === 'INCOME'
                                  ? `+${formatVnd(tx.net_amount_vnd)}`
                                  : `+${formatVnd(tx.amount_vnd)}`}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                              {formatShortDateTime(tx.occurred_at)} · ✎
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          );
        })()
      ) : null}

      {/* Edit / Delete Transaction Sheet directly from StatsPage */}
      {editingTx && (
        <TransactionEditSheet
          transaction={editingTx}
          accounts={accounts}
          categories={categories}
          reimbursementLinks={reimbursementLinks}
          candidateRefunds={(stats?.transactions ?? []).filter(
            (t) => t.type === 'INCOME' && t.net_amount_vnd > 0
          )}
          onClose={() => setEditingTx(null)}
          onSaved={async () => {
            await Promise.all([loadStats(), onRefreshFinance()]);
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
