import React, { useEffect, useState } from 'react';
import { Mic, MicOff, Plus } from 'lucide-react';
import { CategoryManagerSheet } from '../components/CategoryManagerSheet.tsx';
import { MoneyInput } from '../components/MoneyInput.tsx';
import { TransactionEditSheet } from '../components/TransactionEditSheet.tsx';
import {
  apiFetch,
  enqueueOfflineQuickAdd,
  formatShortDateTime,
  formatVnd,
  getStoredToken,
} from '../lib/api.ts';
import { resolveCategoryEmoji } from '../lib/categoryIcons.ts';
import type {
  Account,
  Category,
  ReimbursementLinkItem,
  SafeToSpendSummary,
  TransactionItem,
  Workspace,
} from '../types.ts';

interface HomeSafeToSpendProps {
  summary: SafeToSpendSummary;
  workspaces: Workspace[];
  accounts: Account[];
  categories: Category[];
  recentTransactions: TransactionItem[];
  reimbursementLinks?: ReimbursementLinkItem[];
  initialSharedText?: string;
  onSelectWorkspace: (wsId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenSwipeReview: () => void;
  onOpenDebts: () => void;
  onOpenLedger: () => void;
  onOpenBudget: () => void;
  onOpenStats: () => void;
  onNotify: (msg: string) => void;
}

function getNowLocalDatetimeInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export const HomeSafeToSpend: React.FC<HomeSafeToSpendProps> = ({
  summary,
  workspaces,
  accounts,
  categories,
  recentTransactions,
  reimbursementLinks = [],
  initialSharedText,
  onSelectWorkspace,
  onRefresh,
  onOpenSwipeReview,
  onOpenDebts,
  onOpenLedger,
  onOpenBudget,
  onOpenStats,
  onNotify,
}) => {
  const [quickText, setQuickText] = useState(initialSharedText ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [txFilter, setTxFilter] = useState<'ALL' | 'EXPENSE' | 'INCOME' | 'REIMB' | 'TRANSFER'>('ALL');

  // Clean Shopee Bottom Sheets (Zero clutter on Home screen!)
  const [activeSheet, setActiveSheet] = useState<
    null | 'EASY_ADD' | 'WALLETS' | 'CASH_RECONCILE' | 'WORKSPACES'
  >(null);

  // Transaction Edit & Inline Category Create/Edit state
  const [editingTx, setEditingTx] = useState<TransactionItem | null>(null);
  const [catSheetInEasyAdd, setCatSheetInEasyAdd] = useState<{
    open: boolean;
    category: Category | null;
  }>({ open: false, category: null });

  // Easy Add Sheet state (supports EXPENSE, INCOME, and TRANSFER!)
  const [manualDir, setManualDir] = useState<'EXPENSE' | 'INCOME' | 'TRANSFER'>('EXPENSE');
  const [manualAmount, setManualAmount] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [manualCatId, setManualCatId] = useState('');
  const [manualAccId, setManualAccId] = useState('');
  const [manualToAccId, setManualToAccId] = useState('');
  const [manualDateTime, setManualDateTime] = useState<string>(getNowLocalDatetimeInput);
  const [manualReimb, setManualReimb] = useState(false);

  // Cash Reconcile & Wallet Editor state
  const wsAccounts = accounts.filter((a) => a.workspace_id === summary.workspaceId);
  const cashAccount = wsAccounts.find((a) => a.kind === 'CASH');
  const [actualCashStr, setActualCashStr] = useState('');

  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [editAccName, setEditAccName] = useState('');
  const [editAccBalance, setEditAccBalance] = useState('');
  const [editAccHint, setEditAccHint] = useState('');
  const [editAccLimit, setEditAccLimit] = useState('');

  const [addingAccount, setAddingAccount] = useState(false);
  const [newAccKind, setNewAccKind] = useState<'BANK' | 'EWALLET' | 'CASH' | 'CREDIT'>('BANK');
  const [newAccName, setNewAccName] = useState('');
  const [newAccBalance, setNewAccBalance] = useState('');
  const [newAccHint, setNewAccHint] = useState('');

  useEffect(() => {
    if (initialSharedText) setQuickText(initialSharedText);
  }, [initialSharedText]);

  useEffect(() => {
    if (cashAccount) setActualCashStr(String(cashAccount.balance_vnd));
  }, [cashAccount?.id, cashAccount?.balance_vnd]);

  const isPersonal = summary.workspaceType === 'PERSONAL';

  const openEasyAddWithMode = (
    mode: 'EXPENSE' | 'INCOME' | 'TRANSFER',
    precheckReimb = false
  ) => {
    setManualDir(mode);
    setManualReimb(precheckReimb);
    setManualDateTime(getNowLocalDatetimeInput());
    const firstAcc = cashAccount?.id ?? wsAccounts[0]?.id ?? '';
    setManualAccId(firstAcc);
    const secondAcc =
      wsAccounts.find((a) => a.id !== firstAcc)?.id ??
      accounts.find((a) => a.id !== firstAcc)?.id ??
      '';
    setManualToAccId(secondAcc);
    if (mode !== 'TRANSFER') {
      const matching = categories.filter(
        (c) => c.workspace_id === summary.workspaceId && c.kind === mode
      );
      setManualCatId(matching[0]?.id ?? '');
    }
    setActiveSheet('EASY_ADD');
  };

  const handleQuickSubmit = async (e?: React.FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const textToSend = (overrideText ?? quickText).trim();
    if (!textToSend) return;

    if (!navigator.onLine) {
      enqueueOfflineQuickAdd({
        text: textToSend,
        workspaceId: summary.workspaceId,
        occurredAt: new Date().toISOString(),
      });
      setQuickText('');
      onNotify(`Đang ngoại tuyến: đã lưu tạm "${textToSend}".`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        pairedAsTransfer: boolean;
        transaction: TransactionItem;
      }>('/api/finance/quick-add', {
        method: 'POST',
        body: JSON.stringify({
          text: textToSend,
          workspaceId: summary.workspaceId,
        }),
      });
      setQuickText('');
      await onRefresh();

      if (res.pairedAsTransfer) {
        onNotify(`Đã khớp Chuyển ví ${formatVnd(res.transaction.amount_vnd)} (0đ chi)!`);
      } else {
        onNotify(
          `Đã ghi ${res.transaction.type === 'EXPENSE' ? '-' : '+'}${formatVnd(
            res.transaction.amount_vnd
          )} (${res.transaction.category_name ?? 'Mặc định'})`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể ghi giao dịch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEasyAddSave = async () => {
    const amt = Number.parseInt(manualAmount.replace(/[^\d]/g, ''), 10);
    if (!amt || amt <= 0) {
      onNotify('Vui lòng nhập số tiền!');
      return;
    }

    const occurredAtIso =
      manualDateTime && Number.isFinite(Date.parse(manualDateTime))
        ? new Date(manualDateTime).toISOString()
        : undefined;

    setSubmitting(true);
    try {
      if (manualDir === 'TRANSFER') {
        if (!manualAccId || !manualToAccId || manualAccId === manualToAccId) {
          onNotify('Vui lòng chọn 2 ví khác nhau để chuyển tiền.');
          setSubmitting(false);
          return;
        }
        const res = await apiFetch<{ toAccountName: string }>('/api/finance/transfers', {
          method: 'POST',
          body: JSON.stringify({
            fromAccountId: manualAccId,
            toAccountId: manualToAccId,
            amountVnd: amt,
            note: manualNote.trim() || undefined,
            occurredAt: occurredAtIso,
          }),
        });
        setActiveSheet(null);
        setManualAmount('');
        setManualNote('');
        await onRefresh();
        onNotify(`Đã chuyển ${formatVnd(amt)} sang ${res.toAccountName} (0đ chi tiêu)!`);
        return;
      }

      const wsCats = categories.filter(
        (c) => c.workspace_id === summary.workspaceId && c.kind === manualDir
      );
      const chosenCat = wsCats.find((c) => c.id === manualCatId) ?? wsCats[0];
      const chosenAcc =
        wsAccounts.find((a) => a.id === manualAccId) ??
        wsAccounts.find((a) => a.kind === 'CASH') ??
        wsAccounts[0];

      await apiFetch('/api/finance/transactions', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: summary.workspaceId,
          accountId: chosenAcc?.id,
          categoryId: chosenCat?.id ?? null,
          type: manualDir,
          amountVnd: amt,
          note: manualNote.trim() || chosenCat?.name || 'Giao dịch',
          occurredAt: occurredAtIso,
          isReimbursable: manualDir === 'EXPENSE' && manualReimb,
        }),
      });
      setActiveSheet(null);
      setManualAmount('');
      setManualNote('');
      setManualReimb(false);
      await onRefresh();
      onNotify(
        manualDir === 'EXPENSE' && manualReimb
          ? `Đã ghi khoản Chi hộ -${formatVnd(amt)}!`
          : `Đã lưu ${manualDir === 'EXPENSE' ? '-' : '+'}${formatVnd(amt)}!`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu giao dịch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoiceToggle = () => {
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    if (!SpeechRec) {
      onNotify('Trình duyệt chưa bật micro. Bạn có thể gõ nhanh ở ô trắng hoặc bấm ➕ Ghi thu chi!');
      return;
    }
    if (recording) {
      setRecording(false);
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const recognition = new (SpeechRec as any)();
      recognition.lang = 'vi-VN';
      recognition.onstart = () => setRecording(true);
      recognition.onend = () => setRecording(false);
      recognition.onerror = () => setRecording(false);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onresult = (event: any) => {
        const transcript = String(event.results?.[0]?.[0]?.transcript ?? '').trim();
        if (transcript) {
          setQuickText(transcript);
          void handleQuickSubmit(undefined, transcript);
        }
      };
      recognition.start();
    } catch {
      setRecording(false);
    }
  };

  const handleReconcileCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashAccount) return;
    const val = Number.parseInt(actualCashStr.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(val) || val < 0) return;
    try {
      const res = await apiFetch<{ diffVnd: number }>('/api/finance/reconcile-cash', {
        method: 'POST',
        body: JSON.stringify({ accountId: cashAccount.id, actualCashVnd: val }),
      });
      setActiveSheet(null);
      await onRefresh();
      onNotify(
        res.diffVnd < 0
          ? `Đã bù phần lệch ${formatVnd(Math.abs(res.diffVnd))} vào Chi vặt!`
          : 'Đã khớp số dư tiền mặt!'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khớp tiền mặt.');
    }
  };

  const handleExportCsv = async () => {
    try {
      const token = getStoredToken();
      const resp = await fetch(
        `/api/finance/export.csv?workspaceId=${encodeURIComponent(summary.workspaceId)}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        }
      );
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `so-thu-chi-${summary.monthKey}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Đã tải file Excel CSV!');
    } catch {
      onNotify('Không thể tải file CSV.');
    }
  };

  const filteredTransactions = recentTransactions.filter((t) => {
    if (txFilter === 'EXPENSE') return t.type === 'EXPENSE';
    if (txFilter === 'INCOME') return t.type === 'INCOME';
    if (txFilter === 'TRANSFER') return t.type === 'TRANSFER';
    if (txFilter === 'REIMB') return t.is_reimbursable === 1;
    return true;
  });

  const topAlert = summary.burnRateAlerts[0];
  const wsCatsForManual = categories.filter(
    (c) => c.workspace_id === summary.workspaceId && manualDir !== 'TRANSFER' && c.kind === manualDir
  );
  const candidateRefunds = recentTransactions.filter(
    (t) => t.type === 'INCOME' && t.net_amount_vnd > 0
  );
  const openReimbTotalVnd = recentTransactions
    .filter((t) => t.type === 'EXPENSE' && t.is_reimbursable === 1)
    .reduce((acc, t) => acc + t.net_amount_vnd, 0);

  return (
    <div>
      {/* 1. Shopee Signature Orange Top Banner + White Quick-Input Bar */}
      <header className="shopee-banner">
        <div className="shopee-top-row">
          <h1 className="shopee-brand" style={{ margin: 0 }}>
            <span>📒</span>
            <span>Sổ Thu Chi</span>
          </h1>
          <button
            id="ws-picker-btn"
            type="button"
            className="shopee-ws-chip"
            onClick={() => setActiveSheet('WORKSPACES')}
          >
            <span>Sổ: {summary.workspaceName}</span>
            <span>▾</span>
          </button>
        </div>

        <form className="shopee-search-bar" onSubmit={handleQuickSubmit}>
          <input
            id="quick-add-input"
            className="shopee-search-input"
            type="text"
            placeholder='Gõ nhanh: "phở 45k", "đổ xăng 60k momo"...'
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
          />
          <button
            id="quick-add-voice-btn"
            type="button"
            className={`shopee-mic-btn ${recording ? 'recording' : ''}`}
            onClick={handleVoiceToggle}
            aria-label="Nhập giọng nói"
          >
            {recording ? <MicOff size={16} /> : <Mic size={16} />}
          </button>
          <button
            id="quick-add-submit-btn"
            type="submit"
            className="shopee-record-btn"
            disabled={submitting || !quickText.trim()}
          >
            Ghi
          </button>
        </form>
      </header>

      {/* 2. Floating ShopeePay-Style Wallet & Monthly Thu/Chi Card */}
      <section className="shopee-wallet-float" aria-label="Tổng số dư ví và thu chi tháng">
        <button
          id="open-wallets-sheet-btn"
          type="button"
          className="wallet-left"
          onClick={() => setActiveSheet('WALLETS')}
        >
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
            Tổng số dư các ví ›
          </div>
          <div
            id="total-balance-value"
            className="safe-big-num"
            style={{ color: summary.totalAccountBalanceVnd < 0 ? 'var(--coral-700)' : 'var(--ink-primary)' }}
          >
            {formatVnd(summary.totalAccountBalanceVnd)}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }} className="num">
            {isPersonal && summary.totalDebtPayableVnd > 0
              ? `Nợ phải trả: ${formatVnd(summary.totalDebtPayableVnd)}`
              : `Hôm nay đã chi: ${formatVnd(summary.spentTodayVnd)}`}
          </div>
        </button>

        <button
          id="open-stats-from-card-btn"
          type="button"
          className="wallet-right"
          onClick={onOpenStats}
        >
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>Thu tháng này</div>
            <div
              className="num"
              style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--brand-teal)' }}
            >
              +{formatVnd(summary.extraIncomeMonthVnd)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>Chi tháng này ›</div>
            <div
              className="num"
              style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--brand-orange)' }}
            >
              -{formatVnd(summary.spentMonthNetVnd)}
            </div>
          </div>
        </button>
      </section>

      {/* 3. Shopee 8-Icon Quick Action Grid */}
      <section className="shopee-section-flat">
        <div className="shopee-icon-grid">
          <button
            id="tile-easy-add"
            type="button"
            className="shortcut-tile"
            onClick={() => openEasyAddWithMode('EXPENSE')}
          >
            <span className="shortcut-box" style={{ background: '#FFF1EE' }}>
              ➕
            </span>
            <span className="shortcut-label">Ghi thu chi</span>
          </button>

          <button
            id="tile-stats"
            type="button"
            className="shortcut-tile"
            onClick={onOpenStats}
          >
            <span className="shortcut-box" style={{ background: '#E0F2FE' }}>
              📊
            </span>
            <span className="shortcut-label">Thống kê</span>
          </button>

          <button
            id="tile-debts"
            type="button"
            className="shortcut-tile"
            onClick={onOpenDebts}
          >
            <span className="shortcut-box" style={{ background: '#FFE4E6' }}>
              💳
            </span>
            <span className="shortcut-label">Sổ Nợ &amp; Thẻ</span>
            {summary.creditCardDebtVnd > 0 && (
              <span className="tile-badge">!</span>
            )}
          </button>

          <button
            id="tile-review"
            type="button"
            className="shortcut-tile"
            onClick={onOpenSwipeReview}
          >
            <span className="shortcut-box" style={{ background: '#FEF3C7' }}>
              ⚡
            </span>
            <span className="shortcut-label">Duyệt nhanh</span>
            {summary.pendingReviewCount > 0 && (
              <span className="tile-badge">{summary.pendingReviewCount}</span>
            )}
          </button>

          <button
            id="tile-reimb"
            type="button"
            className="shortcut-tile"
            onClick={onOpenLedger}
          >
            <span className="shortcut-box" style={{ background: '#E6F7F4' }}>
              🤝
            </span>
            <span className="shortcut-label">Chi hộ nhóm</span>
            {summary.openReceivableVnd > 0 && (
              <span className="tile-badge" style={{ background: 'var(--brand-teal)' }}>
                !
              </span>
            )}
          </button>

          <button
            id="tile-cash"
            type="button"
            className="shortcut-tile"
            onClick={() => setActiveSheet('CASH_RECONCILE')}
          >
            <span className="shortcut-box" style={{ background: '#EFF6FF' }}>
              💵
            </span>
            <span className="shortcut-label">Khớp tiền mặt</span>
          </button>

          <button
            id="tile-wallets"
            type="button"
            className="shortcut-tile"
            onClick={() => setActiveSheet('WALLETS')}
          >
            <span className="shortcut-box" style={{ background: '#F3E8FF' }}>
              🏦
            </span>
            <span className="shortcut-label">Ví &amp; Thẻ</span>
          </button>

          <button
            id="tile-csv"
            type="button"
            className="shortcut-tile"
            onClick={handleExportCsv}
          >
            <span className="shortcut-box" style={{ background: '#ECFCCB' }}>
              📥
            </span>
            <span className="shortcut-label">Xuất Excel</span>
          </button>
        </div>
      </section>

      {/* 4. Single-Line Compact Burn Rate Flash Notice */}
      {topAlert && (
        <div className="flash-notice-bar">
          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <span className="flash-tag">LƯU Ý</span>
            <strong>{topAlert.categoryName}</strong> đã dùng {topAlert.spentPercent}% hạn mức tháng
          </div>
          <button
            type="button"
            onClick={onOpenBudget}
            style={{ color: 'var(--brand-orange)', fontWeight: 700, fontSize: 12, flexShrink: 0 }}
          >
            Xem ›
          </button>
        </div>
      )}

      {/* 5. Clean Shopee Underline Transaction Feed (Tappable rows + Active Chi hộ & Chuyển ví toolbars!) */}
      <section style={{ background: 'var(--bg-surface)' }}>
        <div className="underline-tabs">
          {(
            [
              ['ALL', 'Tất cả'],
              ['EXPENSE', 'Khoản chi'],
              ['INCOME', 'Khoản thu'],
              ['REIMB', 'Chi hộ'],
              ['TRANSFER', 'Chuyển ví'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`u-tab ${txFilter === key ? 'active' : ''}`}
              onClick={() => setTxFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Dedicated Action Bar for Chi hộ Tab */}
        {txFilter === 'REIMB' && (
          <div
            style={{
              margin: '10px 14px 4px',
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--brand-teal-soft)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--brand-teal)' }}>
                🤝 Đang ứng chi hộ:{' '}
                <span className="num">{formatVnd(openReimbTotalVnd)}</span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 1 }}>
                Chạm vào khoản chi để thu tiền bạn trả hoặc mở{' '}
                <button
                  type="button"
                  onClick={onOpenLedger}
                  style={{
                    color: 'var(--brand-teal)',
                    fontWeight: 700,
                    textDecoration: 'underline',
                    padding: 0,
                  }}
                >
                  Sổ chi hộ đầy đủ
                </button>
              </div>
            </div>
            <button
              id="home-add-reimb-btn"
              type="button"
              className="primary-btn"
              style={{ height: 32, padding: '0 11px', fontSize: 12, background: 'var(--brand-teal)', flexShrink: 0 }}
              onClick={() => openEasyAddWithMode('EXPENSE', true)}
            >
              + Ghi Chi hộ
            </button>
          </div>
        )}

        {/* Dedicated Action Bar for Chuyển ví Tab */}
        {txFilter === 'TRANSFER' && (
          <div
            style={{
              margin: '10px 14px 4px',
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--bg-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                ⇄ Chuyển tiền nội bộ giữa các ví
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 1 }}>
                Tự trừ ví nguồn &amp; cộng ví nhận • Tính 0đ chi tiêu
              </div>
            </div>
            <button
              id="home-add-transfer-btn"
              type="button"
              className="primary-btn"
              style={{ height: 32, padding: '0 11px', fontSize: 12, flexShrink: 0 }}
              onClick={() => openEasyAddWithMode('TRANSFER')}
            >
              + Chuyển ví
            </button>
          </div>
        )}

        <div style={{ padding: '0 14px' }}>
          {filteredTransactions.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '28px 12px',
                color: 'var(--ink-secondary)',
                fontSize: 13,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <div>
                {txFilter === 'REIMB'
                  ? 'Chưa có khoản Chi hộ nào. Bạn cũng có thể chạm vào bất kỳ khoản chi nào để bật đánh dấu Chi hộ!'
                  : txFilter === 'TRANSFER'
                    ? 'Chưa có giao dịch Chuyển ví nội bộ nào.'
                    : 'Chưa có giao dịch nào trong mục này.'}
              </div>
              {txFilter === 'REIMB' && (
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ height: 34, fontSize: 12.5 }}
                  onClick={() => openEasyAddWithMode('EXPENSE', true)}
                >
                  + Ghi khoản Chi hộ đầu tiên
                </button>
              )}
              {txFilter === 'TRANSFER' && (
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ height: 34, fontSize: 12.5 }}
                  onClick={() => openEasyAddWithMode('TRANSFER')}
                >
                  ⇄ Tạo lệnh Chuyển ví ngay
                </button>
              )}
            </div>
          ) : (
            <div className="tx-list">
              {filteredTransactions.map((tx) => {
                const emoji =
                  tx.type === 'TRANSFER'
                    ? '⇄'
                    : resolveCategoryEmoji(tx.category_icon, tx.category_slug);
                return (
                  <div
                    key={tx.id}
                    className="tx-item"
                    role="button"
                    tabIndex={0}
                    onClick={() => setEditingTx(tx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setEditingTx(tx);
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="tx-avatar">{emoji}</div>
                    <div className="tx-main">
                      <div className="tx-title">{tx.note || tx.counterparty || 'Giao dịch'}</div>
                      <div className="tx-sub">
                        <span>{tx.account_name}</span>
                        <span>•</span>
                        <span>
                          {tx.type === 'TRANSFER'
                            ? 'Chuyển ví (0đ chi)'
                            : tx.category_name ?? 'Khác'}
                        </span>
                        {tx.is_reimbursable === 1 && (
                          <span className="tx-badge reimb">
                            {tx.net_amount_vnd > 0 ? '💸 Thu bạn trả' : '✓ Đã thu đủ'}
                          </span>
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
                      <div className={`tx-amount ${tx.type.toLowerCase()}`}>
                        {tx.type === 'EXPENSE'
                          ? `-${formatVnd(tx.net_amount_vnd)}`
                          : tx.type === 'INCOME'
                            ? `+${formatVnd(tx.net_amount_vnd)}`
                            : tx.note && /^(?:Nhận từ|Cộng hạn mức|Đã thanh toán dư nợ)/i.test(tx.note)
                              ? `+${formatVnd(tx.amount_vnd)}`
                              : tx.note && /^(?:Chuyển sang|Trả\/Nạp thẻ|Trả sao kê)/i.test(tx.note)
                                ? `-${formatVnd(tx.amount_vnd)}`
                                : formatVnd(tx.amount_vnd)}
                      </div>
                      {tx.type === 'EXPENSE' && tx.net_amount_vnd < tx.amount_vnd ? (
                        <div className="tx-gross-strike">Gốc {formatVnd(tx.amount_vnd)}</div>
                      ) : (
                        <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                          {formatShortDateTime(tx.occurred_at)} · ✎
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Bottom Sheets */}
      {activeSheet && (
        <div className="modal-backdrop" onClick={() => setActiveSheet(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            {activeSheet === 'EASY_ADD' && (
              <div className="form-stack">
                <div className="section-heading" style={{ marginBottom: 2 }}>
                  <span>➕ Ghi Thu / Chi / Chuyển ví</span>
                  <button
                    type="button"
                    onClick={() => setActiveSheet(null)}
                    style={{ fontSize: 12, color: 'var(--ink-secondary)' }}
                  >
                    Đóng ✕
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  <button
                    type="button"
                    className={manualDir === 'EXPENSE' ? 'primary-btn' : 'secondary-btn'}
                    style={{ height: 36, fontSize: 12, padding: '0 6px' }}
                    onClick={() => {
                      setManualDir('EXPENSE');
                      const firstCat = categories.find(
                        (c) => c.workspace_id === summary.workspaceId && c.kind === 'EXPENSE'
                      );
                      setManualCatId(firstCat?.id ?? '');
                    }}
                  >
                    Khoản Chi (-)
                  </button>
                  <button
                    type="button"
                    className={manualDir === 'INCOME' ? 'primary-btn' : 'secondary-btn'}
                    style={{
                      height: 36,
                      fontSize: 12,
                      padding: '0 6px',
                      ...(manualDir === 'INCOME' ? { background: 'var(--brand-teal)' } : {}),
                    }}
                    onClick={() => {
                      setManualDir('INCOME');
                      const firstCat = categories.find(
                        (c) => c.workspace_id === summary.workspaceId && c.kind === 'INCOME'
                      );
                      setManualCatId(firstCat?.id ?? '');
                    }}
                  >
                    Khoản Thu (+)
                  </button>
                  <button
                    type="button"
                    className={manualDir === 'TRANSFER' ? 'primary-btn' : 'secondary-btn'}
                    style={{
                      height: 36,
                      fontSize: 12,
                      padding: '0 6px',
                      ...(manualDir === 'TRANSFER' ? { background: '#475569' } : {}),
                    }}
                    onClick={() => {
                      setManualDir('TRANSFER');
                      if (!manualToAccId || manualToAccId === manualAccId) {
                        const alt =
                          wsAccounts.find((a) => a.id !== manualAccId)?.id ??
                          accounts.find((a) => a.id !== manualAccId)?.id ??
                          '';
                        setManualToAccId(alt);
                      }
                    }}
                  >
                    Chuyển ví (⇄)
                  </button>
                </div>

                <MoneyInput
                  placeholder="Nhập số tiền (VD: 1,000,000)"
                  value={manualAmount}
                  onValueChange={setManualAmount}
                  style={{ fontSize: 17, fontWeight: 700 }}
                />

                <div style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
                  {[20000, 35000, 50000, 100000, 200000, 500000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className="quick-chip num"
                      onClick={() => setManualAmount(String(v))}
                    >
                      {v / 1000}k
                    </button>
                  ))}
                </div>

                {manualDir === 'TRANSFER' ? (
                  <div className="form-stack" style={{ gap: 8 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 3 }}>
                          Từ ví (Khoản trừ):
                        </div>
                        <select
                          className="select-input"
                          value={manualAccId}
                          onChange={(e) => setManualAccId(e.target.value)}
                        >
                          {(wsAccounts.length >= 2 ? wsAccounts : accounts).map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 3 }}>
                          Sang ví / Thẻ (Khoản cộng):
                        </div>
                        <select
                          className="select-input"
                          value={manualToAccId}
                          onChange={(e) => setManualToAccId(e.target.value)}
                        >
                          {(wsAccounts.length >= 2 ? wsAccounts : accounts)
                            .filter((a) => a.id !== manualAccId)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.kind === 'CREDIT' ? `💳 ${a.name}` : a.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                    {accounts.find((a) => a.id === manualToAccId)?.kind === 'CREDIT' && (
                      <div
                        style={{
                          fontSize: 11.5,
                          color: '#1E40AF',
                          background: '#EFF6FF',
                          border: '1px solid #BFDBFE',
                          borderRadius: 8,
                          padding: '7px 10px',
                          lineHeight: 1.4,
                        }}
                      >
                        💳 <strong>Nạp / Trả Thẻ tín dụng:</strong> Trừ số dư ở tài khoản nguồn và <strong>cộng lại hạn mức</strong> cho thẻ tín dụng (không tính trùng vào chi tiêu).
                      </div>
                    )}
                    <input
                      className="text-input"
                      type="text"
                      placeholder="Ghi chú chuyển ví (VD: Rút tiền mặt, Nạp MoMo...)"
                      value={manualNote}
                      onChange={(e) => setManualNote(e.target.value)}
                    />
                  </div>
                ) : (
                  <>
                    {(() => {
                      const activeManualCat =
                        wsCatsForManual.find((c) => c.id === manualCatId) ?? wsCatsForManual[0];
                      return (
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: -2,
                          }}
                        >
                          <span style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                            Chọn danh mục:
                          </span>
                          {activeManualCat && (
                            <button
                              type="button"
                              onClick={() =>
                                setCatSheetInEasyAdd({ open: true, category: activeManualCat })
                              }
                              style={{
                                fontSize: 12,
                                color: 'var(--brand-orange)',
                                fontWeight: 700,
                              }}
                            >
                              ✏️ Sửa &ldquo;{activeManualCat.name}&rdquo;
                            </button>
                          )}
                        </div>
                      );
                    })()}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(4, 1fr)',
                        gap: 8,
                        maxHeight: 190,
                        overflowY: 'auto',
                      }}
                    >
                      {wsCatsForManual.map((c) => {
                        const picked = c.id === manualCatId || (!manualCatId && c === wsCatsForManual[0]);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setManualCatId(c.id)}
                            style={{
                              padding: '8px 4px',
                              borderRadius: 10,
                              border: picked
                                ? '1.5px solid var(--brand-orange)'
                                : '1px solid var(--hairline)',
                              background: picked ? 'var(--brand-orange-soft)' : 'var(--bg-surface)',
                              textAlign: 'center',
                            }}
                          >
                            <div style={{ fontSize: 18 }}>
                              {resolveCategoryEmoji(c.icon, c.slug)}
                            </div>
                            <div
                              style={{
                                fontSize: 11,
                                fontWeight: picked ? 700 : 500,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                marginTop: 2,
                              }}
                            >
                              {c.name}
                            </div>
                          </button>
                        );
                      })}

                      {/* Inline + Danh mục tile right inside Easy Add! */}
                      <button
                        type="button"
                        onClick={() => setCatSheetInEasyAdd({ open: true, category: null })}
                        style={{
                          padding: '8px 4px',
                          borderRadius: 10,
                          border: '1px dashed var(--brand-orange)',
                          background: 'var(--bg-subtle)',
                          textAlign: 'center',
                          color: 'var(--brand-orange)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Plus size={18} />
                        <div style={{ fontSize: 11, fontWeight: 700, marginTop: 2 }}>
                          + Danh mục
                        </div>
                      </button>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <select
                        className="select-input"
                        value={manualAccId}
                        onChange={(e) => setManualAccId(e.target.value)}
                      >
                        {wsAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <input
                        className="text-input"
                        type="text"
                        placeholder="Ghi chú (tùy chọn)"
                        value={manualNote}
                        onChange={(e) => setManualNote(e.target.value)}
                      />
                    </div>

                    {manualDir === 'EXPENSE' && (
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          fontSize: 12.5,
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={manualReimb}
                          onChange={(e) => setManualReimb(e.target.checked)}
                        />
                        <span>🤝 Đánh dấu Chi hộ (ứng tiền trước chờ bạn bè trả)</span>
                      </label>
                    )}
                  </>
                )}

                {/* Date & Time Picker for Khoản Chi / Khoản Thu / Chuyển ví */}
                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 4,
                    }}
                  >
                    <label className="field-label" htmlFor="manual-datetime-input" style={{ marginBottom: 0 }}>
                      📅 Ngày &amp; giờ giao dịch
                    </label>
                    <button
                      type="button"
                      onClick={() => setManualDateTime(getNowLocalDatetimeInput())}
                      style={{ fontSize: 11.5, color: 'var(--brand-orange)', fontWeight: 700 }}
                    >
                      Đặt lại Hiện tại
                    </button>
                  </div>
                  <input
                    id="manual-datetime-input"
                    className="text-input num"
                    type="datetime-local"
                    value={manualDateTime}
                    onChange={(e) => setManualDateTime(e.target.value)}
                  />
                </div>

                <button
                  type="button"
                  className="primary-btn"
                  disabled={submitting}
                  onClick={handleEasyAddSave}
                >
                  {manualDir === 'TRANSFER' ? 'Xác nhận Chuyển ví' : 'Lưu vào Sổ Thu Chi'}
                </button>
              </div>
            )}

            {activeSheet === 'WALLETS' && (
              <div className="form-stack">
                <div className="section-heading">
                  <span>🏦 Ví &amp; Thẻ ({summary.workspaceName})</span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {!editingAccount && !addingAccount && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddingAccount(true);
                          setNewAccName('');
                          setNewAccBalance('');
                          setNewAccHint('');
                        }}
                        style={{ color: 'var(--brand-orange)', fontWeight: 700, fontSize: 12.5 }}
                      >
                        + Thêm ví
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAccount(null);
                        setAddingAccount(false);
                        setActiveSheet(null);
                      }}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {editingAccount ? (
                  <form
                    className="form-stack"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const rawNum = Number.parseInt(editAccBalance.replace(/[^\d-]/g, ''), 10);
                      if (!Number.isFinite(rawNum)) {
                        onNotify('Số tiền không hợp lệ.');
                        return;
                      }
                      const finalBalance =
                        editingAccount.kind === 'CREDIT' ? -Math.abs(rawNum) : rawNum;
                      const limitNum = Number.parseInt(editAccLimit.replace(/[^\d]/g, ''), 10);
                      try {
                        await apiFetch(`/api/finance/accounts/${editingAccount.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            name: editAccName.trim() || editingAccount.name,
                            balanceVnd: finalBalance,
                            accountNumberHint: editAccHint.trim() || null,
                            ...(editingAccount.kind === 'CREDIT' && Number.isFinite(limitNum)
                              ? { creditLimitVnd: limitNum }
                              : {}),
                          }),
                        });
                        setEditingAccount(null);
                        await onRefresh();
                        onNotify(`Đã cập nhật số dư "${editAccName.trim() || editingAccount.name}"!`);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật ví.');
                      }
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Sửa ví: {editingAccount.name}
                    </div>
                    <div>
                      <label className="field-label">Tên ví / Ngân hàng</label>
                      <input
                        className="text-input"
                        type="text"
                        value={editAccName}
                        onChange={(e) => setEditAccName(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">
                        {editingAccount.kind === 'CREDIT'
                          ? 'Dư nợ hiện tại trên thẻ (VND, nhập 0 nếu chưa nợ)'
                          : 'Số dư thực tế hiện có (VND)'}
                      </label>
                      <MoneyInput
                        id="edit-wallet-balance-input"
                        placeholder="VD: 12,500,000"
                        value={editAccBalance}
                        onValueChange={setEditAccBalance}
                        style={{ fontSize: 17, fontWeight: 700 }}
                        required
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: editingAccount.kind === 'CREDIT' ? '1fr 1fr' : '1fr', gap: 8 }}>
                      <div>
                        <label className="field-label">4 số cuối STK / Thẻ (tùy chọn)</label>
                        <input
                          className="text-input num"
                          type="text"
                          maxLength={8}
                          placeholder="VD: 4567"
                          value={editAccHint}
                          onChange={(e) => setEditAccHint(e.target.value)}
                        />
                      </div>
                      {editingAccount.kind === 'CREDIT' && (
                        <div>
                          <label className="field-label">Hạn mức thẻ (VND)</label>
                          <MoneyInput
                            placeholder="VD: 30,000,000"
                            value={editAccLimit}
                            onValueChange={setEditAccLimit}
                          />
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => setEditingAccount(null)}
                      >
                        Quay lại
                      </button>
                      <button id="save-wallet-balance-btn" type="submit" className="primary-btn">
                        Lưu số dư
                      </button>
                    </div>
                    {wsAccounts.length > 1 && (
                      <button
                        id="delete-wallet-btn"
                        type="button"
                        className="secondary-btn"
                        style={{
                          width: '100%',
                          background: 'var(--coral-100)',
                          color: 'var(--coral-700)',
                        }}
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/finance/accounts/${editingAccount.id}`, {
                              method: 'DELETE',
                            });
                            const deletedName = editingAccount.name;
                            setEditingAccount(null);
                            await onRefresh();
                            onNotify(`Đã xóa ví "${deletedName}"!`);
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : 'Không thể xóa ví.');
                          }
                        }}
                      >
                        🗑️ Xóa ví "{editingAccount.name}"
                      </button>
                    )}
                  </form>
                ) : addingAccount ? (
                  <form
                    className="form-stack"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const rawNum = Number.parseInt(newAccBalance.replace(/[^\d]/g, ''), 10) || 0;
                      const finalBalance = newAccKind === 'CREDIT' ? -Math.abs(rawNum) : rawNum;
                      try {
                        await apiFetch('/api/finance/accounts', {
                          method: 'POST',
                          body: JSON.stringify({
                            workspaceId: summary.workspaceId,
                            name: newAccName.trim(),
                            kind: newAccKind,
                            accountNumberHint: newAccHint.trim() || undefined,
                            balanceVnd: finalBalance,
                          }),
                        });
                        setAddingAccount(false);
                        await onRefresh();
                        onNotify(`Đã thêm ví "${newAccName.trim()}"!`);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Lỗi tạo ví.');
                      }
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 700 }}>+ Thêm Ví / Ngân hàng / Thẻ mới</div>
                    <select
                      className="select-input"
                      value={newAccKind}
                      onChange={(e) => setNewAccKind(e.target.value as typeof newAccKind)}
                    >
                      <option value="BANK">Tài khoản Ngân hàng</option>
                      <option value="EWALLET">Ví điện tử (MoMo, ZaloPay...)</option>
                      <option value="CASH">Ví Tiền mặt</option>
                      <option value="CREDIT">Thẻ tín dụng</option>
                    </select>
                    <input
                      className="text-input"
                      type="text"
                      placeholder="Tên (VD: BIDV, ZaloPay, Thẻ VIB...)"
                      value={newAccName}
                      onChange={(e) => setNewAccName(e.target.value)}
                      required
                    />
                    <MoneyInput
                      placeholder={
                        newAccKind === 'CREDIT'
                          ? 'Dư nợ hiện tại trên thẻ (VD: 1,500,000)'
                          : 'Số dư ban đầu (VD: 10,000,000)'
                      }
                      value={newAccBalance}
                      onValueChange={setNewAccBalance}
                      style={{ fontSize: 16, fontWeight: 700 }}
                    />
                    <input
                      className="text-input num"
                      type="text"
                      maxLength={8}
                      placeholder="4 số cuối STK / Thẻ để nhận SMS tự động (tùy chọn)"
                      value={newAccHint}
                      onChange={(e) => setNewAccHint(e.target.value)}
                    />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => setAddingAccount(false)}
                      >
                        Hủy
                      </button>
                      <button type="submit" className="primary-btn">
                        Tạo ví
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="tx-list">
                    {wsAccounts.map((a) => (
                      <div key={a.id} className="tx-item">
                        <div className="tx-main">
                          <div className="tx-title">
                            {a.name} {a.account_number_hint ? `(*${a.account_number_hint})` : ''}
                          </div>
                          <div className="tx-sub">
                            {a.kind === 'CREDIT'
                              ? `Thẻ tín dụng • Hạn mức ${formatVnd(a.credit_limit_vnd ?? 30000000)}`
                              : a.kind === 'EWALLET'
                                ? 'Ví điện tử'
                                : a.kind === 'CASH'
                                  ? 'Tiền mặt'
                                  : 'Ngân hàng'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <strong
                            className="num"
                            style={{
                              fontSize: 13.5,
                              color:
                                a.kind === 'CREDIT' && a.balance_vnd < 0
                                  ? 'var(--brand-orange)'
                                  : undefined,
                            }}
                          >
                            {a.kind === 'CREDIT'
                              ? a.balance_vnd < 0
                                ? `Nợ ${formatVnd(-a.balance_vnd)}`
                                : '0đ nợ'
                              : formatVnd(a.balance_vnd)}
                          </strong>
                          <button
                            type="button"
                            className="tx-badge reimb"
                            onClick={() => {
                              setEditingAccount(a);
                              setEditAccName(a.name);
                              setEditAccBalance(
                                String(a.kind === 'CREDIT' ? Math.max(0, -a.balance_vnd) : a.balance_vnd)
                              );
                              setEditAccHint(a.account_number_hint ?? '');
                              setEditAccLimit(String(a.credit_limit_vnd ?? 30000000));
                            }}
                          >
                            Sửa
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSheet === 'CASH_RECONCILE' && (
              <form className="form-stack" onSubmit={handleReconcileCash}>
                <div className="section-heading">
                  <span>💵 Khớp tiền mặt trong bóp</span>
                  <button type="button" onClick={() => setActiveSheet(null)}>
                    ✕
                  </button>
                </div>
                {cashAccount ? (
                  <>
                    <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                      Sổ đang ghi còn <strong>{formatVnd(cashAccount.balance_vnd)}</strong>. Nhập số
                      tiền thực tế bạn đếm trong bóp (phần hụt tự đưa vào <em>Chi vặt</em>):
                    </p>
                    <MoneyInput
                      placeholder="VD: 500,000"
                      value={actualCashStr}
                      onValueChange={setActualCashStr}
                      style={{ fontSize: 17, fontWeight: 700 }}
                    />
                    <button type="submit" className="primary-btn">
                      Cập nhật số dư thực tế
                    </button>
                  </>
                ) : (
                  <p style={{ margin: 0, fontSize: 13 }}>Sổ này chưa có ví Tiền mặt.</p>
                )}
              </form>
            )}

            {activeSheet === 'WORKSPACES' && (
              <div className="form-stack">
                <div className="section-heading">
                  <span>🗂️ Chọn Sổ (Tách riêng dòng tiền)</span>
                  <button type="button" onClick={() => setActiveSheet(null)}>
                    ✕
                  </button>
                </div>
                {workspaces.map((w) => {
                  const active = w.id === summary.workspaceId;
                  return (
                    <button
                      key={w.id}
                      id={`ws-tab-${w.type.toLowerCase()}`}
                      type="button"
                      onClick={async () => {
                        setActiveSheet(null);
                        await onSelectWorkspace(w.id);
                      }}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: active
                          ? '1.5px solid var(--brand-orange)'
                          : '1px solid var(--hairline)',
                        background: active ? 'var(--brand-orange-soft)' : 'var(--bg-surface)',
                        textAlign: 'left',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13.5 }}>Sổ {w.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                          {w.type === 'PERSONAL'
                            ? 'Sổ chi tiêu cá nhân hằng ngày'
                            : 'Tách riêng — Không lẫn vào chi tiêu cá nhân'}
                        </div>
                      </div>
                      {active && <span style={{ color: 'var(--brand-orange)', fontWeight: 700 }}>✓</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tap-to-Edit Transaction Sheet on Home */}
      {editingTx && (
        <TransactionEditSheet
          transaction={editingTx}
          accounts={accounts}
          categories={categories}
          reimbursementLinks={reimbursementLinks}
          candidateRefunds={candidateRefunds}
          onClose={() => setEditingTx(null)}
          onSaved={onRefresh}
          onNotify={onNotify}
        />
      )}

      {/* Inline Category Creator / Editor from Easy Add */}
      {catSheetInEasyAdd.open && (
        <CategoryManagerSheet
          workspaceId={summary.workspaceId}
          initialCategory={catSheetInEasyAdd.category}
          defaultKind={manualDir === 'INCOME' ? 'INCOME' : 'EXPENSE'}
          canDelete={Boolean(catSheetInEasyAdd.category) && wsCatsForManual.length > 1}
          onClose={() => setCatSheetInEasyAdd({ open: false, category: null })}
          onSaved={async (saved) => {
            await onRefresh();
            if (saved) {
              setManualCatId(saved.id);
            }
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
