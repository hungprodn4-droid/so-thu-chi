import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  ChevronLeft,
  CreditCard,
  Home,
  Moon,
  Plus,
  Sun,
  User,
} from 'lucide-react';
import {
  apiFetch,
  flushOfflineQuickQueue,
  setStoredToken,
} from './lib/api.ts';
import {
  applyBrandColor,
  applyTheme,
  applyUiStyle,
  applyUiZoom,
  getStoredBrandColor,
  getStoredTheme,
  getStoredUiStyle,
  getStoredUiZoom,
  type BrandColor,
  type ThemeMode,
  type UiStyle,
  type UiZoomPercent,
} from './lib/theme.ts';
import { AuthPage } from './pages/AuthPage.tsx';
import { ConnectAndSimulatorPage } from './pages/ConnectAndSimulatorPage.tsx';
import { DebtAndCreditPage } from './pages/DebtAndCreditPage.tsx';
import { HomeSafeToSpend } from './pages/HomeSafeToSpend.tsx';
import { LedgerAndReimbursePage } from './pages/LedgerAndReimbursePage.tsx';
import { PlanningAndSinkingFundsPage } from './pages/PlanningAndSinkingFundsPage.tsx';
import { StatsPage } from './pages/StatsPage.tsx';
import { SwipeReviewPage } from './pages/SwipeReviewPage.tsx';
import type {
  Account,
  AutoRule,
  Category,
  Commitment,
  DebtItem,
  ReimbursementLinkItem,
  SafeToSpendSummary,
  TransactionItem,
  UserProfile,
  Workspace,
} from './types.ts';

type TabKey = 'home' | 'stats' | 'review' | 'debts' | 'ledger' | 'plan' | 'connect';

const INSTANT_CACHE_KEY = 'stc_instant_snapshot_v1';

interface InstantSnapshot {
  user: UserProfile;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  accounts: Account[];
  categories: Category[];
  commitments: Commitment[];
  autoRules: AutoRule[];
  debts: DebtItem[];
  summary: SafeToSpendSummary | null;
  recentTransactions: TransactionItem[];
  reimbursementLinks?: ReimbursementLinkItem[];
}

