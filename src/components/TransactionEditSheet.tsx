import React, { useState } from 'react';
import { Link2, Plus, Trash2, Unlink } from 'lucide-react';
import { apiFetch, formatVnd } from '../lib/api.ts';
import { resolveCategoryEmoji } from '../lib/categoryIcons.ts';
import type {
  Account,
  Category,
  ReimbursementLinkItem,
  TransactionItem,
} from '../types.ts';
import { CategoryManagerSheet } from './CategoryManagerSheet.tsx';
import { MoneyInput } from './MoneyInput.tsx';

interface TransactionEditSheetProps {
  transaction: TransactionItem;
  accounts: Account[];
  categories: Category[];
  reimbursementLinks?: ReimbursementLinkItem[];
  candidateRefunds?: TransactionItem[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}

function toLocalDatetimeInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export const TransactionEditSheet: React.FC<TransactionEditSheetProps> = ({
  transaction,
  accounts,
  categories,
  reimbursementLinks = [],
  candidateRefunds = [],
  onClose,
  onSaved,
  onNotify,
}) => {
  const [txType, setTxType] = useState<'EXPENSE' | 'INCOME' | 'TRANSFER'>(transaction.type);
  const [amountStr, setAmountStr] = useState(String(transaction.amount_vnd));
  const [accountId, setAccountId] = useState(transaction.account_id);
  const [categoryId, setCategoryId] = useState<string>(transaction.category_id ?? '');
  const [note, setNote] = useState(transaction.note ?? transaction.counterparty ?? '');
  const [occurredLocal, setOccurredLocal] = useState(() =>
    toLocalDatetimeInputValue(transaction.occurred_at)
  );
  const [isReimbursable, setIsReimbursable] = useState(transaction.is_reimbursable === 1);
  const [counterAccountId, setCounterAccountId] = useState('');
  const [learnRule, setLearnRule] = useState(false);
  const [saving, setSaving] = useState(false);

  // Inline "+ Danh mục" / "✏️ Sửa danh mục" inside Transaction Edit Sheet
  const [catSheet, setCatSheet] = useState<{ open: boolean; category: Category | null }>({
    open: false,
    category: null,
  });

  // Inline 1-tap "Thu tiền bạn trả" inside Chi hộ transaction
  const [showRecordRefund, setShowRecordRefund] = useState(false);
  const [refundAmtStr, setRefundAmtStr] = useState(
    transaction.net_amount_vnd > 0 ? String(transaction.net_amount_vnd) : ''
  );
  const [refundAccId, setRefundAccId] = useState(transaction.account_id);
  const [refundFriend, setRefundFriend] = useState('');

  const wsAccounts = accounts.filter((a) => a.workspace_id === transaction.workspace_id);
  const effectiveAccounts = wsAccounts.length > 0 ? wsAccounts : accounts;
  const otherAccounts = effectiveAccounts.filter((a) => a.id !== accountId);

  const matchingCategories = categories.filter(
    (c) =>
      c.workspace_id === transaction.workspace_id &&
      c.kind === (txType === 'INCOME' ? 'INCOME' : 'EXPENSE')
  );

  const attachedLinks = reimbursementLinks.filter(
    (lk) => lk.expense_tx_id === transaction.id
  );

  const handleTypeSwitch = (nextType: 'EXPENSE' | 'INCOME' | 'TRANSFER') => {
    setTxType(nextType);
    if (nextType === 'EXPENSE' || nextType === 'INCOME') {
      const nextCats = categories.filter(
        (c) => c.workspace_id === transaction.workspace_id && c.kind === nextType
      );
      if (!nextCats.some((c) => c.id === categoryId)) {
        setCategoryId(nextCats[0]?.id ?? '');
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number.parseInt(amountStr.replace(/[^\d]/g, ''), 10);
    if (!amt || amt <= 0) {
      onNotify('Vui lòng nhập số tiền hợp lệ lớn hơn 0đ.');
      return;
    }

    setSaving(true);
    try {
      const isoDate =
        occurredLocal && Number.isFinite(Date.parse(occurredLocal))
          ? new Date(occurredLocal).toISOString()
          : transaction.occurred_at;

      await apiFetch(`/api/finance/transactions/${transaction.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          amountVnd: amt,
          type: txType,
          accountId,
          categoryId: txType === 'TRANSFER' ? null : categoryId || null,
          note: note.trim(),
          occurredAt: isoDate,
          isReimbursable: txType === 'EXPENSE' ? isReimbursable : false,
          counterAccountId:
            txType === 'TRANSFER' && transaction.type !== 'TRANSFER' && counterAccountId
              ? counterAccountId
              : undefined,
          learnRule,
        }),
      });
      await onSaved();
      onNotify('Đã cập nhật giao dịch!');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật giao dịch.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Xóa giao dịch này? Số dư ví sẽ tự động được hoàn lại chính xác.')) {
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/finance/transactions/${transaction.id}`, {
        method: 'DELETE',
      });
      await onSaved();
      onNotify('Đã xóa giao dịch và cập nhật lại số dư ví.');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa giao dịch.');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordRefundNow = async () => {
    const amt = Number.parseInt(refundAmtStr.replace(/[^\d]/g, ''), 10);
    if (!amt || amt <= 0) {
      onNotify('Vui lòng nhập số tiền bạn bè trả lại.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{
        linkResult: { allocatedVnd: number; expenseNetVnd: number };
      }>('/api/finance/reimbursements/record-refund', {
        method: 'POST',
        body: JSON.stringify({
          expenseTxId: transaction.id,
          accountId: refundAccId,
          amountVnd: amt,
          friendName: refundFriend.trim() || undefined,
        }),
      });
      await onSaved();
      onNotify(
        `Đã thu ${formatVnd(res.linkResult.allocatedVnd)} vào ví! Chi thực của bạn giảm còn ${formatVnd(
          res.linkResult.expenseNetVnd
        )}.`
      );
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi ghi nhận tiền bạn trả.');
    } finally {
      setSaving(false);
    }
  };

  const handleLinkExistingIncome = async (refundTxId: string) => {
    setSaving(true);
    try {
      const res = await apiFetch<{ allocatedVnd: number; expenseNetVnd: number }>(
        '/api/finance/reimbursements/link',
        {
          method: 'POST',
          body: JSON.stringify({
            expenseTxId: transaction.id,
            refundTxId,
          }),
        }
      );
      await onSaved();
      onNotify(
        `Đã khấu trừ ${formatVnd(res.allocatedVnd)}! Chi thực giảm còn ${formatVnd(
          res.expenseNetVnd
        )}.`
      );
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gắn khoản hoàn tiền.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlinkRefund = async (linkId: string) => {
    setSaving(true);
    try {
      await apiFetch(`/api/finance/reimbursements/${linkId}`, { method: 'DELETE' });
      await onSaved();
      onNotify('Đã gỡ khoản hoàn tiền.');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể gỡ liên kết.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
          <form className="form-stack" onSubmit={handleSave}>
            <div className="section-heading" style={{ marginBottom: 2 }}>
              <span>✏️ Chi tiết &amp; Sửa giao dịch</span>
              <button
                type="button"
                onClick={onClose}
                style={{ fontSize: 12, color: 'var(--ink-secondary)' }}
              >
                Đóng ✕
              </button>
            </div>

            {/* 3-Way Type Selector: Expense / Income / Transfer */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              <button
                type="button"
                className={txType === 'EXPENSE' ? 'primary-btn' : 'secondary-btn'}
                style={{ height: 34, fontSize: 12, padding: '0 6px' }}
                onClick={() => handleTypeSwitch('EXPENSE')}
              >
                Khoản Chi (-)
              </button>
              <button
                type="button"
                className={txType === 'INCOME' ? 'primary-btn' : 'secondary-btn'}
                style={{
                  height: 34,
                  fontSize: 12,
                  padding: '0 6px',
                  ...(txType === 'INCOME' ? { background: 'var(--brand-teal)' } : {}),
                }}
                onClick={() => handleTypeSwitch('INCOME')}
              >
                Khoản Thu (+)
              </button>
              <button
                type="button"
                className={txType === 'TRANSFER' ? 'primary-btn' : 'secondary-btn'}
                style={{
                  height: 34,
                  fontSize: 12,
                  padding: '0 6px',
                  ...(txType === 'TRANSFER' ? { background: '#475569' } : {}),
                }}
                onClick={() => handleTypeSwitch('TRANSFER')}
              >
                Chuyển ví (⇄)
              </button>
            </div>

            {/* Amount */}
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 4 }}>
                Số tiền giao dịch:
              </div>
              <MoneyInput
                id="tx-edit-amount-input"
                placeholder="VD: 150,000"
                value={amountStr}
                onValueChange={setAmountStr}
                style={{ fontSize: 17, fontWeight: 700 }}
                required
              />
            </div>

            {/* Category Picker (with inline + Thêm danh mục!) */}
            {txType !== 'TRANSFER' ? (
              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 6,
                  }}
                >
                  <span style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    Danh mục:
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {(() => {
                      const activeCat = matchingCategories.find((c) => c.id === categoryId);
                      return activeCat ? (
                        <button
                          type="button"
                          onClick={() => setCatSheet({ open: true, category: activeCat })}
                          style={{
                            fontSize: 12,
                            color: 'var(--ink-primary)',
                            fontWeight: 700,
                          }}
                        >
                          ✏️ Sửa &ldquo;{activeCat.name}&rdquo;
                        </button>
                      ) : null;
                    })()}
                    <button
                      type="button"
                      onClick={() => setCatSheet({ open: true, category: null })}
                      style={{
                        fontSize: 12,
                        color: 'var(--brand-orange)',
                        fontWeight: 700,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                      }}
                    >
                      <Plus size={13} /> Tạo mới
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: 6,
                    maxHeight: 168,
                    overflowY: 'auto',
                  }}
                >
                  {matchingCategories.map((c) => {
                    const picked = c.id === categoryId;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCategoryId(c.id);
                          if (c.id !== transaction.category_id) {
                            setLearnRule(true);
                          }
                        }}
                        style={{
                          padding: '7px 4px',
                          borderRadius: 10,
                          border: picked
                            ? '1.5px solid var(--brand-orange)'
                            : '1px solid var(--hairline)',
                          background: picked ? 'var(--brand-orange-soft)' : 'var(--bg-surface)',
                          textAlign: 'center',
                        }}
                      >
                        <div style={{ fontSize: 17 }}>
                          {resolveCategoryEmoji(c.icon, c.slug)}
                        </div>
                        <div
                          style={{
                            fontSize: 10.5,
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
                </div>

                {categoryId && categoryId !== transaction.category_id && (
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      fontSize: 12,
                      color: 'var(--ink-secondary)',
                      marginTop: 6,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={learnRule}
                      onChange={(e) => setLearnRule(e.target.checked)}
                    />
                    <span>Tự động gán danh mục này cho giao dịch tương tự lần sau</span>
                  </label>
                )}
              </div>
            ) : (
              transaction.type !== 'TRANSFER' &&
              otherAccounts.length > 0 && (
                <div
                  style={{
                    background: 'var(--bg-subtle)',
                    padding: 10,
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                >
                  <div style={{ marginBottom: 6, color: 'var(--ink-secondary)' }}>
                    Chuyển thành <strong>Chuyển ví nội bộ</strong> sẽ tính <strong>0đ chi tiêu</strong>.
                    Chọn thêm ví đối ứng nếu muốn tự cộng/trừ số dư ví bên kia:
                  </div>
                  <select
                    className="select-input"
                    value={counterAccountId}
                    onChange={(e) => setCounterAccountId(e.target.value)}
                  >
                    <option value="">-- Không cộng thêm ví kia (nếu đã có GD bên kia) --</option>
                    {otherAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {transaction.type === 'EXPENSE' ? `Cộng vào: ${a.name}` : `Trừ từ: ${a.name}`}
                      </option>
                    ))}
                  </select>
                </div>
              )
            )}

            {/* Wallet & Date-Time */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 3 }}>
                  Ví / Tài khoản:
                </div>
                <select
                  className="select-input"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  {effectiveAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 3 }}>
                  Thời gian:
                </div>
                <input
                  className="text-input num"
                  type="datetime-local"
                  value={occurredLocal}
                  onChange={(e) => setOccurredLocal(e.target.value)}
                  style={{ fontSize: 12, padding: '0 8px' }}
                />
              </div>
            </div>

            {/* Note */}
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 3 }}>
                Nội dung / Ghi chú:
              </div>
              <input
                id="tx-edit-note-input"
                className="text-input"
                type="text"
                placeholder="Ghi chú giao dịch"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            {/* Chi hộ & Reimbursement Action Box */}
            {txType === 'EXPENSE' && (
              <div
                style={{
                  background: 'var(--bg-subtle)',
                  padding: '10px 12px',
                  borderRadius: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isReimbursable}
                    onChange={(e) => setIsReimbursable(e.target.checked)}
                  />
                  <span>🤝 Khoản Chi hộ (ứng tiền trước chờ bạn bè trả)</span>
                </label>

                {(isReimbursable || attachedLinks.length > 0) && (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 12,
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      <span>
                        Gốc: <strong className="num">{formatVnd(transaction.amount_vnd)}</strong>
                      </span>
                      <span>
                        Còn tính chi:{' '}
                        <strong className="num" style={{ color: 'var(--brand-orange)' }}>
                          {formatVnd(transaction.net_amount_vnd)}
                        </strong>
                      </span>
                    </div>

                    {attachedLinks.map((lk) => (
                      <div
                        key={lk.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 12,
                          background: 'var(--bg-surface)',
                          padding: '6px 8px',
                          borderRadius: 8,
                        }}
                      >
                        <span>
                          ✓ Đã thu <strong className="num">+{formatVnd(lk.allocated_vnd)}</strong> (
                          {lk.refund_counterparty || lk.refund_note || 'Hoàn tiền'})
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleUnlinkRefund(lk.id)}
                          style={{ color: 'var(--coral-700)', fontWeight: 600, fontSize: 11.5 }}
                        >
                          <Unlink size={11} /> Gỡ
                        </button>
                      </div>
                    ))}

                    {transaction.net_amount_vnd > 0 && (
                      <div>
                        {!showRecordRefund ? (
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{
                              width: '100%',
                              height: 34,
                              fontSize: 12,
                              color: 'var(--brand-teal)',
                              borderColor: 'var(--brand-teal)',
                            }}
                            onClick={() => setShowRecordRefund(true)}
                          >
                            💸 Ghi nhận bạn đã trả tiền khoản này
                          </button>
                        ) : (
                          <div
                            style={{
                              background: 'var(--bg-surface)',
                              padding: 10,
                              borderRadius: 8,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 7,
                              border: '1px solid var(--hairline)',
                            }}
                          >
                            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--brand-teal)' }}>
                              💸 Thu tiền bạn trả (tự cộng vào ví &amp; trừ khỏi chi tiêu)
                            </div>
                            <MoneyInput
                              placeholder="Số tiền bạn trả (VD: 250,000)"
                              value={refundAmtStr}
                              onValueChange={setRefundAmtStr}
                            />
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                              <select
                                className="select-input"
                                value={refundAccId}
                                onChange={(e) => setRefundAccId(e.target.value)}
                              >
                                {effectiveAccounts.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    Vào: {a.name}
                                  </option>
                                ))}
                              </select>
                              <input
                                className="text-input"
                                type="text"
                                placeholder="Tên bạn (tùy chọn)"
                                value={refundFriend}
                                onChange={(e) => setRefundFriend(e.target.value)}
                              />
                            </div>
                            <button
                              type="button"
                              className="primary-btn"
                              style={{ height: 34, fontSize: 12, background: 'var(--brand-teal)' }}
                              disabled={saving}
                              onClick={() => void handleRecordRefundNow()}
                            >
                              Xác nhận đã thu tiền
                            </button>

                            {candidateRefunds.length > 0 && (
                              <div style={{ marginTop: 4 }}>
                                <div style={{ fontSize: 11, color: 'var(--ink-secondary)', marginBottom: 4 }}>
                                  Hoặc gắn từ khoản thu ngân hàng đã bắt sẵn:
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  {candidateRefunds.slice(0, 4).map((inc) => (
                                    <button
                                      key={inc.id}
                                      type="button"
                                      className="secondary-btn"
                                      style={{
                                        height: 'auto',
                                        padding: '6px 8px',
                                        fontSize: 11.5,
                                        justifyContent: 'space-between',
                                      }}
                                      onClick={() => void handleLinkExistingIncome(inc.id)}
                                    >
                                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        <Link2 size={11} /> {inc.note || inc.counterparty || 'Khoản thu'}
                                      </span>
                                      <strong className="num" style={{ color: 'var(--brand-teal)', flexShrink: 0 }}>
                                        +{formatVnd(inc.net_amount_vnd)}
                                      </strong>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Save & Delete Actions */}
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button
                id="tx-edit-delete-btn"
                type="button"
                className="secondary-btn"
                disabled={saving}
                onClick={() => void handleDelete()}
                style={{ color: 'var(--coral-700)', flexShrink: 0 }}
              >
                <Trash2 size={14} /> Xóa
              </button>
              <button
                id="tx-edit-save-btn"
                type="submit"
                className="primary-btn"
                disabled={saving}
                style={{ flex: 1 }}
              >
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {catSheet.open && (
        <CategoryManagerSheet
          workspaceId={transaction.workspace_id}
          initialCategory={catSheet.category}
          defaultKind={txType === 'INCOME' ? 'INCOME' : 'EXPENSE'}
          canDelete={Boolean(catSheet.category) && matchingCategories.length > 1}
          onClose={() => setCatSheet({ open: false, category: null })}
          onSaved={async (saved) => {
            await onSaved();
            if (saved) {
              setCategoryId(saved.id);
            }
          }}
          onNotify={onNotify}
        />
      )}
    </>
  );
};
