import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { CategoryManagerSheet } from '../components/CategoryManagerSheet.tsx';
import { MoneyInput } from '../components/MoneyInput.tsx';
import { apiFetch, formatVnd } from '../lib/api.ts';
import { resolveCategoryEmoji } from '../lib/categoryIcons.ts';
import type {
  AutoRule,
  Category,
  Commitment,
  SafeToSpendSummary,
  Workspace,
} from '../types.ts';

interface PlanningAndSinkingFundsPageProps {
  workspace: Workspace;
  summary: SafeToSpendSummary | null;
  commitments: Commitment[];
  categories: Category[];
  autoRules: AutoRule[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const PlanningAndSinkingFundsPage: React.FC<PlanningAndSinkingFundsPageProps> = ({
  workspace,
  summary,
  commitments,
  categories,
  autoRules,
  onRefresh,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'LIMITS' | 'FUNDS'>('LIMITS');
  const [catKindFilter, setCatKindFilter] = useState<'EXPENSE' | 'INCOME'>('EXPENSE');

  // Full Category Create / Edit / Delete modal state
  const [categoryModal, setCategoryModal] = useState<{
    open: boolean;
    category: Category | null;
  }>({ open: false, category: null });

  // Clean bottom sheet for adding a Fixed Bill / Sinking Fund
  const [showAddFund, setShowAddFund] = useState(false);
  const [kind, setKind] = useState<'FIXED_BILL' | 'SINKING_FUND' | 'FIXED_SAVING'>('FIXED_BILL');
  const [fundName, setFundName] = useState('');
  const [targetStr, setTargetStr] = useState('');
  const [monthsStr, setMonthsStr] = useState('6');

  // Collapsible auto-rules accordion (closed by default so tab stays airy!)
  const [rulesOpen, setRulesOpen] = useState(false);

  const wsCommitments = commitments.filter((c) => c.workspace_id === workspace.id);
  const wsExpenseCategories = categories.filter(
    (c) => c.workspace_id === workspace.id && c.kind === 'EXPENSE'
  );
  const wsIncomeCategories = categories.filter(
    (c) => c.workspace_id === workspace.id && c.kind === 'INCOME'
  );
  const visibleCategories =
    catKindFilter === 'EXPENSE' ? wsExpenseCategories : wsIncomeCategories;
  const wsRules = autoRules.filter((r) => r.workspace_id === workspace.id);

  const totalBudgetVnd = wsExpenseCategories.reduce(
    (acc, c) => acc + (c.monthly_budget_vnd || 0),
    0
  );
  const totalFixedMonthlyVnd = wsCommitments.reduce(
    (acc, c) => acc + (c.monthly_slice_vnd || 0),
    0
  );

  // Map burn-rate alerts by categoryId so we show actual % used cleanly when available
  const alertByCatId = new Map(
    (summary?.burnRateAlerts ?? []).map((a) => [a.categoryId, a])
  );

  const handleCreateCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number.parseInt(targetStr.replace(/[^\d]/g, ''), 10);
    const months = Number.parseInt(monthsStr, 10) || 1;
    if (!fundName.trim() || !Number.isFinite(target) || target <= 0) {
      onNotify('Vui lòng nhập tên khoản và số tiền hợp lệ.');
      return;
    }

    const slice = kind === 'SINKING_FUND' ? Math.round(target / Math.max(1, months)) : target;

    try {
      await apiFetch('/api/finance/commitments', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: workspace.id,
          kind,
          name: fundName.trim(),
          targetAmountVnd: target,
          monthlySliceVnd: slice,
          monthsToGoal: months,
        }),
      });
      setFundName('');
      setTargetStr('');
      setShowAddFund(false);
      await onRefresh();
      onNotify(`Đã thêm "${fundName.trim()}" (${formatVnd(slice)}/tháng).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tạo khoản mới.');
    }
  };

  const handleDeleteCommitment = async (id: string) => {
    try {
      await apiFetch(`/api/finance/commitments/${id}`, { method: 'DELETE' });
      await onRefresh();
      onNotify('Đã xóa khoản cố định.');
    } catch {
      onNotify('Không thể xóa.');
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    try {
      await apiFetch(`/api/finance/rules/${ruleId}`, { method: 'DELETE' });
      await onRefresh();
      onNotify('Đã xóa quy tắc tự nhớ.');
    } catch {
      onNotify('Không thể xóa quy tắc.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Clean Summary Banner */}
      <section
        className="surface-card"
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 10,
          marginBottom: 0,
        }}
      >
        <div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>Tổng hạn mức tháng</div>
          <div className="num" style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>
            {formatVnd(totalBudgetVnd)}
          </div>
        </div>
        <div style={{ borderLeft: '1px solid var(--hairline)', paddingLeft: 12 }}>
          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>Khoản cố định / Quỹ</div>
          <div
            className="num"
            style={{ fontSize: 16, fontWeight: 800, color: 'var(--brand-orange)', marginTop: 2 }}
          >
            {formatVnd(totalFixedMonthlyVnd)}
            <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--ink-secondary)' }}>/tháng</span>
          </div>
        </div>
      </section>

      {/* Clean 2-Tab Switcher (Zero scrolling overload!) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 6,
          background: 'var(--bg-surface)',
          padding: 4,
          borderRadius: 12,
          border: '1px solid var(--hairline)',
        }}
      >
        <button
          id="budget-subtab-limits"
          type="button"
          className={subTab === 'LIMITS' ? 'primary-btn' : 'secondary-btn'}
          style={{ height: 36, borderRadius: 9, fontSize: 13 }}
          onClick={() => setSubTab('LIMITS')}
        >
          🗂️ Danh mục &amp; Trần ({wsExpenseCategories.length + wsIncomeCategories.length})
        </button>
        <button
          id="budget-subtab-funds"
          type="button"
          className={subTab === 'FUNDS' ? 'primary-btn' : 'secondary-btn'}
          style={{ height: 36, borderRadius: 9, fontSize: 13 }}
          onClick={() => setSubTab('FUNDS')}
        >
          🏦 Hóa đơn &amp; Quỹ ({wsCommitments.length})
        </button>
      </div>

      {/* Sub-tab 1: Full Category Management (Create, Edit Name/Icon/Color/Budget, Delete) */}
      {subTab === 'LIMITS' && (
        <section className="surface-card" style={{ marginBottom: 0 }}>
          <div className="section-heading" style={{ marginBottom: 10 }}>
            <span>Quản lý Danh mục &amp; Hạn mức</span>
            <button
              id="open-add-category-btn"
              type="button"
              className="primary-btn"
              style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
              onClick={() => setCategoryModal({ open: true, category: null })}
            >
              <Plus size={14} /> Thêm danh mục
            </button>
          </div>

          {/* Switch between Expense categories & Income categories */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
              background: 'var(--bg-subtle)',
              padding: 4,
              borderRadius: 10,
              marginBottom: 10,
            }}
          >
            <button
              id="cat-filter-expense-btn"
              type="button"
              className={catKindFilter === 'EXPENSE' ? 'primary-btn' : 'secondary-btn'}
              style={{ height: 32, fontSize: 12.5, borderRadius: 8 }}
              onClick={() => setCatKindFilter('EXPENSE')}
            >
              Khoản Chi ({wsExpenseCategories.length})
            </button>
            <button
              id="cat-filter-income-btn"
              type="button"
              className={catKindFilter === 'INCOME' ? 'primary-btn' : 'secondary-btn'}
              style={{
                height: 32,
                fontSize: 12.5,
                borderRadius: 8,
                ...(catKindFilter === 'INCOME' ? { background: 'var(--brand-teal)' } : {}),
              }}
              onClick={() => setCatKindFilter('INCOME')}
            >
              Khoản Thu ({wsIncomeCategories.length})
            </button>
          </div>

          <div className="tx-list">
            {visibleCategories.map((cat) => {
              const alert = alertByCatId.get(cat.id);
              const pct = alert ? Math.min(100, alert.spentPercent) : 0;
              return (
                <div key={cat.id} className="tx-item" style={{ flexDirection: 'column', gap: 6 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      width: '100%',
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        minWidth: 0,
                        cursor: 'pointer',
                        flex: 1,
                      }}
                      onClick={() => setCategoryModal({ open: true, category: cat })}
                    >
                      <div
                        className="tx-avatar"
                        style={{
                          border: `1.5px solid ${cat.color || 'var(--hairline)'}`,
                        }}
                      >
                        {resolveCategoryEmoji(cat.icon, cat.slug)}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          className="tx-title"
                          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                        >
                          <span>{cat.name}</span>
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              background: cat.color || '#EE4D2D',
                              display: 'inline-block',
                              flexShrink: 0,
                            }}
                          />
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }} className="num">
                          {cat.kind === 'EXPENSE'
                            ? cat.monthly_budget_vnd > 0
                              ? `Trần: ${formatVnd(cat.monthly_budget_vnd)}/tháng`
                              : 'Chưa đặt hạn mức • Chạm để sửa'
                            : 'Danh mục khoản thu • Chạm để sửa'}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ height: 30, padding: '0 10px', fontSize: 12, flexShrink: 0 }}
                      onClick={() => setCategoryModal({ open: true, category: cat })}
                    >
                      <Pencil size={12} /> Sửa
                    </button>
                  </div>

                  {alert && (
                    <div style={{ width: '100%' }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 11.5,
                          color:
                            alert.severity === 'OVER'
                              ? 'var(--coral-700)'
                              : 'var(--amber-700)',
                          fontWeight: 600,
                          marginBottom: 3,
                        }}
                      >
                        <span>Đã chi: {formatVnd(alert.spentVnd)}</span>
                        <span>{alert.spentPercent}% hạn mức</span>
                      </div>
                      <div className="progress-track" style={{ height: 5 }}>
                        <div
                          className="progress-fill"
                          style={{
                            width: `${pct}%`,
                            background:
                              alert.severity === 'OVER'
                                ? 'var(--coral-700)'
                                : 'var(--brand-orange)',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Sub-tab 2: Clean Fixed Bills & Sinking Funds List */}
      {subTab === 'FUNDS' && (
        <section className="surface-card" style={{ marginBottom: 0 }}>
          <div className="section-heading" style={{ marginBottom: 8 }}>
            <span>Hóa đơn cố định &amp; Quỹ tiết kiệm</span>
            <button
              id="open-add-commitment-btn"
              type="button"
              className="primary-btn"
              style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
              onClick={() => setShowAddFund(true)}
            >
              <Plus size={14} /> Thêm
            </button>
          </div>

          {wsCommitments.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '24px 12px',
                fontSize: 13,
                color: 'var(--ink-secondary)',
              }}
            >
              Chưa có hóa đơn cố định hay quỹ tiết kiệm nào. Bấm <strong>+ Thêm</strong> để tạo!
            </div>
          ) : (
            <div className="tx-list">
              {wsCommitments.map((c) => {
                const kindLabel =
                  c.kind === 'SINKING_FUND'
                    ? 'Quỹ tích lũy'
                    : c.kind === 'FIXED_SAVING'
                      ? 'Tiết kiệm'
                      : 'Hóa đơn';
                const kindEmoji =
                  c.kind === 'SINKING_FUND' ? '🎯' : c.kind === 'FIXED_SAVING' ? '🐷' : '📄';
                return (
                  <div key={c.id} className="tx-item">
                    <div className="tx-avatar">{kindEmoji}</div>
                    <div className="tx-main">
                      <div className="tx-title">{c.name}</div>
                      <div className="tx-sub">
                        <span className="tx-badge">{kindLabel}</span>
                        <span className="num" style={{ fontWeight: 700, color: 'var(--ink-primary)' }}>
                          {formatVnd(c.monthly_slice_vnd)}/tháng
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="tx-badge"
                      onClick={() => void handleDeleteCommitment(c.id)}
                      aria-label="Xóa khoản cố định"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Collapsible Auto-Rules Accordion (Hidden until tapped — zero clutter!) */}
      <section className="surface-card" style={{ marginBottom: 0, padding: '10px 14px' }}>
        <button
          type="button"
          onClick={() => setRulesOpen((v) => !v)}
          style={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontWeight: 700,
            fontSize: 13,
          }}
        >
          <span>🤖 Quy tắc tự phân loại đã học ({wsRules.length})</span>
          {rulesOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {rulesOpen && (
          <div style={{ marginTop: 10 }}>
            {wsRules.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                Chưa có quy tắc nào — khi bạn gán hạng mục trong Duyệt nhanh, app sẽ tự nhớ!
              </div>
            ) : (
              <div className="tx-list">
                {wsRules.map((r) => (
                  <div key={r.id} className="tx-item">
                    <div className="tx-main">
                      <div className="tx-title">
                        {r.pattern_keyword ? `"${r.pattern_keyword}"` : r.counterparty_account}
                      </div>
                      <div className="tx-sub">
                        <span>→ {r.category_name}</span>
                        <span>•</span>
                        <span>{r.hit_count} lần</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="tx-badge"
                      onClick={() => void handleDeleteRule(r.id)}
                      aria-label="Xóa quy tắc"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Bottom Sheet: Create / Edit / Delete Category */}
      {categoryModal.open && (
        <CategoryManagerSheet
          workspaceId={workspace.id}
          initialCategory={categoryModal.category}
          defaultKind={catKindFilter}
          canDelete={
            categoryModal.category
              ? (categoryModal.category.kind === 'EXPENSE'
                  ? wsExpenseCategories.length
                  : wsIncomeCategories.length) > 1
              : false
          }
          onClose={() => setCategoryModal({ open: false, category: null })}
          onSaved={async () => {
            await onRefresh();
          }}
          onNotify={onNotify}
        />
      )}

      {/* Bottom Sheet: Add Fixed Bill / Sinking Fund */}
      {showAddFund && (
        <div className="modal-backdrop" onClick={() => setShowAddFund(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleCreateCommitment}>
              <div className="section-heading">
                <span>+ Thêm khoản cố định / Quỹ</span>
                <button type="button" onClick={() => setShowAddFund(false)}>
                  ✕
                </button>
              </div>
              <select
                className="select-input"
                value={kind}
                onChange={(e) =>
                  setKind(e.target.value as 'FIXED_BILL' | 'SINKING_FUND' | 'FIXED_SAVING')
                }
              >
                <option value="FIXED_BILL">📄 Hóa đơn cố định hàng tháng (Tiền nhà, Wifi...)</option>
                <option value="FIXED_SAVING">🐷 Tiết kiệm định kỳ hàng tháng</option>
                <option value="SINKING_FUND">🎯 Quỹ tích lũy mục tiêu (Du lịch, Bảo dưỡng xe...)</option>
              </select>
              <input
                id="commitment-name-input"
                className="text-input"
                type="text"
                placeholder="Tên khoản (VD: Tiền trọ, Điện nước, Du lịch)"
                value={fundName}
                onChange={(e) => setFundName(e.target.value)}
                required
              />
              <div style={{ display: 'grid', gridTemplateColumns: kind === 'SINKING_FUND' ? '2fr 1fr' : '1fr', gap: 8 }}>
                <MoneyInput
                  id="commitment-amount-input"
                  placeholder={kind === 'SINKING_FUND' ? 'Tổng mục tiêu (VD: 12,000,000)' : 'Mỗi tháng (VD: 4,500,000)'}
                  value={targetStr}
                  onValueChange={setTargetStr}
                  required
                />
                {kind === 'SINKING_FUND' && (
                  <input
                    id="commitment-months-input"
                    className="text-input num"
                    type="number"
                    min={1}
                    max={60}
                    placeholder="Số tháng"
                    value={monthsStr}
                    onChange={(e) => setMonthsStr(e.target.value)}
                  />
                )}
              </div>
              <button id="add-commitment-btn" type="submit" className="primary-btn">
                Lưu khoản này
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