function readInstantSnapshot(): InstantSnapshot | null {
  try {
    const raw = localStorage.getItem(INSTANT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as InstantSnapshot;
    if (parsed?.user?.id && Array.isArray(parsed.workspaces)) return parsed;
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function writeInstantSnapshot(snap: InstantSnapshot | null): void {
  try {
    if (!snap) {
      localStorage.removeItem(INSTANT_CACHE_KEY);
    } else {
      localStorage.setItem(INSTANT_CACHE_KEY, JSON.stringify(snap));
    }
  } catch {
    // ignore quota errors
  }
}

export const App: React.FC = () => {
  const initialSnap = React.useMemo(() => readInstantSnapshot(), []);

  const [user, setUser] = useState<UserProfile | null>(initialSnap?.user ?? null);
  const [booting, setBooting] = useState(!initialSnap);
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'stats' || t === 'review' || t === 'debts' || t === 'ledger' || t === 'plan' || t === 'connect') return t;
    return 'home';
  });

  const [workspaces, setWorkspaces] = useState<Workspace[]>(initialSnap?.workspaces ?? []);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(
    initialSnap?.activeWorkspaceId ?? ''
  );
  const [accounts, setAccounts] = useState<Account[]>(initialSnap?.accounts ?? []);
  const [categories, setCategories] = useState<Category[]>(initialSnap?.categories ?? []);
  const [commitments, setCommitments] = useState<Commitment[]>(initialSnap?.commitments ?? []);
  const [autoRules, setAutoRules] = useState<AutoRule[]>(initialSnap?.autoRules ?? []);
  const [debts, setDebts] = useState<DebtItem[]>(initialSnap?.debts ?? []);
  const [summary, setSummary] = useState<SafeToSpendSummary | null>(initialSnap?.summary ?? null);
  const [recentTransactions, setRecentTransactions] = useState<TransactionItem[]>(
    initialSnap?.recentTransactions ?? []
  );
  const [reimbursementLinks, setReimbursementLinks] = useState<ReimbursementLinkItem[]>(
    initialSnap?.reimbursementLinks ?? []
  );
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
  const [uiStyle, setUiStyle] = useState<UiStyle>(() => getStoredUiStyle());
  const [brandColor, setBrandColor] = useState<BrandColor>(() => getStoredBrandColor());
  const [uiZoom, setUiZoom] = useState<UiZoomPercent>(() => getStoredUiZoom());
  const [quickAddTrigger, setQuickAddTrigger] = useState(0);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      return next;
    });
  }, []);

  const handleSelectUiStyle = useCallback((next: UiStyle) => {
    setUiStyle(next);
    applyUiStyle(next);
  }, []);

  const handleSelectBrandColor = useCallback((next: BrandColor) => {
    setBrandColor(next);
    applyBrandColor(next);
  }, []);

  const handleSelectUiZoom = useCallback((next: UiZoomPercent) => {
    setUiZoom(next);
    applyUiZoom(next);
  }, []);

  const handleOpenQuickAddFromNav = useCallback(() => {
    setActiveTab('home');
    setQuickAddTrigger((n) => n + 1);
  }, []);

  const sharedTextParam = (() => {
    const p = new URLSearchParams(window.location.search);
    return p.get('shared_text') || p.get('shared_title') || undefined;
  })();

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const loadFinanceData = useCallback(
    async (wsIdOverride?: string) => {
      const targetParam = wsIdOverride || activeWorkspaceId || '';
      const query = targetParam ? `?workspaceId=${encodeURIComponent(targetParam)}` : '';
      const data = await apiFetch<InstantSnapshot>(`/api/finance/init${query}`);

      setUser(data.user);
      setWorkspaces(data.workspaces);
      setActiveWorkspaceId(data.activeWorkspaceId);
      setAccounts(data.accounts);
      setCategories(data.categories);
      setCommitments(data.commitments);
      setAutoRules(data.autoRules);
      setDebts(data.debts ?? []);
      setSummary(data.summary);
      setRecentTransactions(data.recentTransactions ?? []);
      setReimbursementLinks(data.reimbursementLinks ?? []);
      writeInstantSnapshot(data);
    },
    [activeWorkspaceId]
  );

  useEffect(() => {
    const initWs = initialSnap?.activeWorkspaceId || '';
    const query = initWs ? `?workspaceId=${encodeURIComponent(initWs)}` : '';
    apiFetch<InstantSnapshot>(`/api/finance/init${query}`)
      .then((data) => {
        setUser(data.user);
        setWorkspaces(data.workspaces);
        setActiveWorkspaceId(data.activeWorkspaceId);
        setAccounts(data.accounts);
        setCategories(data.categories);
        setCommitments(data.commitments);
        setAutoRules(data.autoRules);
        setDebts(data.debts ?? []);
        setSummary(data.summary);
        setRecentTransactions(data.recentTransactions ?? []);
        setReimbursementLinks(data.reimbursementLinks ?? []);
        writeInstantSnapshot(data);
      })
      .catch((err) => {
        // Only kick to login on auth failure (keep cached UI visible if temporarily offline)
        const msg = err instanceof Error ? err.message : '';
        if (!initialSnap || /đăng nhập|401|hết hạn|chưa đăng nhập/i.test(msg)) {
          writeInstantSnapshot(null);
          setUser(null);
        }
      })
      .finally(() => {
        setBooting(false);
      });
  }, []);

  useEffect(() => {
    const onOnline = async () => {
      if (!user) return;
      const synced = await flushOfflineQuickQueue();
      if (synced > 0) {
        await loadFinanceData();
        notify(`Đã đồng bộ ${synced} giao dịch ngoại tuyến!`);
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [user, loadFinanceData, notify]);

  const handleAuthenticated = async (authedUser: UserProfile) => {
    setUser(authedUser);
    const defaultWs = authedUser.workspaces[0]?.id;
    if (defaultWs) setActiveWorkspaceId(defaultWs);
    await loadFinanceData(defaultWs);
  };

  const handleWorkspaceSwitch = async (wsId: string) => {
    setActiveWorkspaceId(wsId);
    await loadFinanceData(wsId);
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    writeInstantSnapshot(null);
    setStoredToken(null);
    setUser(null);
    setSummary(null);
  };

  if (booting) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--ink-secondary)',
          fontWeight: 600,
        }}
      >
        Đang mở Sổ Thu Chi...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {toast && <div className="toast-pill">{toast}</div>}
        <AuthPage onAuthenticated={handleAuthenticated} />
      </>
    );
  }

  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];

  return (
    <div className="app-frame">
      {toast && <div className="toast-pill">{toast}</div>}

      {/* Minimal Frosted Sub-page Header when not on Home */}
      {activeTab !== 'home' && (
        <header className="subpage-header">
          <button
            type="button"
            className="subpage-back-btn"
            onClick={() => setActiveTab('home')}
          >
            <ChevronLeft size={16} />
            <span>Trang chủ</span>
          </button>
          <div className="topbar-actions">
            <span className="subpage-ws-chip">Sổ: {activeWorkspace?.name}</span>
            <button
              type="button"
              className="icon-circle-btn"
              style={{ width: 34, height: 34 }}
              onClick={handleToggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              title={theme === 'dark' ? 'Giao diện Sáng' : 'Giao diện Tối'}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main className={activeTab === 'home' ? 'app-main' : 'app-main app-main-padded'}>
        {activeTab === 'home' && summary && (
          <HomeSafeToSpend
            summary={summary}
            workspaces={workspaces}
            accounts={accounts}
            categories={categories}
            recentTransactions={recentTransactions}
            reimbursementLinks={reimbursementLinks}
            initialSharedText={sharedTextParam}
            theme={theme}
            openEasyAddTrigger={quickAddTrigger}
            onToggleTheme={handleToggleTheme}
            onSelectWorkspace={handleWorkspaceSwitch}
            onRefresh={() => loadFinanceData(activeWorkspace?.id)}
            onOpenSwipeReview={() => setActiveTab('review')}
            onOpenDebts={() => setActiveTab('debts')}
            onOpenLedger={() => setActiveTab('ledger')}
            onOpenBudget={() => setActiveTab('plan')}
            onOpenStats={() => setActiveTab('stats')}
            onNotify={notify}
          />
        )}

        {activeTab === 'stats' && activeWorkspace && (
          <StatsPage
            workspaceId={activeWorkspace.id}
            workspaceName={activeWorkspace.name}
            accounts={accounts}
            categories={categories}
            reimbursementLinks={reimbursementLinks}
            onRefreshFinance={() => loadFinanceData(activeWorkspace.id)}
            onNotify={notify}
          />
        )}

        {activeTab === 'review' && activeWorkspace && (
          <SwipeReviewPage
            workspaceId={activeWorkspace.id}
            categories={categories}
            onRefresh={() => loadFinanceData(activeWorkspace.id)}
            onNotify={notify}
          />
        )}

        {activeTab === 'debts' && summary && (
          <DebtAndCreditPage
            summary={summary}
            accounts={accounts}
            debts={debts}
            onRefresh={() => loadFinanceData(activeWorkspace?.id)}
            onNotify={notify}
          />
        )}

        {activeTab === 'ledger' && activeWorkspace && (
          <LedgerAndReimbursePage
            workspaceId={activeWorkspace.id}
            workspaceName={activeWorkspace.name}
            accounts={accounts}
            categories={categories}
            onRefresh={() => loadFinanceData(activeWorkspace.id)}
            onNotify={notify}
          />
        )}

        {activeTab === 'plan' && activeWorkspace && (
          <PlanningAndSinkingFundsPage
            workspace={activeWorkspace}
            summary={summary}
            commitments={commitments}
            categories={categories}
            autoRules={autoRules}
            onRefresh={() => loadFinanceData(activeWorkspace.id)}
            onNotify={notify}
          />
        )}

        {activeTab === 'connect' && (
          <ConnectAndSimulatorPage
            user={user}
            activeWorkspaceId={activeWorkspace?.id}
            activeWorkspaceName={activeWorkspace?.name}
            accounts={accounts}
            workspaces={workspaces}
            theme={theme}
            uiStyle={uiStyle}
            brandColor={brandColor}
            uiZoom={uiZoom}
            onToggleTheme={handleToggleTheme}
            onSelectUiStyle={handleSelectUiStyle}
            onSelectBrandColor={handleSelectBrandColor}
            onSelectUiZoom={handleSelectUiZoom}
            onOpenBudget={() => setActiveTab('plan')}
            onUserUpdated={setUser}
            onRefreshFinance={() => loadFinanceData(activeWorkspace?.id)}
            onLogout={handleLogout}
            onNotify={notify}
          />
        )}
      </main>

      {/* Apple / Timo Minimal Frosted Bottom Navigation with Center "+" FAB */}
      <nav className="bottom-nav" aria-label="Điều hướng chính">
        <button
          id="nav-tab-home"
          type="button"
          className={`nav-tab ${activeTab === 'home' || activeTab === 'ledger' || activeTab === 'review' || activeTab === 'plan' ? 'active' : ''}`}
          onClick={() => setActiveTab('home')}
        >
          <Home size={20} />
          <span>Trang chủ</span>
          {(summary?.pendingReviewCount ?? 0) > 0 && activeTab !== 'review' && (
            <span className="nav-badge">{summary!.pendingReviewCount}</span>
          )}
        </button>

        <button
          id="nav-tab-stats"
          type="button"
          className={`nav-tab ${activeTab === 'stats' ? 'active' : ''}`}
          onClick={() => setActiveTab('stats')}
        >
          <BarChart3 size={20} />
          <span>Thống kê</span>
        </button>

        <div className="nav-fab-wrap">
          <button
            id="nav-tab-add"
            type="button"
            className="nav-fab-btn"
            onClick={handleOpenQuickAddFromNav}
            aria-label="Ghi thu chi nhanh"
            title="Ghi thu chi nhanh"
          >
            <Plus size={24} strokeWidth={2.6} />
          </button>
        </div>

        <button
          id="nav-tab-debts"
          type="button"
          className={`nav-tab ${activeTab === 'debts' ? 'active' : ''}`}
          onClick={() => setActiveTab('debts')}
        >
          <CreditCard size={20} />
          <span>Sổ Nợ</span>
        </button>

        <button
          id="nav-tab-connect"
          type="button"
          className={`nav-tab ${activeTab === 'connect' ? 'active' : ''}`}
          onClick={() => setActiveTab('connect')}
        >
          <User size={20} />
          <span>Tiện ích</span>
        </button>
      </nav>
    </div>
  );
};

export default App;
