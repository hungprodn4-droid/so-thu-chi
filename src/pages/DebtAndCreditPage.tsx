import React, { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { MoneyInput } from '../components/MoneyInput.tsx';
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

  // Add / Edit Debt or Installment modal state (1 unified flexible sheet!)
  const [debtSheetOpen, setDebtSheetOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<DebtItem | null>(null);
  const [kind, setKind] = useState<'INSTALLMENT' | 'BORROW' | 'LEND'>('INSTALLMENT');
  const [title, setTitle] = useState('');
  const [totalStr, setTotalStr] = useState('');
  const [remainingStr, setRemainingStr] = useState('');
  const [monthsStr, setMonthsStr] = useState('12');
  const [paidMonthsStr, setPaidMonthsStr] = useState('0');
  const [dueDayStr, setDueDayStr] = useState('25');
  const [dueDate, setDueDate] = useState('');
  const [debtStatus, setDebtStatus] = useState<'OPEN' | 'SETTLED'>('OPEN');
  const [note, setNote] = useState('');
  const [savingDebt, setSavingDebt] = useState(false);

  // Add / Edit Credit Card modal state (1 unified flexible sheet!)
  const [cardSheetOpen, setCardSheetOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<Account | null>(null);
  const [cardName, setCardName] = useState('');
  const [cardOwedStr, setCardOwedStr] = useState('');
  const [cardLimitStr, setCardLimitStr] = useState('30000000');
  const [cardHint, setCardHint] = useState('');
  const [cardStatementDay, setCardStatementDay] = useState('20');
  const [cardDueDay, setCardDueDay] = useState('5');
  const [savingCard, setSavingCard] = useState(false);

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

  const openAddDebt = (defaultKind: 'INSTALLMENT' | 'BORROW' | 'LEND') => {
    setEditingDebt(null);
    setKind(defaultKind);
    setTitle('');
    setTotalStr('');
    setRemainingStr('');
    setMonthsStr('12');
    setPaidMonthsStr('0');
    setDueDayStr('25');
    setDueDate('');
    setDebtStatus('OPEN');
    setNote('');
    setDebtSheetOpen(true);
  };

  const openEditDebt = (d: DebtItem) => {
    setEditingDebt(d);
    setKind(d.kind);
    setTitle(d.person_or_title);
    setTotalStr(String(d.total_amount_vnd));
    setRemainingStr(String(d.remaining_amount_vnd));
    setMonthsStr(String(d.total_months || 12));
    setPaidMonthsStr(String(d.paid_months || 0));
    setDueDayStr(String(d.due_day_of_month ?? 25));
    setDueDate(d.due_date ?? '');
    setDebtStatus(d.status);
    setNote(d.note ?? '');
    setDebtSheetOpen(true);
  };

  const openAddCard = () => {
    setEditingCard(null);
    setCardName('');
    setCardOwedStr('0');
    setCardLimitStr('30000000');
    setCardHint('');
    setCardStatementDay('20');
    setCardDueDay('5');
    setCardSheetOpen(true);
  };

  const openEditCard = (cc: Account) => {
    setEditingCard(cc);
    setCardName(cc.name);
    setCardOwedStr(String(Math.max(0, -cc.balance_vnd)));
    setCardLimitStr(String(cc.credit_limit_vnd || 30000000));
    setCardHint(cc.account_number_hint ?? '');
    setCardStatementDay(String(cc.statement_day ?? 20));
    setCardDueDay(String(cc.due_day ?? 5));
    setCardSheetOpen(true);
  };

  const handleSaveDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    const total = Number.parseInt(totalStr.replace(/[^\d]/g, ''), 10);
    if (!title.trim() || !total || total <= 0) {
      onNotify('Vui lòng nhập tên và số tiền hợp lệ.');
      return;
    }

    const totalMonthsVal = kind === 'INSTALLMENT' ? Math.max(1, Number.parseInt(monthsStr, 10) || 12) : 0;
    const paidMonthsVal =
      kind === 'INSTALLMENT'
        ? Math.min(totalMonthsVal, Math.max(0, Number.parseInt(paidMonthsStr, 10) || 0))
        : 0;
    const dueDayVal =
      kind === 'INSTALLMENT'
        ? Math.min(31, Math.max(1, Number.parseInt(dueDayStr, 10) || 25))
        : null;

    setSavingDebt(true);
    try {
      if (editingDebt) {
        const remParsed =
          remainingStr.trim() !== ''
            ? Number.parseInt(remainingStr.replace(/[^\d]/g, ''), 10)
            : undefined;
        await apiFetch(`/api/finance/debts/${editingDebt.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            kind,
            personOrTitle: title.trim(),
            totalAmountVnd: total,
            remainingAmountVnd: Number.isFinite(remParsed) ? remParsed : undefined,
            totalMonths: totalMonthsVal,
            paidMonths: paidMonthsVal,
            dueDayOfMonth: dueDayVal,
            dueDate: dueDate || null,
            status: debtStatus,
            note: note.trim() || null,
          }),
        });
        setDebtSheetOpen(false);
        setEditingDebt(null);
        await onRefresh();
        onNotify(`Đã cập nhật "${title.trim()}"!`);
      } else {
        await apiFetch('/api/finance/debts', {
          method: 'POST',
          body: JSON.stringify({
            workspaceId: summary.workspaceId,
            kind,
            personOrTitle: title.trim(),
            totalAmountVnd: total,
            totalMonths: totalMonthsVal,
            paidMonths: paidMonthsVal,
            dueDayOfMonth: dueDayVal,
            dueDate: dueDate || null,
            note: note.trim() || null,
          }),
        });
        setDebtSheetOpen(false);
        await onRefresh();
        onNotify(
          kind === 'INSTALLMENT'
            ? `Đã thêm trả góp "${title.trim()}" vào Sổ Nợ & Thẻ!`
            : `Đã lưu khoản nợ "${title.trim()}" vào Sổ Nợ.`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu khoản nợ.');
    } finally {
      setSavingDebt(false);
    }
  };

  const handleDeleteDebt = async (d: DebtItem) => {
    if (!window.confirm(`Xóa khoản "${d.person_or_title}" khỏi Sổ Nợ?`)) return;
    setSavingDebt(true);
    try {
      await apiFetch(`/api/finance/debts/${d.id}`, { method: 'DELETE' });
      setDebtSheetOpen(false);
      setEditingDebt(null);
      await onRefresh();
      onNotify(`Đã xóa "${d.person_or_title}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa khoản này.');
    } finally {
      setSavingDebt(false);
    }
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = cardName.trim();
    if (!cleanName) {
      onNotify('Vui lòng nhập tên thẻ tín dụng.');
      return;
    }
    const owedVal = Math.max(0, Number.parseInt(cardOwedStr.replace(/[^\d]/g, ''), 10) || 0);
    const limitVal = Math.max(0, Number.parseInt(cardLimitStr.replace(/[^\d]/g, ''), 10) || 30000000);
    const stmtDay = Math.min(31, Math.max(1, Number.parseInt(cardStatementDay, 10) || 20));
    const dueD = Math.min(31, Math.max(1, Number.parseInt(cardDueDay, 10) || 5));
    const cleanHint = cardHint.replace(/[^\d]/g, '').slice(-4) || null;

    setSavingCard(true);
    try {
      if (editingCard) {
        await apiFetch(`/api/finance/accounts/${editingCard.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: cleanName,
            balanceVnd: -owedVal,
            creditLimitVnd: limitVal,
            accountNumberHint: cleanHint,
            statementDay: stmtDay,
            dueDay: dueD,
          }),
        });
        setCardSheetOpen(false);
        setEditingCard(null);
        await onRefresh();
        onNotify(`Đã cập nhật thẻ "${cleanName}"!`);
      } else {
        await apiFetch('/api/finance/accounts', {
          method: 'POST',
          body: JSON.stringify({
            workspaceId: summary.workspaceId,
            name: cleanName,
            kind: 'CREDIT',
            institutionId: 'credit_card',
            balanceVnd: -owedVal,
            creditLimitVnd: limitVal,
            accountNumberHint: cleanHint ?? undefined,
            statementDay: stmtDay,
            dueDay: dueD,
          }),
        });
        setCardSheetOpen(false);
        await onRefresh();
        onNotify(`Đã thêm thẻ tín dụng "${cleanName}"!`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu thông tin thẻ tín dụng.');
    } finally {
      setSavingCard(false);
    }
  };

  const handleDeleteCard = async (cc: Account) => {
    if (
      !window.confirm(
        `Xóa thẻ "${cc.name}"? (Toàn bộ giao dịch thuộc thẻ này cũng sẽ bị xóa theo ví.)`
      )
    ) {
      return;
    }
    setSavingCard(true);
    try {
      await apiFetch(`/api/finance/accounts/${cc.id}`, { method: 'DELETE' });
      setCardSheetOpen(false);
      setEditingCard(null);
      await onRefresh();
      onNotify(`Đã xóa thẻ "${cc.name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa thẻ này.');
    } finally {
      setSavingCard(false);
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>Quản lý Nợ &amp; Thẻ tín dụng</span>
        <button
          id="open-add-debt-btn"
          type="button"
          className="primary-btn"
          style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
          onClick={() =>
            openAddDebt(subTab === 'LEND' ? 'LEND' : subTab === 'BORROW' ? 'BORROW' : 'INSTALLMENT')
          }
        >
          <Plus size={14} /> Ghi nợ / Trả góp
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
                id="open-add-card-btn"
                type="button"
                onClick={openAddCard}
                style={{ fontSize: 12, fontWeight: 700, color: 'var(--brand-orange)' }}
              >
                + Thêm thẻ
              </button>
            </div>

            {creditCards.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--ink-secondary)', padding: '6px 0' }}>
                Chưa có thẻ tín dụng nào. Bấm <strong>+ Thêm thẻ</strong> để theo dõi dư nợ &amp; hạn mức!
              </div>
            ) : (
              <div className="form-stack">
                {creditCards.map((cc) => {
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
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          gap: 8,
                          cursor: 'pointer',
                        }}
                        onClick={() => openEditCard(cc)}
                      >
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
                          <div style={{ fontSize: 11, color: 'var(--brand-teal)', fontWeight: 600 }} className="num">
                            Hạn mức còn: {formatVnd(Math.max(0, limit - owed))}
                          </div>
                        </div>
                      </div>

                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{ width: `${pct}%`, background: 'var(--brand-orange)' }}
                        />
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 12,
                        }}
                      >
                        <span style={{ color: 'var(--ink-secondary)' }}>
                          Đã dùng {pct}% / {formatVnd(limit)}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ height: 30, padding: '0 9px', fontSize: 12 }}
                            onClick={() => openEditCard(cc)}
                          >
                            <Pencil size={12} /> Sửa
                          </button>
                          <button
                            type="button"
                            className="primary-btn"
                            style={{ height: 30, padding: '0 10px', fontSize: 12, background: 'var(--brand-teal)' }}
                            onClick={() => {
                              setPayingCard(cc);
                              setPayAmountStr(owed > 0 ? String(owed) : '');
                              setPayAccId(liquidAccounts[0]?.id ?? '');
                            }}
                          >
                            {owed > 0 ? 'Trả / Nạp thẻ' : '+ Nạp hạn mức'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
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
                      <div
                        style={{ display: 'flex', justifyContent: 'space-between', gap: 8, cursor: 'pointer' }}
                        onClick={() => openEditDebt(d)}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 13.5 }}>{d.person_or_title}</div>
                          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                            Đóng <strong className="num">{formatVnd(d.monthly_installment_vnd)}/th</strong> •{' '}
                            {d.paid_months}/{d.total_months} kỳ
                          </div>
                          {d.note && (
                            <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)', marginTop: 2 }}>
                              {d.note}
                            </div>
                          )}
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

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 12,
                        }}
                      >
                        <span style={{ color: 'var(--ink-secondary)' }}>
                          {d.status === 'SETTLED'
                            ? 'Hoàn tất trả góp!'
                            : `Hẹn đóng ngày ${d.due_day_of_month ?? 25} hàng tháng`}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ height: 30, padding: '0 9px', fontSize: 12 }}
                            onClick={() => openEditDebt(d)}
                          >
                            <Pencil size={12} /> Sửa
                          </button>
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
                              Đóng kỳ này
                            </button>
                          ) : (
                            <span style={{ color: 'var(--brand-teal)', fontWeight: 700 }}>Xong ✓</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {/* Tab 2: BORROW (Nợ phải trả) */}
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
                  <div
                    style={{ display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }}
                    onClick={() => openEditDebt(d)}
                  >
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
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                      onClick={() => openEditDebt(d)}
                    >
                      <Pencil size={12} /> Sửa
                    </button>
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

      {/* Tab 3: LEND (Nợ phải thu) */}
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
                  <div
                    style={{ display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }}
                    onClick={() => openEditDebt(d)}
                  >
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
                  <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                      onClick={() => openEditDebt(d)}
                    >
                      <Pencil size={12} /> Sửa
                    </button>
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

      {/* Modal: Add / Edit Credit Card */}
      {cardSheetOpen && (
        <div className="modal-backdrop" onClick={() => !savingCard && setCardSheetOpen(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleSaveCard}>
              <div className="section-heading">
                <span>{editingCard ? '✏️ Sửa Thẻ tín dụng' : '+ Thêm Thẻ tín dụng'}</span>
                <button type="button" onClick={() => setCardSheetOpen(false)}>✕</button>
              </div>

              <div>
                <label className="field-label">Tên thẻ tín dụng</label>
                <input
                  id="card-name-input"
                  className="text-input"
                  type="text"
                  placeholder="VD: Thẻ tín dụng MB JCB, Visa VCB..."
                  value={cardName}
                  onChange={(e) => setCardName(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div>
                  <label className="field-label">Dư nợ hiện tại (VND)</label>
                  <MoneyInput
                    id="card-owed-input"
                    placeholder="VD: 1,500,000"
                    value={cardOwedStr}
                    onValueChange={setCardOwedStr}
                    style={{ fontWeight: 700 }}
                  />
                </div>
                <div>
                  <label className="field-label">Hạn mức thẻ (VND)</label>
                  <MoneyInput
                    id="card-limit-input"
                    placeholder="VD: 30,000,000"
                    value={cardLimitStr}
                    onValueChange={setCardLimitStr}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 8 }}>
                <div>
                  <label className="field-label">4 số cuối thẻ</label>
                  <input
                    id="card-hint-input"
                    className="text-input num"
                    type="text"
                    maxLength={8}
                    placeholder="VD: 1815"
                    value={cardHint}
                    onChange={(e) => setCardHint(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label">Ngày sao kê</label>
                  <input
                    className="text-input num"
                    type="number"
                    min={1}
                    max={31}
                    value={cardStatementDay}
                    onChange={(e) => setCardStatementDay(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label">Ngày hạn trả</label>
                  <input
                    className="text-input num"
                    type="number"
                    min={1}
                    max={31}
                    value={cardDueDay}
                    onChange={(e) => setCardDueDay(e.target.value)}
                  />
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: editingCard ? 'auto 1fr' : '1fr',
                  gap: 8,
                }}
              >
                {editingCard && (
                  <button
                    type="button"
                    className="secondary-btn"
                    style={{ color: 'var(--coral-700)', borderColor: 'var(--coral-700)' }}
                    disabled={savingCard}
                    onClick={() => void handleDeleteCard(editingCard)}
                  >
                    <Trash2 size={14} /> Xóa
                  </button>
                )}
                <button type="submit" className="primary-btn" disabled={savingCard}>
                  {savingCard ? 'Đang lưu...' : editingCard ? 'Lưu thay đổi thẻ' : 'Thêm thẻ tín dụng'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add / Edit Debt or Installment */}
      {debtSheetOpen && (
        <div className="modal-backdrop" onClick={() => !savingDebt && setDebtSheetOpen(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleSaveDebt}>
              <div className="section-heading">
                <span>
                  {editingDebt ? '✏️ Sửa khoản Nợ / Trả góp' : '+ Thêm khoản Nợ / Trả góp'}
                </span>
                <button type="button" onClick={() => setDebtSheetOpen(false)}>✕</button>
              </div>

              <div>
                <label className="field-label">Loại khoản</label>
                <select
                  className="select-input"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as typeof kind)}
                >
                  <option value="INSTALLMENT">Khoản Trả góp (Tự giữ tiền mỗi tháng)</option>
                  <option value="BORROW">Nợ phải trả (Đi vay)</option>
                  <option value="LEND">Nợ phải thu (Cho vay)</option>
                </select>
              </div>

              <div>
                <label className="field-label">
                  {kind === 'INSTALLMENT' ? 'Tên món trả góp' : 'Tên người vay / chủ nợ'}
                </label>
                <input
                  id="debt-title-input"
                  className="text-input"
                  type="text"
                  placeholder={kind === 'INSTALLMENT' ? 'VD: iPhone 16, Xe máy' : 'VD: Anh Tuấn, Minh'}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: editingDebt ? '1fr 1fr' : '1fr',
                  gap: 8,
                }}
              >
                <div>
                  <label className="field-label">Tổng số tiền gốc (VND)</label>
                  <MoneyInput
                    id="debt-total-input"
                    placeholder="VD: 15,000,000"
                    value={totalStr}
                    onValueChange={setTotalStr}
                    style={{ fontSize: 15, fontWeight: 700 }}
                    required
                  />
                </div>
                {editingDebt && (
                  <div>
                    <label className="field-label">Số tiền còn lại (VND)</label>
                    <MoneyInput
                      id="debt-remaining-input"
                      placeholder="VD: 5,000,000"
                      value={remainingStr}
                      onValueChange={setRemainingStr}
                      style={{ fontSize: 15, fontWeight: 700 }}
                    />
                  </div>
                )}
              </div>

              {kind === 'INSTALLMENT' ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                  <div>
                    <label className="field-label">Tổng số kỳ</label>
                    <input
                      className="text-input num"
                      type="number"
                      min={1}
                      max={60}
                      value={monthsStr}
                      onChange={(e) => setMonthsStr(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="field-label">Đã đóng (kỳ)</label>
                    <input
                      className="text-input num"
                      type="number"
                      min={0}
                      max={60}
                      value={paidMonthsStr}
                      onChange={(e) => setPaidMonthsStr(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="field-label">Ngày đóng/th</label>
                    <input
                      className="text-input num"
                      type="number"
                      min={1}
                      max={31}
                      value={dueDayStr}
                      onChange={(e) => setDueDayStr(e.target.value)}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="field-label">Ngày hẹn trả (tùy chọn)</label>
                  <input
                    className="text-input"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </div>
              )}

              {editingDebt && (
                <div>
                  <label className="field-label">Trạng thái</label>
                  <select
                    className="select-input"
                    value={debtStatus}
                    onChange={(e) => setDebtStatus(e.target.value as 'OPEN' | 'SETTLED')}
                  >
                    <option value="OPEN">Đang mở (Còn nợ / Đang trả góp)</option>
                    <option value="SETTLED">Đã tất toán xong ✓</option>
                  </select>
                </div>
              )}

              <div>
                <label className="field-label">Ghi chú</label>
                <input
                  className="text-input"
                  type="text"
                  placeholder="Ghi chú (tùy chọn)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: editingDebt ? 'auto 1fr' : '1fr',
                  gap: 8,
                }}
              >
                {editingDebt && (
                  <button
                    type="button"
                    className="secondary-btn"
                    style={{ color: 'var(--coral-700)', borderColor: 'var(--coral-700)' }}
                    disabled={savingDebt}
                    onClick={() => void handleDeleteDebt(editingDebt)}
                  >
                    <Trash2 size={14} /> Xóa
                  </button>
                )}
                <button type="submit" className="primary-btn" disabled={savingDebt}>
                  {savingDebt ? 'Đang lưu...' : editingDebt ? 'Lưu thay đổi' : 'Lưu vào Sổ Nợ'}
                </button>
              </div>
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
              <MoneyInput
                value={payAmountStr}
                onValueChange={setPayAmountStr}
                style={{ fontSize: 17, fontWeight: 700 }}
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
                Chiều tài khoản chính được ghi là <strong>Khoản chi (Trả nợ thẻ tín dụng)</strong>; chiều thẻ tín dụng được <strong>cộng lại hạn mức (⇄ không tính Thu nhập)</strong>.
              </p>
              <MoneyInput
                value={payAmountStr}
                onValueChange={setPayAmountStr}
                style={{ fontSize: 17, fontWeight: 700 }}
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
