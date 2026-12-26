import React, { useEffect, useState } from 'react';
import {
  Download,
  Link2,
  Pencil,
  Trash2,
  Unlink,
  Wallet,
} from 'lucide-react';
import { MoneyInput } from '../components/MoneyInput.tsx';
import { TransactionEditSheet } from '../components/TransactionEditSheet.tsx';
import {
  apiFetch,
  formatShortDateTime,
  formatVnd,
  getStoredToken,
} from '../lib/api.ts';
import type {
  Account,
  Category,
  ReimbursementLinkItem,
  TransactionItem,
} from '../types.ts';

interface LedgerAndReimbursePageProps {
  workspaceId: string;
  workspaceName: string;
  accounts: Account[];
  categories: Category[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const LedgerAndReimbursePage: React.FC<LedgerAndReimbursePageProps> = ({
  workspaceId,
  workspaceName,
  accounts,
  categories,
  onRefresh,
  onNotify,
}) => {
  const [filter, setFilter] = useState<'ALL' | 'REIMBURSABLE' | 'TRANSFER'>('ALL');
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [links, setLinks] = useState<ReimbursementLinkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingTx, setEditingTx] = useState<TransactionItem | null>(null);

  // Quick Cash Reconcile state
  const cashAccount = accounts.find(
    (a) => a.workspace_id === workspaceId && a.kind === 'CASH'
  );
  const [actualCashStr, setActualCashStr] = useState('');
  const [reconciling, setReconciling] = useState(false);

  // Link Reimbursement modal state
  const [linkingExpense, setLinkingExpense] = useState<TransactionItem | null>(null);

  const loadTransactions = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ workspaceId, limit: '150' });
      if (filter === 'REIMBURSABLE') qs.set('reimbursable', '1');
      if (filter === 'TRANSFER') qs.set('type', 'TRANSFER');

      const res = await apiFetch<{
        transactions: TransactionItem[];
        reimbursementLinks: ReimbursementLinkItem[];
      }>(`/api/finance/transactions?${qs.toString()}`);

      setTransactions(res.transactions);
      setLinks(res.reimbursementLinks);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTransactions();
  }, [workspaceId, filter]);

  useEffect(() => {
    if (cashAccount) {
      setActualCashStr(String(cashAccount.balance_vnd));
    }
  }, [cashAccount?.id, cashAccount?.balance_vnd]);

  const handleQuickReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashAccount) return;
    const numeric = Number.parseInt(actualCashStr.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(numeric) || numeric < 0) {
      onNotify('Vui lòng nhập số tiền mặt thực tế hợp lệ.');
      return;
    }

    setReconciling(true);
    try {
      const res = await apiFetch<{
        diffVnd: number;
        pettyCashLeakage: { ratioOfTotalSpend: number; exceedsThreshold: boolean };
      }>('/api/finance/reconcile-cash', {
        method: 'POST',
        body: JSON.stringify({
          accountId: cashAccount.id,
          actualCashVnd: numeric,
        }),
      });
      await loadTransactions();
      await onRefresh();

      if (res.diffVnd === 0) {
        onNotify('Tuyệt vời! Tiền mặt thực tế trong bóp khớp 100% với sổ.');
      } else if (res.diffVnd < 0) {
        onNotify(
          `Đã đưa phần lệch ${formatVnd(Math.abs(res.diffVnd))} vào Chi vặt không định danh (${res.pettyCashLeakage.ratioOfTotalSpend}% tổng chi tháng).`
        );
      } else {
        onNotify(`Đã cập nhật tăng số dư tiền mặt +${formatVnd(res.diffVnd)}.`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi đối soát tiền mặt.');
    } finally {
      setReconciling(false);
    }
  };

  const handleToggleReimbursable = async (tx: TransactionItem) => {
    try {
      await apiFetch(`/api/finance/transactions/${tx.id}/toggle-reimbursable`, {
        method: 'POST',
        body: JSON.stringify({
          isReimbursable: tx.is_reimbursable === 0,
        }),
      });
      await loadTransactions();
      await onRefresh();
      onNotify(
        tx.is_reimbursable === 0
          ? 'Đã đánh dấu là khoản Chi hộ chờ bạn bè hoàn tiền.'
          : 'Đã bỏ đánh dấu Chi hộ.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái Chi hộ.');
    }
  };

  const handleAttachRefund = async (expenseTxId: string, refundTxId: string) => {
    try {
      const res = await apiFetch<{ allocatedVnd: number; expenseNetVnd: number }>(
        '/api/finance/reimbursements/link',
        {
          method: 'POST',
          body: JSON.stringify({ expenseTxId, refundTxId }),
        }
      );
      setLinkingExpense(null);
      await loadTransactions();
      await onRefresh();
      onNotify(
        `Đã khấu trừ ${formatVnd(res.allocatedVnd)}! Chi tiêu thực của bạn cho khoản này giảm còn ${formatVnd(
          res.expenseNetVnd
        )}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gắn hoàn tiền.');
    }
  };

  const handleUnlink = async (linkId: string) => {
    try {
      await apiFetch(`/api/finance/reimbursements/${linkId}`, { method: 'DELETE' });
      await loadTransactions();
      await onRefresh();
      onNotify('Đã gỡ liên kết hoàn tiền.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gỡ liên kết.');
    }
  };

  const handleDeleteTx = async (txId: string) => {
    try {
      await apiFetch(`/api/finance/transactions/${txId}`, { method: 'DELETE' });
      await loadTransactions();
      await onRefresh();
      onNotify('Đã xóa giao dịch.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa giao dịch.');
    }
  };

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
      a.download = `so-chat-${workspaceName.toLowerCase().replace(/\s+/g, '-')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Đã xuất file CSV chuẩn UTF-8 (Mở thẳng được trên Excel & Google Sheets).');
    } catch {
      onNotify('Không thể xuất file CSV.');
    }
  };

  const candidateIncomeRefunds = transactions.filter(
    (t) => t.type === 'INCOME' && t.net_amount_vnd > 0
  );

  return (
    <>
      <div className="page-title-row">
        <div>
          <h1 className="page-h1">Sổ dòng tiền & Chi hộ</h1>
          <p className="page-subtitle">
            Chống tính trùng chuyển khoản • Khấu trừ chi hộ • Khớp ví tiền mặt
          </p>
        </div>
        <button
          id="export-csv-btn"
          type="button"
          className="secondary-btn"
          onClick={handleExportCsv}
        >
          <Download size={14} />
          CSV
        </button>
      </div>

      {/* Quick Weekly Cash Reconcile Card */}
      {cashAccount && (
        <section className="surface-card">
          <div className="section-heading">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Wallet size={16} />
              Khớp nhanh Tiền mặt cuối tuần
            </span>
            <span className="tx-badge num">Sổ ghi: {formatVnd(cashAccount.balance_vnd)}</span>
          </div>
          <p style={{ margin: '0 0 10px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            Không cần ghi từng khoản 5k gửi xe. Chỉ cần đếm tiền thực còn trong bóp, phần lệch tự đưa
            vào <em>Chi vặt không định danh</em>:
          </p>
          <form
            style={{ display: 'flex', gap: 8 }}
            onSubmit={handleQuickReconcile}
          >
            <MoneyInput
              id="reconcile-cash-input"
              value={actualCashStr}
              onValueChange={setActualCashStr}
              placeholder="VD: 500,000"
            />
            <button
              id="reconcile-cash-btn"
              type="submit"
              className="primary-btn"
              disabled={reconciling}
              style={{ flexShrink: 0 }}
            >
              Khớp sổ
            </button>
          </form>
        </section>
      )}

      {/* Filter Bar */}
      <div className="ws-switcher">
        <button
          id="filter-all-btn"
          type="button"
          className={`ws-pill ${filter === 'ALL' ? 'active' : ''}`}
          onClick={() => setFilter('ALL')}
        >
          Tất cả dòng tiền
        </button>
        <button
          id="filter-reimb-btn"
          type="button"
          className={`ws-pill ${filter === 'REIMBURSABLE' ? 'active' : ''}`}
          onClick={() => setFilter('REIMBURSABLE')}
        >
          Khoản Chi hộ / Ứng nhóm
        </button>
        <button
          id="filter-transfer-btn"
          type="button"
          className={`ws-pill ${filter === 'TRANSFER' ? 'active' : ''}`}
          onClick={() => setFilter('TRANSFER')}
        >
          Chuyển ví nội bộ (0đ chi)
        </button>
      </div>

      {/* Ledger List */}
      <section className="surface-card">
        {loading ? (
          <div style={{ textAlign: 'center', padding: 20 }}>Đang tải sổ giao dịch...</div>
        ) : transactions.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 20, color: 'var(--ink-secondary)' }}>
            Không có giao dịch nào ở bộ lọc này.
          </div>
        ) : (
          <div className="tx-list">
            {transactions.map((tx) => {
              const attachedLinks = links.filter((l) => l.expense_tx_id === tx.id);
              return (
                <div key={tx.id} className="tx-item" style={{ flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 10 }}>
                    <div className="tx-main">
                      <div className="tx-title">{tx.note || tx.counterparty || 'Giao dịch'}</div>
                      <div className="tx-sub">
                        <span>{tx.account_name}</span>
                        <span>•</span>
                        <span>
                          {tx.type === 'TRANSFER'
                            ? 'Chuyển ví nội bộ'
                            : tx.category_name ?? 'Chưa phân loại'}
                        </span>
                        <span>• {formatShortDateTime(tx.occurred_at)}</span>
                      </div>
                    </div>

                    <div className="tx-amount-col">
                      <div className={`tx-amount ${tx.type.toLowerCase()}`}>
                        {tx.type === 'EXPENSE'
                          ? `-${formatVnd(tx.net_amount_vnd)}`
                          : tx.type === 'INCOME'
                            ? `+${formatVnd(tx.net_amount_vnd)}`
                            : formatVnd(tx.amount_vnd)}
                      </div>
                      {tx.net_amount_vnd < tx.amount_vnd && tx.type !== 'TRANSFER' && (
                        <div className="tx-gross-strike">Gốc {formatVnd(tx.amount_vnd)}</div>
                      )}
                      {typeof tx.balance_after_vnd === 'number' && (
                        <div style={{ fontSize: 11, color: 'var(--ink-tertiary)', marginTop: 2 }} className="num">
                          Dư ví: <strong>{formatVnd(tx.balance_after_vnd)}</strong>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Action chips & Reimbursement details */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    {tx.type === 'TRANSFER' && (
                      <span className="tx-badge transfer">
                        Đã triệt tiêu tính trùng (Không cộng vào Thu/Chi)
                      </span>
                    )}

                    {tx.type === 'EXPENSE' && (
                      <button
                        type="button"
                        className={`tx-badge ${tx.is_reimbursable ? 'reimb' : ''}`}
                        onClick={() => void handleToggleReimbursable(tx)}
                      >
                        {tx.is_reimbursable ? '✓ Đang theo dõi Chi hộ' : '+ Đánh dấu Chi hộ'}
                      </button>
                    )}

                    {tx.type === 'EXPENSE' && tx.is_reimbursable === 1 && tx.net_amount_vnd > 0 && (
                      <button
                        type="button"
                        className="tx-badge"
                        style={{ color: 'var(--forest-800)', background: 'var(--forest-100)' }}
                        onClick={() => {
                          if (filter !== 'ALL') setFilter('ALL');
                          setLinkingExpense(tx);
                        }}
                      >
                        <Link2 size={11} />
                        &nbsp;Gắn khoản bạn trả
                      </button>
                    )}

                    <button
                      type="button"
                      className="tx-badge"
                      onClick={() => setEditingTx(tx)}
                      title="Sửa giao dịch"
                    >
                      <Pencil size={11} />
                      &nbsp;Sửa
                    </button>

                    <button
                      type="button"
                      className="tx-badge"
                      onClick={() => void handleDeleteTx(tx.id)}
                      title="Xóa giao dịch"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>

                  {attachedLinks.length > 0 && (
                    <div
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'var(--bg-shell)',
                        fontSize: 12,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      {attachedLinks.map((lk) => (
                        <div
                          key={lk.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <span>
                            Đã bù <strong className="num">+{formatVnd(lk.allocated_vnd)}</strong> từ{' '}
                            {lk.refund_counterparty || lk.refund_note || 'khoản thu'}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleUnlink(lk.id)}
                            style={{ color: 'var(--coral-700)', fontSize: 11.5, fontWeight: 600 }}
                          >
                            <Unlink size={12} /> Gỡ
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Full Transaction Edit Sheet (supports 1-tap "Thu tiền bạn trả" too!) */}
      {editingTx && (
        <TransactionEditSheet
          transaction={editingTx}
          accounts={accounts}
          categories={categories}
          reimbursementLinks={links}
          candidateRefunds={candidateIncomeRefunds}
          onClose={() => setEditingTx(null)}
          onSaved={async () => {
            await Promise.all([loadTransactions(), onRefresh()]);
          }}
          onNotify={onNotify}
        />
      )}

      {/* Attach Friend Refund Modal */}
      {linkingExpense && (
        <div className="modal-backdrop" onClick={() => setLinkingExpense(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>
              Gắn tiền hoàn cho: {linkingExpense.note || 'Khoản chi hộ'}
            </h3>
            <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--ink-secondary)' }}>
              Còn đang ứng: <strong className="num">{formatVnd(linkingExpense.net_amount_vnd)}</strong>.
              Chọn giao dịch nhận tiền từ bạn bè để khấu trừ:
            </p>
            <div className="form-stack">
              {candidateIncomeRefunds.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--ink-secondary)', padding: '8px 0' }}>
                  Chưa có giao dịch Thu nào còn dư để gắn. Bạn có thể bấm nút <strong>Sửa</strong> ngay trên khoản Chi hộ để dùng tính năng <strong>💸 Ghi nhận bạn đã trả tiền</strong> 1 chạm!
                </div>
              ) : (
                candidateIncomeRefunds.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    className="surface-card"
                    style={{ textAlign: 'left', padding: 12 }}
                    onClick={() => void handleAttachRefund(linkingExpense.id, inc.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                      <span>{inc.counterparty || inc.note || 'Khoản thu'}</span>
                      <span className="num" style={{ color: 'var(--forest-700)' }}>
                        +{formatVnd(inc.net_amount_vnd)}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      {inc.account_name} • {formatShortDateTime(inc.occurred_at)}
                    </div>
                  </button>
                ))
              )}
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setLinkingExpense(null)}
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
