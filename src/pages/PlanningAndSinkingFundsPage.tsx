import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { MoneyInput } from '../components/MoneyInput.tsx';
import { apiFetch, formatVnd } from '../lib/api.ts';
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

const CAT_EMOJI: Record<string, string> = {
  food: '🍜',
  coffee: '☕',
  transport: '⛽',
  housing: '🏠',
  groceries: '🛒',
  shopping: '🛍️',
  health: '💊',
  subscriptions: '📺',
  social: '🎁',
  petty_cash: '🪙',
  other_expense: '🧾',
  biz_ops: '📦',
  biz_ads: '📣',
};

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

  // Inline edit for a single category limit (eliminates wall of open inputs!)
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [editCatBudget, setEditCatBudget] = useState('');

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

  const handleSaveCategoryBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat) return;
    const val = Number.parseInt(editCatBudget.replace(/[^\d]/g, ''), 10) || 0;
    try {
      await apiFetch(`/api/finance/categories/${editingCat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ monthlyBudgetVnd: val }),
      });
      setEditingCat(null);
      await onRefresh();
      onNotify(`Đã lưu hạn mức ${editingCat.name}: ${formatVnd(val)}/tháng.`);
    } catch {
      onNotify('Lỗi cập nhật hạn mức.');
    }
  };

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
          🎯 Hạn mức chi ({wsExpenseCategories.length})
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

      {/* Sub-tab 1: Clean Category Limits List */}
      {subTab === 'LIMITS' && (
        <section className="surface-card" style={{ marginBottom: 0 }}>
          <div className="section-heading" style={{ marginBottom: 6 }}>
            <span>Hạn mức từng hạng mục</span>
            <span style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>Chạm để đặt mức trần</span>
          </div>

          <div className="tx-list">
            {wsExpenseCategories.map((cat) => {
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <div className="tx-avatar">{CAT_EMOJI[cat.slug] ?? '🧾'}</div>
                      <div style={{ minWidth: 0 }}>
                        <div className="tx-title">{cat.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }} className="num">
                          {cat.monthly_budget_vnd > 0
                            ? `Trần: ${formatVnd(cat.monthly_budget_vnd)}/tháng`
                            : 'Chưa đặt hạn mức'}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ height: 30, padding: '0 10px', fontSize: 12, flexShrink: 0 }}
                      onClick={() => {
                        setEditingCat(cat);
                        setEditCatBudget(
                          cat.monthly_budget_vnd > 0 ? String(cat.monthly_budget_vnd) : ''
                        );
                      }}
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

      {/* Bottom Sheet: Edit Category Limit */}
      {editingCat && (
        <div className="modal-backdrop" onClick={() => setEditingCat(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleSaveCategoryBudget}>
              <div className="section-heading">
                <span>
                  {CAT_EMOJI[editingCat.slug] ?? '🧾'} Hạn mức {editingCat.name}
                </span>
                <button type="button" onClick={() => setEditingCat(null)}>
                  ✕
                </button>
              </div>
              <label style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                Số tiền tối đa mỗi tháng (để trống hoặc 0 để tắt cảnh báo)
              </label>
              <MoneyInput
                id="edit-cat-budget-input"
                placeholder="VD: 3,000,000"
                value={editCatBudget}
                onValueChange={setEditCatBudget}
                autoFocus
              />
              <button type="submit" className="primary-btn">
                Lưu hạn mức
              </button>
            </form>
          </div>
        </div>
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
