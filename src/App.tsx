import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckSquare,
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
import { SwipeReviewPage } from './pages/SwipeReviewPage.tsx';
import type {
  Account,
  AutoRule,
  Category,
  Commitment,
  DebtItem,
  SafeToSpendSummary,
  TransactionItem,
  UserProfile,
  Workspace,
} from './types.ts';

type TabKey = 'home' | 'review' | 'debts' | 'ledger' | 'plan' | 'connect';

export const App: React.FC = () => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'review' || t === 'ledger' || t === 'plan' || t === 'connect') return t;
    return 'home';
  });

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [autoRules, setAutoRules] = useState<AutoRule[]>([]);
  const [debts, setDebts] = useState<DebtItem[]>([]);
  const [summary, setSummary] = useState<SafeToSpendSummary | null>(null);
  const [recentTransactions, setRecentTransactions] = useState<TransactionItem[]>([]);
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
      const boot = await apiFetch<{
        workspaces: Workspace[];
        accounts: Account[];
        categories: Category[];
        commitments: Commitment[];
        autoRules: AutoRule[];
        debts: DebtItem[];
      }>('/api/finance/bootstrap');

      setWorkspaces(boot.workspaces);
      setAccounts(boot.accounts);
      setCategories(boot.categories);
      setCommitments(boot.commitments);
      setAutoRules(boot.autoRules);
      setDebts(boot.debts ?? []);

      const targetWsId =
        wsIdOverride ||
        (boot.workspaces.some((w) => w.id === activeWorkspaceId) ? activeWorkspaceId : '') ||
        boot.workspaces[0]?.id ||
        '';

      if (!targetWsId) return;
      if (targetWsId !== activeWorkspaceId) {
        setActiveWorkspaceId(targetWsId);
      }

      const [dash, txRes] = await Promise.all([
        apiFetch<{ summary: SafeToSpendSummary }>(
          `/api/finance/dashboard?workspaceId=${encodeURIComponent(targetWsId)}`
        ),
        apiFetch<{ transactions: TransactionItem[] }>(
          `/api/finance/transactions?workspaceId=${encodeURIComponent(targetWsId)}&limit=30`
        ),
      ]);

      setSummary(dash.summary);
      setRecentTransactions(txRes.transactions);
    },
    [activeWorkspaceId]
  );

  useEffect(() => {
    apiFetch<{ user: UserProfile }>('/api/auth/me')
      .then(async (res) => {
        setUser(res.user);
        await loadFinanceData(res.user.workspaces[0]?.id);
      })
      .catch(() => {
        setUser(null);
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
            initialSharedText={sharedTextParam}
            onSelectWorkspace={handleWorkspaceSwitch}
            onRefresh={() => loadFinanceData(activeWorkspace?.id)}
            onOpenSwipeReview={() => setActiveTab('review')}
            onOpenDebts={() => setActiveTab('debts')}
            onOpenLedger={() => setActiveTab('ledger')}
            onOpenBudget={() => setActiveTab('plan')}
            onOpenConnect={() => setActiveTab('connect')}
            onNotify={notify}
          />
        )}

        {activeTab === 'review' && activeWorkspace && (
          <SwipeReviewPage
            workspaceId={activeWorkspace.id}
            categories={categories}
            tomorrowProjectedAllowanceVnd={summary?.tomorrowProjectedAllowanceVnd ?? 0}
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
            onRefresh={() => loadFinanceData(activeWorkspace.id)}
            onNotify={notify}
          />
        )}

        {activeTab === 'plan' && activeWorkspace && (
          <PlanningAndSinkingFundsPage
            workspace={activeWorkspace}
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
          className={`nav-tab ${activeTab === 'home' || activeTab === 'ledger' ? 'active' : ''}`}
          onClick={() => setActiveTab('home')}
        >
          <Home size={19} />
          <span>Trang chủ</span>
        </button>

        <button
          id="nav-tab-review"
          type="button"
          className={`nav-tab ${activeTab === 'review' ? 'active' : ''}`}
          onClick={() => setActiveTab('review')}
        >
          <CheckSquare size={19} />
          <span>Duyệt nhanh</span>
          {(summary?.pendingReviewCount ?? 0) > 0 && (
            <span className="nav-badge">{summary!.pendingReviewCount}</span>
          )}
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
          <PieChart size={20} />
          <span>Ngân sách</span>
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
