import React, { useState } from 'react';
import { apiFetch, formatVnd } from '../lib/api.ts';
import type { Account, DebtItem, SafeToSpendSummary } from '../types.ts';

interface DebtAndCreditPageProps {
  summary: SafeToSpendSummary;
  accounts: Account[];
  debts: DebtItem[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const DebtAndCreditPage: React.FC<DebtAndCreditPageProps> = ({
  summary,
  accounts,
  debts,
  onRefresh,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'CARD_INST' | 'BORROW' | 'LEND'>('CARD_INST');

  // Add debt modal state
  const [showAdd, setShowAdd] = useState(false);
  const [kind, setKind] = useState<'INSTALLMENT' | 'BORROW' | 'LEND'>('INSTALLMENT');
  const [title, setTitle] = useState('');
  const [totalStr, setTotalStr] = useState('');
  const [monthsStr, setMonthsStr] = useState('12');
  const [paidMonthsStr, setPaidMonthsStr] = useState('0');
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');

  // Pay debt / credit card modal state
  const [payingDebt, setPayingDebt] = useState<DebtItem | null>(null);
  const [payingCard, setPayingCard] = useState<Account | null>(null);
  const [payAmountStr, setPayAmountStr] = useState('');
  const [payAccId, setPayAccId] = useState('');

  const wsAccounts = accounts.filter((a) => a.workspace_id === summary.workspaceId);
  const creditCards = wsAccounts.filter((a) => a.kind === 'CREDIT');
  const liquidAccounts = wsAccounts.filter((a) => a.kind !== 'CREDIT');
  const wsDebts = debts.filter((d) => d.workspace_id === summary.workspaceId);

  const installments = wsDebts.filter((d) => d.kind === 'INSTALLMENT');
  const borrows = wsDebts.filter((d) => d.kind === 'BORROW');
  const lends = wsDebts.filter((d) => d.kind === 'LEND');

  const handleAddDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    const total = Number.parseInt(totalStr.replace(/[^\d]/g, ''), 10);
    if (!title.trim() || !total || total <= 0) {
      onNotify('Vui lòng nhập tên và số tiền hợp lệ.');
      return;
    }

    try {
      await apiFetch('/api/finance/debts', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: summary.workspaceId,
          kind,
          personOrTitle: title.trim(),
          totalAmountVnd: total,
          totalMonths: kind === 'INSTALLMENT' ? Number.parseInt(monthsStr, 10) || 12 : 0,
          paidMonths: kind === 'INSTALLMENT' ? Number.parseInt(paidMonthsStr, 10) || 0 : 0,
          dueDayOfMonth: kind === 'INSTALLMENT' ? 25 : null,
          dueDate: dueDate || null,
          note: note.trim() || null,
        }),
      });
      setShowAdd(false);
      setTitle('');
      setTotalStr('');
      setNote('');
      await onRefresh();
      onNotify(
        kind === 'INSTALLMENT'
          ? `Đã thêm trả góp "${title.trim()}" — tự động giữ tiền kỳ hàng tháng trong Safe-to-Spend!`
          : `Đã lưu khoản nợ "${title.trim()}" vào Sổ Nợ.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi thêm khoản nợ.');
    }
  };

  const handlePayDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingDebt) return;
    const amt = Number.parseInt(payAmountStr.replace(/[^\d]/g, ''), 10);
    if (!amt || amt <= 0) return;

    try {
      await apiFetch(`/api/finance/debts/${payingDebt.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          amountVnd: amt,
          accountId: payAccId || liquidAccounts[0]?.id,
        }),
      });
      setPayingDebt(null);
      await onRefresh();
      onNotify(`Đã cập nhật thanh toán ${formatVnd(amt)} (Không tính chi tiêu lần 2)!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật trả nợ.');
    }
  };

  const handlePayCreditCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingCard) return;
    const amt = Number.parseInt(payAmountStr.replace(/[^\d]/g, ''), 10);
    if (!amt || amt <= 0) return;

    try {
      await apiFetch('/api/finance/debts/pay-credit-card', {
        method: 'POST',
        body: JSON.stringify({
          creditCardAccountId: payingCard.id,
          sourceAccountId: payAccId || liquidAccounts[0]?.id,
          amountVnd: amt,
        }),
      });
      setPayingCard(null);
      await onRefresh();
      onNotify(`Đã trả sao kê ${formatVnd(amt)} cho ${payingCard.name} (Chuyển ví — 0đ chi lần 2)!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi thanh toán sao kê.');
    }
  };

  const handleSimulateCreditSwipe = async () => {
    try {
      await apiFetch('/api/finance/quick-add', {
        method: 'POST',
        body: JSON.stringify({
          text: 'The tin dung Visa *8899 chi tieu 350,000 VND tai SHOPEE VN',
          workspaceId: summary.workspaceId,
        }),
      });
      await onRefresh();
      onNotify('Đã bắt SMS quẹt thẻ tín dụng -350.000đ → Dư nợ thẻ vừa tăng thêm 350k!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi giả lập quẹt thẻ.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Dual Summary Banner */}
      <section className="surface-card" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={{ borderRight: '1px solid var(--hairline)', paddingRight: 10 }}>
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>Nợ phải trả (Thẻ + Góp + Vay)</div>
          <div className="num" style={{ fontSize: 19, fontWeight: 800, color: 'var(--brand-orange)', marginTop: 3 }}>
            {formatVnd(summary.totalDebtPayableVnd)}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>Nợ phải thu</div>
          <div className="num" style={{ fontSize: 19, fontWeight: 800, color: 'var(--brand-teal)', marginTop: 3 }}>
            {formatVnd(summary.totalDebtReceivableVnd)}
          </div>
        </div>
      </section>

      {/* Action Row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>Quản lý Nợ &amp; Thẻ tín dụng</span>
        <button
          id="open-add-debt-btn"
          type="button"
          className="primary-btn"
          style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
          onClick={() => {
            setKind(subTab === 'LEND' ? 'LEND' : subTab === 'BORROW' ? 'BORROW' : 'INSTALLMENT');
            setShowAdd(true);
          }}
        >
          + Ghi nợ / Trả góp
        </button>
      </div>

      {/* Shopee Underline Tabs */}
      <div className="underline-tabs" style={{ borderRadius: 10 }}>
        <button
          type="button"
          className={`u-tab ${subTab === 'CARD_INST' ? 'active' : ''}`}
          style={{ flex: 1, textAlign: 'center' }}
          onClick={() => setSubTab('CARD_INST')}
        >
          Thẻ &amp; Trả góp
        </button>
        <button
          type="button"
          className={`u-tab ${subTab === 'BORROW' ? 'active' : ''}`}
          style={{ flex: 1, textAlign: 'center' }}
          onClick={() => setSubTab('BORROW')}
        >
          Nợ phải trả ({borrows.filter((b) => b.status === 'OPEN').length})
        </button>
        <button
          type="button"
          className={`u-tab ${subTab === 'LEND' ? 'active' : ''}`}
          style={{ flex: 1, textAlign: 'center' }}
          onClick={() => setSubTab('LEND')}
        >
          Nợ phải thu ({lends.filter((l) => l.status === 'OPEN').length})
        </button>
      </div>

      {/* Tab 1: Credit Cards & Installments */}
      {subTab === 'CARD_INST' && (
        <>
          <section className="surface-card">
            <div className="section-heading">
              <span>💳 Thẻ tín dụng (Quẹt thẻ tự cộng nợ)</span>
              <button
                type="button"
                onClick={handleSimulateCreditSwipe}
                style={{ fontSize: 12, fontWeight: 700, color: 'var(--brand-orange)' }}
              >
                + Thử quẹt 350k
              </button>
            </div>

            {creditCards.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>Chưa có thẻ tín dụng nào.</div>
            ) : (
              creditCards.map((cc) => {
                const owed = Math.max(0, -cc.balance_vnd);
                const limit = cc.credit_limit_vnd || 30000000;
                const pct = Math.min(100, Math.round((owed / limit) * 100));
                return (
                  <div
                    key={cc.id}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: 'var(--bg-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>
                          💳 {cc.name} {cc.account_number_hint ? `*${cc.account_number_hint}` : ''}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                          Sao kê ngày {cc.statement_day ?? 20} • Hạn trả ngày {cc.due_day ?? 5}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>Dư nợ hiện tại</div>
                        <div
                          className="num"
                          style={{
                            fontWeight: 800,
                            fontSize: 15,
                            color: owed > 0 ? 'var(--brand-orange)' : 'var(--brand-teal)',
                          }}
                        >
                          {formatVnd(owed)}
                        </div>
                      </div>
                    </div>

                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${pct}%`, background: 'var(--brand-orange)' }}
                      />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                      <span style={{ color: 'var(--ink-secondary)' }}>
                        Đã dùng {pct}% / Hạn mức {formatVnd(limit)}
                      </span>
                      {owed > 0 ? (
                        <button
                          type="button"
                          className="primary-btn"
                          style={{ height: 32, padding: '0 12px', fontSize: 12, background: 'var(--brand-teal)' }}
                          onClick={() => {
                            setPayingCard(cc);
                            setPayAmountStr(String(owed));
                            setPayAccId(liquidAccounts[0]?.id ?? '');
                          }}
                        >
                          Trả sao kê thẻ
                        </button>
                      ) : (
                        <span style={{ color: 'var(--brand-teal)', fontWeight: 700 }}>Đã trả sạch ✓</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="surface-card">
            <div className="section-heading">
              <span>📅 Khoản Trả góp</span>
              <span className="tx-badge reimb num">
                Giữ {formatVnd(summary.installmentMonthlyVnd)}/tháng
              </span>
            </div>

            {installments.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>Chưa có khoản trả góp nào.</div>
            ) : (
              <div className="form-stack">
                {installments.map((d) => {
                  const pct =
                    d.total_months > 0
                      ? Math.min(100, Math.round((d.paid_months / d.total_months) * 100))
                      : 100;
                  return (
                    <div
                      key={d.id}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: '1px solid var(--hairline)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 13.5 }}>{d.person_or_title}</div>
                          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                            Đóng <strong className="num">{formatVnd(d.monthly_installment_vnd)}/th</strong> •{' '}
                            {d.paid_months}/{d.total_months} kỳ
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Còn nợ</div>
                          <div className="num" style={{ fontWeight: 800, color: 'var(--brand-orange)' }}>
                            {formatVnd(d.remaining_amount_vnd)}
                          </div>
                        </div>
                      </div>

                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${pct}%` }} />
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                        <span style={{ color: 'var(--ink-secondary)' }}>
                          {d.status === 'SETTLED'
                            ? 'Hoàn tất trả góp!'
                            : `Hẹn đóng ngày ${d.due_day_of_month ?? 25} hàng tháng`}
                        </span>
                        {d.status === 'OPEN' ? (
                          <button
                            type="button"
                            className="primary-btn"
                            style={{ height: 30, padding: '0 11px', fontSize: 12 }}
                            onClick={() => {
                              setPayingDebt(d);
                              setPayAmountStr(
                                String(Math.min(d.remaining_amount_vnd, d.monthly_installment_vnd))
                              );
                              setPayAccId(liquidAccounts[0]?.id ?? '');
                            }}
                          >
                            Đóng kỳ tháng này
                          </button>
                        ) : (
                          <span style={{ color: 'var(--brand-teal)', fontWeight: 700 }}>Xong ✓</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {/* Tab 2: BORROW (Mình nợ người khác) */}
      {subTab === 'BORROW' && (
        <section className="surface-card">
          {borrows.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 16, fontSize: 13, color: 'var(--ink-secondary)' }}>
              Bạn không nợ ai!
            </div>
          ) : (
            <div className="tx-list">
              {borrows.map((d) => (
                <div key={d.id} className="tx-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <div>
                      <div className="tx-title">📤 Nợ {d.person_or_title}</div>
                      <div className="tx-sub">
                        {d.note || 'Khoản đi vay'} {d.due_date ? `• Hẹn trả: ${d.due_date}` : ''}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="num" style={{ fontWeight: 800, color: 'var(--brand-orange)' }}>
                        {formatVnd(d.remaining_amount_vnd)}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                        Gốc {formatVnd(d.total_amount_vnd)}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    {d.status === 'OPEN' ? (
                      <button
                        type="button"
                        className="primary-btn"
                        style={{ height: 32, padding: '0 12px', fontSize: 12 }}
                        onClick={() => {
                          setPayingDebt(d);
                          setPayAmountStr(String(d.remaining_amount_vnd));
                          setPayAccId(liquidAccounts[0]?.id ?? '');
                        }}
                      >
                        Trả 1 phần / Trả hết
                      </button>
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--brand-teal)', fontWeight: 700 }}>Đã trả xong ✓</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 3: LEND (Người khác nợ mình) */}
      {subTab === 'LEND' && (
        <section className="surface-card">
          {lends.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 16, fontSize: 13, color: 'var(--ink-secondary)' }}>
              Chưa có ai đang vay tiền bạn.
            </div>
          ) : (
            <div className="tx-list">
              {lends.map((d) => (
                <div key={d.id} className="tx-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <div>
                      <div className="tx-title">📥 {d.person_or_title} nợ mình</div>
                      <div className="tx-sub">
                        {d.note || 'Khoản cho vay'} {d.due_date ? `• Hẹn trả: ${d.due_date}` : ''}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="num" style={{ fontWeight: 800, color: 'var(--brand-teal)' }}>
                        {formatVnd(d.remaining_amount_vnd)}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                        Gốc {formatVnd(d.total_amount_vnd)}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    {d.status === 'OPEN' ? (
                      <button
                        type="button"
                        className="primary-btn"
                        style={{ height: 32, padding: '0 12px', fontSize: 12, background: 'var(--brand-teal)' }}
                        onClick={() => {
                          setPayingDebt(d);
                          setPayAmountStr(String(d.remaining_amount_vnd));
                          setPayAccId(liquidAccounts[0]?.id ?? '');
                        }}
                      >
                        Thu 1 phần / Thu hết
                      </button>
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--brand-teal)', fontWeight: 700 }}>Đã thu đủ ✓</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Modal: Add Debt / Installment */}
      {showAdd && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleAddDebt}>
              <div className="section-heading">
                <span>+ Thêm khoản Nợ / Trả góp</span>
                <button type="button" onClick={() => setShowAdd(false)}>✕</button>
              </div>
              <select
                className="select-input"
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                <option value="INSTALLMENT">Khoản Trả góp (Tự giữ tiền mỗi tháng)</option>
                <option value="BORROW">Nợ phải trả (Đi vay)</option>
                <option value="LEND">Nợ phải thu (Cho vay)</option>
              </select>
              <input
                className="text-input"
                type="text"
                placeholder={kind === 'INSTALLMENT' ? 'Tên món trả góp (VD: iPhone 16, Xe máy)' : 'Tên người vay / chủ nợ'}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
              <input
                className="text-input num"
                type="number"
                min={1000}
                step={100000}
                placeholder="Tổng số tiền (VND)"
                value={totalStr}
                onChange={(e) => setTotalStr(e.target.value)}
                required
              />
              {kind === 'INSTALLMENT' ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <input
                    className="text-input num"
                    type="number"
                    min={1}
                    max={60}
                    placeholder="Tổng số kỳ (tháng)"
                    value={monthsStr}
                    onChange={(e) => setMonthsStr(e.target.value)}
                  />
                  <input
                    className="text-input num"
                    type="number"
                    min={0}
                    max={59}
                    placeholder="Đã đóng mấy kỳ"
                    value={paidMonthsStr}
                    onChange={(e) => setPaidMonthsStr(e.target.value)}
                  />
                </div>
              ) : (
                <input
                  className="text-input"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              )}
              <input
                className="text-input"
                type="text"
                placeholder="Ghi chú (tùy chọn)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button type="submit" className="primary-btn">Lưu vào Sổ Nợ</button>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Pay Debt or Collect Loan */}
      {payingDebt && (
        <div className="modal-backdrop" onClick={() => setPayingDebt(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handlePayDebt}>
              <div className="section-heading">
                <span>
                  {payingDebt.kind === 'LEND' ? '📥 Thu nợ từ ' : '📤 Thanh toán: '}
                  {payingDebt.person_or_title}
                </span>
                <button type="button" onClick={() => setPayingDebt(null)}>✕</button>
              </div>
              <input
                className="text-input num"
                type="number"
                min={1000}
                step={10000}
                value={payAmountStr}
                onChange={(e) => setPayAmountStr(e.target.value)}
                required
              />
              <select
                className="select-input"
                value={payAccId}
                onChange={(e) => setPayAccId(e.target.value)}
              >
                {liquidAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatVnd(a.balance_vnd)})
                  </option>
                ))}
              </select>
              <button type="submit" className="primary-btn">Xác nhận</button>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Pay Credit Card Statement */}
      {payingCard && (
        <div className="modal-backdrop" onClick={() => setPayingCard(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handlePayCreditCard}>
              <div className="section-heading">
                <span>🏦 Trả sao kê {payingCard.name}</span>
                <button type="button" onClick={() => setPayingCard(null)}>✕</button>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                Khoản trả sao kê được tính là <strong>Chuyển ví nội bộ (0đ chi tiêu)</strong> để tuyệt đối không tính trùng với lúc bạn quẹt thẻ.
              </p>
              <input
                className="text-input num"
                type="number"
                min={1000}
                step={10000}
                value={payAmountStr}
                onChange={(e) => setPayAmountStr(e.target.value)}
                required
              />
              <select
                className="select-input"
                value={payAccId}
                onChange={(e) => setPayAccId(e.target.value)}
              >
                {liquidAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    Trả từ {a.name} ({formatVnd(a.balance_vnd)})
                  </option>
                ))}
              </select>
              <button type="submit" className="primary-btn" style={{ background: 'var(--brand-teal)' }}>
                Xác nhận trả sao kê
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
