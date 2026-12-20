import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { MoneyInput, formatMoneyCommas } from '../components/MoneyInput.tsx';
import { apiFetch, formatVnd } from '../lib/api.ts';
import type {
  AutoRule,
  Category,
  Commitment,
  Workspace,
} from '../types.ts';

interface PlanningAndSinkingFundsPageProps {
  workspace: Workspace;
  commitments: Commitment[];
  categories: Category[];
  autoRules: AutoRule[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const PlanningAndSinkingFundsPage: React.FC<PlanningAndSinkingFundsPageProps> = ({
  workspace,
  commitments,
  categories,
  autoRules,
  onRefresh,
  onNotify,
}) => {
  const [incomeStr, setIncomeStr] = useState(String(workspace.monthly_income_vnd));

  // New Sinking Fund / Fixed Commitment form
  const [kind, setKind] = useState<'SINKING_FUND' | 'FIXED_BILL' | 'FIXED_SAVING'>('SINKING_FUND');
  const [fundName, setFundName] = useState('');
  const [targetStr, setTargetStr] = useState('');
  const [monthsStr, setMonthsStr] = useState('6');

  const wsCommitments = commitments.filter((c) => c.workspace_id === workspace.id);
  const wsExpenseCategories = categories.filter(
    (c) => c.workspace_id === workspace.id && c.kind === 'EXPENSE'
  );
  const wsRules = autoRules.filter((r) => r.workspace_id === workspace.id);

  const handleSaveIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number.parseInt(incomeStr.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(val) || val < 0) return;

    try {
      await apiFetch(`/api/finance/workspaces/${workspace.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ monthlyIncomeVnd: val }),
      });
      await onRefresh();
      onNotify(`Đã cập nhật thu nhập tháng: ${formatVnd(val)}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu thu nhập.');
    }
  };

  const handleCreateCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number.parseInt(targetStr.replace(/[^\d]/g, ''), 10);
    const months = Number.parseInt(monthsStr, 10) || 1;
    if (!fundName.trim() || !Number.isFinite(target) || target <= 0) {
      onNotify('Vui lòng nhập tên quỹ và số tiền hợp lệ.');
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
      await onRefresh();
      onNotify(`Đã thêm "${fundName.trim()}" — tự trích ${formatVnd(slice)}/tháng khỏi Safe-to-Spend.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tạo quỹ.');
    }
  };

  const handleDeleteCommitment = async (id: string) => {
    try {
      await apiFetch(`/api/finance/commitments/${id}`, { method: 'DELETE' });
      await onRefresh();
      onNotify('Đã xóa khoản trích cố định.');
    } catch {
      onNotify('Không thể xóa.');
    }
  };

  const handleBudgetUpdate = async (catId: string, rawVal: string) => {
    const val = Number.parseInt(rawVal.replace(/[^\d]/g, ''), 10);
    if (!Number.isFinite(val) || val < 0) return;
    try {
      await apiFetch(`/api/finance/categories/${catId}`, {
        method: 'PATCH',
        body: JSON.stringify({ monthlyBudgetVnd: val }),
      });
      await onRefresh();
      onNotify('Đã cập nhật mức trần cảnh báo Burn Rate.');
    } catch {
      onNotify('Lỗi cập nhật trần hạng mục.');
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    try {
      await apiFetch(`/api/finance/rules/${ruleId}`, { method: 'DELETE' });
      await onRefresh();
      onNotify('Đã xóa quy tắc tự học.');
    } catch {
      onNotify('Không thể xóa quy tắc.');
    }
  };

  return (
    <>
      <div className="page-title-row">
        <div>
          <h1 className="page-h1">Quỹ chìm & Phòng thủ chủ động</h1>
          <p className="page-subtitle">
            Khóa tiền tiết kiệm, hóa đơn và quỹ chìm ngay đầu tháng trước khi tiêu
          </p>
        </div>
      </div>

      {/* Monthly Income */}
      <section className="surface-card">
        <div className="section-heading">
          <span>Thu nhập chuẩn mỗi tháng ({workspace.name})</span>
        </div>
        <form style={{ display: 'flex', gap: 8 }} onSubmit={handleSaveIncome}>
          <MoneyInput
            id="monthly-income-input"
            placeholder="VD: 22,000,000"
            value={incomeStr}
            onValueChange={setIncomeStr}
            style={{ fontWeight: 700 }}
          />
          <button id="save-income-btn" type="submit" className="primary-btn">
            Lưu
          </button>
        </form>
      </section>

      {/* Sinking Funds, Fixed Savings & Fixed Bills */}
      <section className="surface-card">
        <div className="section-heading">
          <span>Quỹ chìm (Sinking Funds) & Khoản cố định</span>
        </div>
        <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          Các khoản bảo dưỡng xe, đóng thuế, đám cưới, tiền nhà được chia nhỏ và trừ ảo ngay khỏi
          Safe-to-Spend để cuối năm không bao giờ bị "thủng ví":
        </p>

        <div className="tx-list" style={{ marginBottom: 14 }}>
          {wsCommitments.map((c) => {
            const pct =
              c.target_amount_vnd > 0
                ? Math.min(100, Math.round((c.accumulated_vnd / c.target_amount_vnd) * 100))
                : 100;
            const kindLabel =
              c.kind === 'SINKING_FUND'
                ? 'Quỹ chìm'
                : c.kind === 'FIXED_SAVING'
                  ? 'Tiết kiệm cố định'
                  : 'Hóa đơn cố định';
            return (
              <div key={c.id} className="tx-item" style={{ flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                  <div>
                    <div className="tx-title">{c.name}</div>
                    <div className="tx-sub">
                      <span className="tx-badge">{kindLabel}</span>
                      <span>
                        Trừ ảo: <strong className="num">{formatVnd(c.monthly_slice_vnd)}/tháng</strong>
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="tx-badge"
                    onClick={() => void handleDeleteCommitment(c.id)}
                    aria-label="Xóa quỹ"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                {c.kind === 'SINKING_FUND' && (
                  <div style={{ width: '100%' }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 11.5,
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      <span>Đã tích lũy: {formatVnd(c.accumulated_vnd)}</span>
                      <span>Mục tiêu: {formatVnd(c.target_amount_vnd)} ({pct}%)</span>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Add new Sinking Fund / Bill */}
        <form
          className="form-stack"
          style={{
            paddingTop: 12,
            borderTop: '1px solid var(--hairline)',
          }}
          onSubmit={handleCreateCommitment}
        >
          <div style={{ fontWeight: 600, fontSize: 13 }}>+ Thêm Quỹ chìm / Hóa đơn cố định mới</div>
          <select
            id="commitment-kind-select"
            className="select-input"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="SINKING_FUND">Quỹ chìm chia nhỏ theo tháng (Bảo dưỡng xe, Tết, Thuế...)</option>
            <option value="FIXED_BILL">Hóa đơn cố định hàng tháng (Tiền nhà, Học phí, Internet...)</option>
            <option value="FIXED_SAVING">Tiết kiệm cố định đầu tháng</option>
          </select>

          <input
            id="commitment-name-input"
            className="text-input"
            type="text"
            placeholder="Tên khoản (VD: Đổi lốp xe & Bảo dưỡng định kỳ)"
            value={fundName}
            onChange={(e) => setFundName(e.target.value)}
            required
          />

          <div style={{ display: 'grid', gridTemplateColumns: kind === 'SINKING_FUND' ? '2fr 1fr' : '1fr', gap: 8 }}>
            <MoneyInput
              id="commitment-amount-input"
              placeholder={kind === 'SINKING_FUND' ? 'Tổng số tiền (VD: 12,000,000)' : 'Mỗi tháng (VD: 4,500,000)'}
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

          <button id="add-commitment-btn" type="submit" className="secondary-btn">
            <Plus size={15} />
            Thêm vào công thức bảo vệ Safe-to-Spend
          </button>
        </form>
      </section>

      {/* Burn Rate Category Ceilings */}
      <section className="surface-card">
        <div className="section-heading">
          <span>Trần cảnh báo tốc độ đốt tiền (Burn Rate)</span>
        </div>
        <p style={{ margin: '0 0 10px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          Nếu tốc độ tiêu vượt quá tiến độ ngày trong tháng (VD mùng 10 đã tiêu 60%), app sẽ lập tức
          báo động ở màn hình chính:
        </p>
        <div className="form-stack">
          {wsExpenseCategories.map((cat) => (
            <div
              key={cat.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span style={{ fontSize: 13.5, fontWeight: 500, flex: 1 }}>{cat.name}</span>
              <input
                className="text-input num"
                style={{ width: 155, padding: '7px 10px', textAlign: 'right' }}
                type="text"
                inputMode="numeric"
                defaultValue={formatMoneyCommas(cat.monthly_budget_vnd)}
                onChange={(e) => {
                  e.target.value = formatMoneyCommas(e.target.value);
                }}
                onBlur={(e) => void handleBudgetUpdate(cat.id, e.target.value)}
              />
            </div>
          ))}
        </div>
      </section>

      {/* Personal Auto-Rules Learned */}
      <section className="surface-card">
        <div className="section-heading">
          <span>Quy tắc phân loại tự học (Personal Auto-Rules)</span>
          <span className="tx-badge">{wsRules.length} luật</span>
        </div>
        {wsRules.length === 0 ? (
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            Chưa có quy tắc riêng. Khi bạn chốt thẻ trong màn hình <strong>Chốt 60s</strong>, app sẽ
            tự học tên người nhận / từ khóa để tự phân loại từ lần thứ 2!
          </p>
        ) : (
          <div className="tx-list">
            {wsRules.map((r) => (
              <div key={r.id} className="tx-item">
                <div className="tx-main">
                  <div className="tx-title">
                    {r.pattern_keyword || `STK: ${r.counterparty_account}`} &rarr; {r.category_name}
                  </div>
                  <div className="tx-sub">Đã tự khớp {r.hit_count} lần</div>
                </div>
                <button
                  type="button"
                  className="tx-badge"
                  onClick={() => void handleDeleteRule(r.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
};
