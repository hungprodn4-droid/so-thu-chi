import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  CATEGORY_COLOR_OPTIONS,
  CATEGORY_EMOJI_OPTIONS,
  resolveCategoryEmoji,
} from '../lib/categoryIcons.ts';
import { apiFetch, formatVnd } from '../lib/api.ts';
import type { Category } from '../types.ts';
import { MoneyInput } from './MoneyInput.tsx';

interface CategoryManagerSheetProps {
  workspaceId: string;
  initialCategory?: Category | null;
  defaultKind?: 'EXPENSE' | 'INCOME';
  canDelete?: boolean;
  onClose: () => void;
  onSaved: (saved?: Category) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const CategoryManagerSheet: React.FC<CategoryManagerSheetProps> = ({
  workspaceId,
  initialCategory,
  defaultKind = 'EXPENSE',
  canDelete = true,
  onClose,
  onSaved,
  onNotify,
}) => {
  const isEdit = Boolean(initialCategory);
  const [kind, setKind] = useState<'EXPENSE' | 'INCOME'>(
    initialCategory?.kind ?? defaultKind
  );
  const [name, setName] = useState(initialCategory?.name ?? '');
  const [emoji, setEmoji] = useState(
    initialCategory
      ? resolveCategoryEmoji(initialCategory.icon, initialCategory.slug)
      : defaultKind === 'INCOME'
        ? '💰'
        : '🍜'
  );
  const [color, setColor] = useState(
    initialCategory?.color || (defaultKind === 'INCOME' ? '#00A88F' : '#EE4D2D')
  );
  const [budgetStr, setBudgetStr] = useState(
    initialCategory && initialCategory.monthly_budget_vnd > 0
      ? String(initialCategory.monthly_budget_vnd)
      : ''
  );
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      onNotify('Vui lòng nhập tên danh mục.');
      return;
    }

    const budgetVal =
      kind === 'EXPENSE'
        ? Number.parseInt(budgetStr.replace(/[^\d]/g, ''), 10) || 0
        : 0;

    setSaving(true);
    try {
      if (isEdit && initialCategory) {
        const res = await apiFetch<{ category: Category }>(
          `/api/finance/categories/${initialCategory.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              name: cleanName,
              kind,
              icon: emoji.trim() || '🧾',
              color,
              monthlyBudgetVnd: budgetVal,
            }),
          }
        );
        await onSaved(res.category);
        onNotify(
          budgetVal > 0
            ? `Đã lưu danh mục "${cleanName}" (Trần: ${formatVnd(budgetVal)}/tháng)!`
            : `Đã lưu danh mục "${cleanName}"!`
        );
        onClose();
      } else {
        const res = await apiFetch<{ category: Category }>('/api/finance/categories', {
          method: 'POST',
          body: JSON.stringify({
            workspaceId,
            name: cleanName,
            kind,
            icon: emoji.trim() || '🧾',
            color,
            monthlyBudgetVnd: budgetVal,
          }),
        });
        await onSaved(res.category);
        onNotify(`Đã tạo danh mục mới "${cleanName}"!`);
        onClose();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu danh mục.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initialCategory) return;
    if (
      !window.confirm(
        `Xóa danh mục "${initialCategory.name}"? (Các giao dịch cũ vẫn được giữ nguyên số tiền.)`
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/finance/categories/${initialCategory.id}`, {
        method: 'DELETE',
      });
      await onSaved();
      onNotify(`Đã xóa danh mục "${initialCategory.name}".`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa danh mục.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ zIndex: 75 }}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <form className="form-stack" onSubmit={handleSave}>
          <div className="section-heading">
            <span>{isEdit ? `✏️ Sửa danh mục` : `➕ Tạo danh mục mới`}</span>
            <button
              type="button"
              onClick={onClose}
              style={{ fontSize: 12, color: 'var(--ink-secondary)' }}
            >
              Đóng ✕
            </button>
          </div>

          {/* Kind Toggle */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <button
              type="button"
              className={kind === 'EXPENSE' ? 'primary-btn' : 'secondary-btn'}
              style={{ height: 36, fontSize: 13 }}
              onClick={() => setKind('EXPENSE')}
            >
              Danh mục Chi (-)
            </button>
            <button
              type="button"
              className={kind === 'INCOME' ? 'primary-btn' : 'secondary-btn'}
              style={{
                height: 36,
                fontSize: 13,
                ...(kind === 'INCOME' ? { background: 'var(--brand-teal)' } : {}),
              }}
              onClick={() => setKind('INCOME')}
            >
              Danh mục Thu (+)
            </button>
          </div>

          {/* Emoji + Name Row */}
          <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 8 }}>
            <input
              className="text-input"
              type="text"
              value={emoji}
              onChange={(e) => setEmoji(e.target.value)}
              maxLength={4}
              aria-label="Biểu tượng"
              style={{ textAlign: 'center', fontSize: 22, padding: 0 }}
            />
            <input
              id="cat-manager-name-input"
              className="text-input"
              type="text"
              placeholder="Tên danh mục (VD: Trà sữa, Thể thao, Thú cưng...)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
            />
          </div>

          {/* Quick 1-Tap Emoji Palette */}
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 5 }}>
              Chọn nhanh biểu tượng:
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(8, 1fr)',
                gap: 5,
              }}
            >
              {CATEGORY_EMOJI_OPTIONS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setEmoji(em)}
                  style={{
                    height: 34,
                    borderRadius: 8,
                    fontSize: 18,
                    border:
                      emoji === em
                        ? '1.5px solid var(--brand-orange)'
                        : '1px solid var(--hairline)',
                    background: emoji === em ? 'var(--brand-orange-soft)' : 'var(--bg-subtle)',
                  }}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>

          {/* Chart Color Swatches */}
          <div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 5 }}>
              Màu hiển thị trên biểu đồ:
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {CATEGORY_COLOR_OPTIONS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Màu ${c}`}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    background: c,
                    border: color === c ? '3px solid var(--ink-primary)' : '2px solid transparent',
                  }}
                />
              ))}
            </div>
          </div>

          {/* Optional Monthly Limit for Expense Categories */}
          {kind === 'EXPENSE' && (
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginBottom: 4 }}>
                Hạn mức tối đa mỗi tháng (để trống nếu không giới hạn):
              </div>
              <MoneyInput
                placeholder="VD: 1,500,000"
                value={budgetStr}
                onValueChange={setBudgetStr}
              />
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            {isEdit && canDelete && (
              <button
                type="button"
                className="secondary-btn"
                disabled={saving}
                onClick={() => void handleDelete()}
                style={{ color: 'var(--coral-700)', flexShrink: 0 }}
              >
                <Trash2 size={14} /> Xóa
              </button>
            )}
            <button
              type="submit"
              className="primary-btn"
              disabled={saving}
              style={{ flex: 1 }}
            >
              {saving ? 'Đang lưu...' : isEdit ? 'Lưu thay đổi' : 'Tạo danh mục'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
