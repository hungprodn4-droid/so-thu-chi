import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CreditCard,
  Home,
  PieChart,
  User,
} from 'lucide-react';
import {
  apiFetch,
  flushOfflineQuickQueue,
  setStoredToken,
} from './lib/api.ts';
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

      {/* Secondary Sub-page Orange Header when not on Home */}
      {activeTab !== 'home' && (
        <header className="shopee-banner compact">
          <div className="shopee-top-row" style={{ marginBottom: 0 }}>
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              style={{ color: '#fff', fontWeight: 700, fontSize: 14 }}
            >
              &larr; Sổ Thu Chi
            </button>
            <span className="shopee-ws-chip">Sổ: {activeWorkspace?.name}</span>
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
            onUserUpdated={setUser}
            onRefreshFinance={() => loadFinanceData(activeWorkspace?.id)}
            onLogout={handleLogout}
            onNotify={notify}
          />
        )}
      </main>

      {/* Clean Shopee-Style 5-Tab Bottom Navigation */}
      <nav className="bottom-nav" aria-label="Điều hướng chính">
        <button
          id="nav-tab-home"
          type="button"
          className={`nav-tab ${activeTab === 'home' || activeTab === 'ledger' || activeTab === 'review' ? 'active' : ''}`}
          onClick={() => setActiveTab('home')}
        >
          <Home size={19} />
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
          <BarChart3 size={19} />
          <span>Thống kê</span>
        </button>

        <button
          id="nav-tab-debts"
          type="button"
          className={`nav-tab ${activeTab === 'debts' ? 'active' : ''}`}
          onClick={() => setActiveTab('debts')}
        >
          <CreditCard size={19} />
          <span>Sổ Nợ</span>
        </button>

        <button
          id="nav-tab-plan"
          type="button"
          className={`nav-tab ${activeTab === 'plan' ? 'active' : ''}`}
          onClick={() => setActiveTab('plan')}
        >
          <PieChart size={19} />
          <span>Ngân sách</span>
        </button>

        <button
          id="nav-tab-connect"
          type="button"
          className={`nav-tab ${activeTab === 'connect' ? 'active' : ''}`}
          onClick={() => setActiveTab('connect')}
        >
          <User size={19} />
          <span>Tiện ích</span>
        </button>
      </nav>
    </div>
  );
};

export default App;
