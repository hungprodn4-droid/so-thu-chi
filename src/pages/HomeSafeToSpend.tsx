import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Mic,
  MicOff,
  Moon,
  Plus,
  Sun,
  Wallet,
} from 'lucide-react';
import { CategoryManagerSheet } from '../components/CategoryManagerSheet.tsx';
import { MoneyInput } from '../components/MoneyInput.tsx';
import { TransactionEditSheet } from '../components/TransactionEditSheet.tsx';
import {
  apiFetch,
  enqueueOfflineQuickAdd,
  formatVnd,
  getStoredToken,
} from '../lib/api.ts';
import { resolveCategoryEmoji } from '../lib/categoryIcons.ts';
import type { ThemeMode } from '../lib/theme.ts';
import {
  getWalletVisual,
  isCreditCardOutflowTransfer,
  isCreditLimitRestoreTx,
  WALLET_COLOR_PRESETS,
} from '../lib/walletStyles.ts';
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
  theme: ThemeMode;
  openEasyAddTrigger?: number;
  onToggleTheme: () => void;
  onSelectWorkspace: (wsId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenSwipeReview: () => void;
  onOpenDebts: () => void;
  onOpenLedger: () => void;
  onOpenBudget: () => void;
  onOpenStats: () => void;
  onNotify: (msg: string) => void;
}

let lastConsumedQuickAddTrigger = 0;

function getNowLocalDatetimeInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDayGroupLabel(dateKey: string): string {
  if (dateKey === 'unknown') return 'Khác';
  const [y, m, day] = dateKey.split('-').map(Number);
  const target = new Date(y, m - 1, day);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000);
  const ddmm = `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
  if (diffDays === 0) return `Hôm nay • ${ddmm}`;
  if (diffDays === 1) return `Hôm qua • ${ddmm}`;
  const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'short' }).format(target);
  return y === now.getFullYear() ? `${weekday} • ${ddmm}` : `${weekday} • ${ddmm}/${y}`;
}

function formatTimeHHMM(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export const HomeSafeToSpend: React.FC<HomeSafeToSpendProps> = ({
  summary,
  workspaces,
  accounts,
  categories,
  recentTransactions,
  reimbursementLinks = [],
  initialSharedText,
  theme,
  openEasyAddTrigger = 0,
  onToggleTheme,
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
  const [walletFilterId, setWalletFilterId] = useState<string>('ALL');

  // Clean Bottom Sheets (Zero clutter on Home screen)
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
  const [editAccColor, setEditAccColor] = useState<string>('');

  const [addingAccount, setAddingAccount] = useState(false);
  const [newAccKind, setNewAccKind] = useState<'BANK' | 'EWALLET' | 'CASH' | 'CREDIT'>('BANK');
  const [newAccName, setNewAccName] = useState('');
  const [newAccBalance, setNewAccBalance] = useState('');
  const [newAccHint, setNewAccHint] = useState('');
  const [newAccColor, setNewAccColor] = useState<string>('');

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

  useEffect(() => {
    if (openEasyAddTrigger > lastConsumedQuickAddTrigger) {
      lastConsumedQuickAddTrigger = openEasyAddTrigger;
      openEasyAddWithMode('EXPENSE');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openEasyAddTrigger]);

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

  const filteredTransactions = useMemo(
    () =>
      recentTransactions.filter((t) => {
        if (walletFilterId !== 'ALL' && t.account_id !== walletFilterId) return false;
        if (txFilter === 'EXPENSE') return t.type === 'EXPENSE';
        if (txFilter === 'INCOME') return t.type === 'INCOME';
        if (txFilter === 'TRANSFER') return t.type === 'TRANSFER';
        if (txFilter === 'REIMB') return t.is_reimbursable === 1;
        return true;
      }),
    [recentTransactions, txFilter, walletFilterId]
  );

  const groupedTransactions = useMemo(() => {
    const groups: Array<{
      dateKey: string;
      label: string;
      dayExpenseVnd: number;
      dayIncomeVnd: number;
      items: TransactionItem[];
    }> = [];
    const byKey = new Map<string, (typeof groups)[number]>();

    for (const tx of filteredTransactions) {
      const key = toLocalDateKey(tx.occurred_at);
      let g = byKey.get(key);
      if (!g) {
        g = {
          dateKey: key,
          label: formatDayGroupLabel(key),
          dayExpenseVnd: 0,
          dayIncomeVnd: 0,
          items: [],
        };
        byKey.set(key, g);
        groups.push(g);
      }
      g.items.push(tx);
      if (tx.type === 'EXPENSE') g.dayExpenseVnd += tx.net_amount_vnd;
      if (tx.type === 'INCOME') g.dayIncomeVnd += tx.net_amount_vnd;
    }
    return groups;
  }, [filteredTransactions]);

  const accountColorById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.color ?? null])),
    [accounts]
  );

  const isDark = theme === 'dark';

  const renderTxRow = (tx: TransactionItem) => {
    const customColor = accountColorById.get(tx.account_id) ?? tx.account_color ?? null;
    const wVis = getWalletVisual(tx.account_kind, tx.account_name, tx.account_id, customColor);
    const isCcRestore = isCreditLimitRestoreTx(tx);
    const isCcPayOut = isCreditCardOutflowTransfer(tx);
    const emoji = isCcRestore
      ? '🔄'
      : tx.type === 'TRANSFER'
        ? '⇄'
        : resolveCategoryEmoji(tx.category_icon, tx.category_slug);

    const wBg = isDark ? wVis.bgDark : wVis.bgLight;
    const wInk = isDark ? wVis.inkDark : wVis.inkLight;

    return (
      <div
        key={tx.id}
        className="tx-item with-wallet-strip"
        role="button"
        tabIndex={0}
        onClick={() => setEditingTx(tx)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') setEditingTx(tx);
        }}
        style={{ cursor: 'pointer' }}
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
              <span className="tx-badge reimb">
                {tx.net_amount_vnd > 0 ? '💸 Thu bạn trả' : '✓ Đã thu đủ'}
              </span>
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
          {tx.type === 'EXPENSE' && tx.net_amount_vnd < tx.amount_vnd ? (
            <div className="tx-gross-strike">Gốc {formatVnd(tx.amount_vnd)}</div>
          ) : (
            <div
              style={{
                fontSize: 'calc(11.5px * var(--zoom-factor))',
                fontWeight: 600,
                color: isCcRestore ? 'var(--info-ink)' : 'var(--ink-tertiary)',
              }}
            >
              {isCcRestore ? 'Hạn mức · ✎' : `${formatTimeHHMM(tx.occurred_at)} · ✎`}
            </div>
          )}
        </div>
      </div>
    );
  };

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
      {/* 1. Apple / Timo Minimal Frosted Topbar */}
      <header className="minimal-topbar">
        <div className="minimal-brand-group">
          <h1 className="minimal-brand-title">Sổ Thu Chi</h1>
          <button
            id="ws-picker-btn"
            type="button"
            className="ws-select-pill"
            onClick={() => setActiveSheet('WORKSPACES')}
          >
            <span>Sổ {summary.workspaceName}</span>
            <ChevronDown size={13} />
          </button>
        </div>

        <div className="topbar-actions">
          <button
            id="theme-toggle-btn"
            type="button"
            className="icon-circle-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
            title={theme === 'dark' ? 'Giao diện Sáng' : 'Giao diện Tối'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            id="open-wallets-top-btn"
            type="button"
            className="icon-circle-btn"
            onClick={() => setActiveSheet('WALLETS')}
            aria-label="Quản lý ví và tài khoản"
            title="Ví & Thẻ"
          >
            <Wallet size={18} />
          </button>
        </div>
      </header>

      <div className="home-container">
        {/* 2. Style E Crisp Framed Hero Balance Card */}
        <section className="hero-balance-card" aria-label="Tổng số dư ví và thu chi tháng">
          <div className="hero-top-row">
            <span className="hero-caption">Tổng số dư các ví</span>
            <button
              id="open-wallets-sheet-btn"
              type="button"
              className="hero-wallets-pill"
              onClick={() => setActiveSheet('WALLETS')}
            >
              <span>{wsAccounts.length} ví</span>
              <ChevronRight size={14} />
            </button>
          </div>

          <button
            type="button"
            className="hero-balance-btn"
            onClick={() => setActiveSheet('WALLETS')}
          >
            <div
              id="total-balance-value"
              className={`hero-balance-amount ${summary.totalAccountBalanceVnd < 0 ? 'negative' : ''}`}
            >
              {formatVnd(summary.totalAccountBalanceVnd)}
            </div>
          </button>

          <div className="hero-metrics-grid">
            <button
              type="button"
              className="hero-metric-box income-box"
              onClick={onOpenStats}
            >
              <span className="hero-metric-label">
                <span>Thu tháng này</span>
              </span>
              <span className="hero-metric-val income">
                +{formatVnd(summary.extraIncomeMonthVnd)}
              </span>
            </button>

            <button
              id="open-stats-from-card-btn"
              type="button"
              className="hero-metric-box expense-box"
              onClick={onOpenStats}
            >
              <span className="hero-metric-label">
                <span>Chi tháng này</span>
                <ChevronRight size={14} />
              </span>
              <span className="hero-metric-val expense">
                -{formatVnd(summary.spentMonthNetVnd)}
              </span>
            </button>
          </div>
        </section>

        {/* 3. Bold Highlight Key-Point Strip (Pop urgent stats & quick actions) */}
        <section className="highlight-strip" aria-label="Điểm nổi bật và thao tác nhanh">
          <button
            type="button"
            className="highlight-pill brand num"
            onClick={onOpenStats}
          >
            <span>🔥 HÔM NAY:</span>
            <span>-{formatVnd(summary.spentTodayVnd)}</span>
          </button>

          {isPersonal && (summary.creditCardDebtVnd > 0 || summary.totalDebtPayableVnd > 0) && (
            <button
              id="tile-debts"
              type="button"
              className="highlight-pill info num"
              onClick={onOpenDebts}
            >
              <span>💳 {summary.creditCardDebtVnd > 0 ? 'THẺ TD:' : 'NỢ TRẢ:'}</span>
              <span>
                {formatVnd(
                  summary.creditCardDebtVnd > 0
                    ? summary.creditCardDebtVnd
                    : summary.totalDebtPayableVnd
                )}
              </span>
            </button>
          )}

          {summary.pendingReviewCount > 0 && (
            <button
              id="tile-review"
              type="button"
              className="highlight-pill warn"
              onClick={onOpenSwipeReview}
            >
              <span>⚡ DUYỆT NHANH ({summary.pendingReviewCount})</span>
            </button>
          )}

          {summary.openReceivableVnd > 0 && (
            <button
              id="tile-reimb"
              type="button"
              className="highlight-pill teal num"
              onClick={onOpenLedger}
            >
              <span>🤝 CHI HỘ: {formatVnd(summary.openReceivableVnd)}</span>
            </button>
          )}

          <button
            id="tile-budget"
            type="button"
            className="highlight-pill"
            onClick={onOpenBudget}
          >
            <span>🎯 Ngân sách</span>
          </button>

          <button
            id="tile-transfer"
            type="button"
            className="highlight-pill"
            onClick={() => openEasyAddWithMode('TRANSFER')}
          >
            <span>⇄ Chuyển ví</span>
          </button>

          {summary.pendingReviewCount === 0 && (
            <button
              id="tile-review"
              type="button"
              className="highlight-pill"
              onClick={onOpenSwipeReview}
            >
              <span>⚡ Duyệt nhanh</span>
            </button>
          )}

          {summary.openReceivableVnd === 0 && (
            <button
              id="tile-reimb"
              type="button"
              className="highlight-pill"
              onClick={onOpenLedger}
            >
              <span>🤝 Chi hộ</span>
            </button>
          )}

          <button
            id="tile-cash"
            type="button"
            className="highlight-pill"
            onClick={() => setActiveSheet('CASH_RECONCILE')}
          >
            <span>💵 Khớp tiền mặt</span>
          </button>

          <button
            id="tile-csv"
            type="button"
            className="highlight-pill"
            onClick={handleExportCsv}
          >
            <span>📥 Xuất Excel</span>
          </button>
        </section>

        {/* 4. Natural-Language Quick Input Bar */}
        <form className="quick-input-pill" onSubmit={handleQuickSubmit}>
          <input
            id="quick-add-input"
            className="quick-input-field"
            type="text"
            placeholder='Gõ nhanh: "phở 55k", "xăng 80k momo"...'
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
          />
          <button
            id="quick-add-voice-btn"
            type="button"
            className={`quick-mic-btn ${recording ? 'recording' : ''}`}
            onClick={handleVoiceToggle}
            aria-label="Nhập giọng nói"
          >
            {recording ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
          <button
            id="quick-add-submit-btn"
            type="submit"
            className="quick-send-btn"
            disabled={submitting || !quickText.trim()}
          >
            Ghi
          </button>
        </form>

        {/* 5. Compact Burn Rate Alert */}
        {topAlert && (
          <div className="minimal-alert-card">
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              ⚠️ <strong>{topAlert.categoryName}</strong> đã dùng {topAlert.spentPercent}% hạn mức
            </div>
            <button
              type="button"
              onClick={onOpenBudget}
              style={{ color: 'inherit', fontWeight: 900, fontSize: 13.5, flexShrink: 0 }}
            >
              Xem ›
            </button>
          </div>
        )}

        {/* 6. Tab 1 - Cách 1: Color-coded Wallet Filter + Left Color Strip + Wallet Badges by Date */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          {/* Color-coded Wallet Filter Strip + 1-tap Wallet Color Customizer */}
          <div className="feed-filter-bar" aria-label="Lọc theo ví">
            <button
              type="button"
              className={`feed-filter-pill ${walletFilterId === 'ALL' ? 'active' : ''}`}
              onClick={() => setWalletFilterId('ALL')}
            >
              Tất cả ({wsAccounts.length} ví)
            </button>
            {wsAccounts.map((acc) => {
              const vis = getWalletVisual(acc.kind, acc.name, acc.id, acc.color);
              const active = walletFilterId === acc.id;
              const wBg = isDark ? vis.bgDark : vis.bgLight;
              const wInk = isDark ? vis.inkDark : vis.inkLight;
              return (
                <button
                  key={acc.id}
                  type="button"
                  className="feed-filter-pill"
                  style={{
                    background: active ? vis.accent : wBg,
                    color: active ? '#ffffff' : wInk,
                    borderColor: vis.accent,
                  }}
                  onClick={() => setWalletFilterId(active ? 'ALL' : acc.id)}
                >
                  {vis.icon} {acc.name}
                </button>
              );
            })}
            <button
              id="open-wallet-colors-btn"
              type="button"
              className="feed-filter-pill"
              style={{
                background: 'var(--brand-highlight)',
                color: 'var(--brand-highlight-ink)',
                borderColor: 'var(--frame-border)',
              }}
              onClick={() => setActiveSheet('WALLETS')}
            >
              🎨 Đổi màu ví
            </button>
          </div>

          {/* Type Filter Pills */}
          <div className="feed-filter-bar">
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
                className={`feed-filter-pill ${txFilter === key ? 'active' : ''}`}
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
                padding: '12px 14px',
                borderRadius: 14,
                background: 'var(--brand-teal-soft)',
                border: '1.5px solid var(--brand-teal)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 'var(--fs-sub)', fontWeight: 800, color: 'var(--brand-teal)' }}>
                  🤝 Đang ứng chi hộ:{' '}
                  <span className="num">{formatVnd(openReimbTotalVnd)}</span>
                </div>
                <div style={{ fontSize: 'var(--fs-sub)', color: 'var(--ink-secondary)', marginTop: 2 }}>
                  Chạm khoản chi để thu tiền hoặc mở{' '}
                  <button
                    type="button"
                    onClick={onOpenLedger}
                    style={{
                      color: 'var(--brand-teal)',
                      fontWeight: 800,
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
                style={{
                  minHeight: 38,
                  padding: '6px 13px',
                  background: 'var(--brand-teal)',
                  color: '#ffffff',
                  flexShrink: 0,
                }}
                onClick={() => openEasyAddWithMode('EXPENSE', true)}
              >
                + Chi hộ
              </button>
            </div>
          )}

          {/* Dedicated Action Bar for Chuyển ví Tab */}
          {txFilter === 'TRANSFER' && (
            <div
              className="surface-card"
              style={{
                padding: '12px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 'var(--fs-sub)', fontWeight: 800 }}>
                  ⇄ Chuyển tiền nội bộ giữa các ví
                </div>
                <div style={{ fontSize: 'var(--fs-sub)', color: 'var(--ink-secondary)', marginTop: 2 }}>
                  Tự trừ ví nguồn &amp; cộng ví nhận • 0đ chi tiêu
                </div>
              </div>
              <button
                id="home-add-transfer-btn"
                type="button"
                className="primary-btn"
                style={{ minHeight: 38, padding: '6px 13px', flexShrink: 0 }}
                onClick={() => openEasyAddWithMode('TRANSFER')}
              >
                + Chuyển ví
              </button>
            </div>
          )}

          {filteredTransactions.length === 0 ? (
            <div
              className="surface-card"
              style={{
                textAlign: 'center',
                padding: '28px 14px',
                color: 'var(--ink-secondary)',
                fontWeight: 600,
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
                    : 'Chưa có giao dịch nào trong mục này. Bấm nút + ở giữa bên dưới để ghi ngay!'}
              </div>
              {txFilter === 'REIMB' && (
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => openEasyAddWithMode('EXPENSE', true)}
                >
                  + Ghi khoản Chi hộ đầu tiên
                </button>
              )}
              {txFilter === 'TRANSFER' && (
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => openEasyAddWithMode('TRANSFER')}
                >
                  ⇄ Tạo lệnh Chuyển ví ngay
                </button>
              )}
            </div>
          ) : (
            groupedTransactions.map((group) => (
              <div key={group.dateKey} className="tx-day-group">
                <div className="tx-day-header">
                  <span className="tx-day-label">{group.label}</span>
                  <span className="tx-day-total">
                    {group.dayExpenseVnd > 0 && group.dayIncomeVnd > 0 ? (
                      <>
                        <span style={{ color: 'var(--brand-teal)', marginRight: 7 }}>
                          +{formatVnd(group.dayIncomeVnd)}
                        </span>
                        <span style={{ color: 'var(--brand-orange)' }}>
                          -{formatVnd(group.dayExpenseVnd)}
                        </span>
                      </>
                    ) : group.dayExpenseVnd > 0 ? (
                      <span style={{ color: 'var(--brand-orange)' }}>
                        Chi -{formatVnd(group.dayExpenseVnd)}
                      </span>
                    ) : group.dayIncomeVnd > 0 ? (
                      <span style={{ color: 'var(--brand-teal)' }}>
                        Thu +{formatVnd(group.dayIncomeVnd)}
                      </span>
                    ) : (
                      <span>{group.items.length} giao dịch</span>
                    )}
                  </span>
                </div>

                <div className="tx-day-card">
                  <div className="tx-list">
                    {group.items.map((tx) => renderTxRow(tx))}
                  </div>
                </div>
              </div>
            ))
          )}
        </section>
      </div>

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
                      <div className="info-callout">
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
                          setNewAccColor('');
                        }}
                        style={{ color: 'var(--brand-orange)', fontWeight: 800, fontSize: 'var(--fs-sub)' }}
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
                            color: editAccColor || null,
                            ...(editingAccount.kind === 'CREDIT' && Number.isFinite(limitNum)
                              ? { creditLimitVnd: limitNum }
                              : {}),
                          }),
                        });
                        setEditingAccount(null);
                        await onRefresh();
                        onNotify(`Đã cập nhật ví "${editAccName.trim() || editingAccount.name}"!`);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật ví.');
                      }
                    }}
                  >
                    <div style={{ fontSize: 'var(--fs-sub)', fontWeight: 800 }}>
                      Sửa ví &amp; màu nhận diện: {editingAccount.name}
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

                    {/* Per-Wallet Custom Color Picker */}
                    {(() => {
                      const previewVis = getWalletVisual(
                        editingAccount.kind,
                        editAccName || editingAccount.name,
                        editingAccount.id,
                        editAccColor || null
                      );
                      const pBg = isDark ? previewVis.bgDark : previewVis.bgLight;
                      const pInk = isDark ? previewVis.inkDark : previewVis.inkLight;
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <label className="field-label" style={{ marginBottom: 0 }}>
                              🎨 Màu nhận diện ví này
                            </label>
                            <span
                              className="wallet-badge-pill"
                              style={{
                                background: pBg,
                                color: pInk,
                                border: `1.5px solid ${previewVis.accent}`,
                              }}
                            >
                              {previewVis.icon} {editAccName || editingAccount.name}
                            </span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
                            {WALLET_COLOR_PRESETS.map((p) => {
                              const picked = (editAccColor || previewVis.presetId) === p.id;
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => setEditAccColor(p.id)}
                                  style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '7px 3px',
                                    borderRadius: 10,
                                    background: picked ? (isDark ? p.bgDark : p.bgLight) : 'var(--bg-subtle)',
                                    border: picked ? `2px solid ${p.accent}` : '1.5px solid var(--hairline)',
                                    fontSize: 11,
                                    fontWeight: picked ? 900 : 700,
                                    color: picked ? (isDark ? p.inkDark : p.inkLight) : 'var(--ink-secondary)',
                                  }}
                                >
                                  <span
                                    style={{
                                      width: 22,
                                      height: 22,
                                      borderRadius: '50%',
                                      background: p.accent,
                                      border: '2px solid var(--bg-surface)',
                                      boxShadow: `0 0 0 1.5px ${p.accent}`,
                                    }}
                                  />
                                  <span style={{ lineHeight: 1.1, textAlign: 'center' }}>
                                    {p.label.split(' ')[0]}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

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
                        Lưu thay đổi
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
                        🗑️ Xóa ví &ldquo;{editingAccount.name}&rdquo;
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
                            color: newAccColor || undefined,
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
                    <div style={{ fontSize: 'var(--fs-sub)', fontWeight: 800 }}>
                      + Thêm Ví / Ngân hàng / Thẻ mới
                    </div>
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

                    {/* Custom Color Picker when Adding Wallet */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <label className="field-label" style={{ marginBottom: 0 }}>
                        🎨 Chọn màu nhận diện cho ví mới
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
                        {WALLET_COLOR_PRESETS.map((p) => {
                          const picked = newAccColor === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setNewAccColor(picked ? '' : p.id)}
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                gap: 4,
                                padding: '6px 3px',
                                borderRadius: 10,
                                background: picked ? (isDark ? p.bgDark : p.bgLight) : 'var(--bg-subtle)',
                                border: picked ? `2px solid ${p.accent}` : '1.5px solid var(--hairline)',
                                fontSize: 11,
                                fontWeight: picked ? 900 : 700,
                                color: picked ? (isDark ? p.inkDark : p.inkLight) : 'var(--ink-secondary)',
                              }}
                            >
                              <span
                                style={{
                                  width: 22,
                                  height: 22,
                                  borderRadius: '50%',
                                  background: p.accent,
                                  border: '2px solid var(--bg-surface)',
                                  boxShadow: `0 0 0 1.5px ${p.accent}`,
                                }}
                              />
                              <span style={{ lineHeight: 1.1 }}>{p.label.split(' ')[0]}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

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
                    {wsAccounts.map((a) => {
                      const vis = getWalletVisual(a.kind, a.name, a.id, a.color);
                      const wBg = isDark ? vis.bgDark : vis.bgLight;
                      const wInk = isDark ? vis.inkDark : vis.inkLight;
                      return (
                        <div key={a.id} className="tx-item with-wallet-strip">
                          <div className="wallet-left-strip" style={{ background: vis.accent }} />
                          <div
                            className="tx-avatar"
                            style={{ background: wBg, borderColor: vis.accent }}
                          >
                            {vis.icon}
                          </div>
                          <div className="tx-main">
                            <div className="tx-title">
                              {a.name} {a.account_number_hint ? `(*${a.account_number_hint})` : ''}
                            </div>
                            <div className="tx-sub">
                              <span
                                className="wallet-badge-pill"
                                style={{
                                  background: wBg,
                                  color: wInk,
                                  border: `1.5px solid ${vis.accent}`,
                                }}
                              >
                                {vis.kindLabel}
                              </span>
                              {a.kind === 'CREDIT' && (
                                <span>HM {formatVnd(a.credit_limit_vnd ?? 30000000)}</span>
                              )}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <strong
                              className="num"
                              style={{
                                fontSize: 'var(--fs-sub)',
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
                              className="secondary-btn"
                              style={{ minHeight: 34, padding: '4px 9px' }}
                              onClick={() => {
                                setEditingAccount(a);
                                setEditAccName(a.name);
                                setEditAccBalance(
                                  String(a.kind === 'CREDIT' ? Math.max(0, -a.balance_vnd) : a.balance_vnd)
                                );
                                setEditAccHint(a.account_number_hint ?? '');
                                setEditAccLimit(String(a.credit_limit_vnd ?? 30000000));
                                setEditAccColor(a.color ?? vis.presetId);
                              }}
                            >
                              🎨 Sửa
                            </button>
                          </div>
                        </div>
                      );
                    })}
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
