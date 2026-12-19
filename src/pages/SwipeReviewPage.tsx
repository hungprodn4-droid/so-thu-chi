import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Clock,
  Link2,
  X,
} from 'lucide-react';
import { apiFetch, formatShortDateTime, formatVnd } from '../lib/api.ts';
import type { Category, TransactionItem } from '../types.ts';

interface OpenReimbursableItem {
  id: string;
  note: string | null;
  counterparty: string | null;
  amount_vnd: number;
  net_amount_vnd: number;
  expected_self_share_vnd: number | null;
  occurred_at: string;
}

interface SwipeReviewPageProps {
  workspaceId: string;
  categories: Category[];
  tomorrowProjectedAllowanceVnd: number;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const SwipeReviewPage: React.FC<SwipeReviewPageProps> = ({
  workspaceId,
  categories,
  tomorrowProjectedAllowanceVnd,
  onRefresh,
  onNotify,
}) => {
  const [cards, setCards] = useState<TransactionItem[]>([]);
  const [openReimbursables, setOpenReimbursables] = useState<OpenReimbursableItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [learnRule, setLearnRule] = useState(true);
  const [markReimbursable, setMarkReimbursable] = useState(false);
  const [showReimbModal, setShowReimbModal] = useState(false);

  // Swipe physics & 60s stopwatch
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartXRef = useRef<number | null>(null);
  const [processedCount, setProcessedCount] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const loadQueue = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        cards: TransactionItem[];
        openReimbursables: OpenReimbursableItem[];
      }>(`/api/finance/review-queue?workspaceId=${encodeURIComponent(workspaceId)}`);
      setCards(res.cards);
      setOpenReimbursables(res.openReimbursables);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQueue();
    setProcessedCount(0);
    setElapsedSec(0);
  }, [workspaceId]);

  const topCard = cards[0];

  useEffect(() => {
    if (topCard) {
      setSelectedCatId(topCard.category_id);
      setLearnRule(true);
      setMarkReimbursable(Boolean(topCard.is_reimbursable));
      setDragX(0);
    }
  }, [topCard?.id]);

  useEffect(() => {
    if (cards.length === 0) return;
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cards.length]);

  const decideTopCard = async (
    action: 'CONFIRM' | 'TRANSFER' | 'REIMBURSE_LINK' | 'IGNORE',
    extra?: { reimburseExpenseTxId?: string; overrideCatId?: string }
  ) => {
    if (!topCard) return;
    const targetId = topCard.id;

    try {
      const res = await apiFetch<{
        ok: boolean;
        learnedRule?: { keyword: string | null } | null;
      }>(`/api/finance/review/${targetId}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          categoryId: extra?.overrideCatId ?? selectedCatId ?? topCard.category_id,
          learnRule,
          isReimbursable: markReimbursable,
          reimburseExpenseTxId: extra?.reimburseExpenseTxId,
        }),
      });

      setCards((prev) => prev.filter((c) => c.id !== targetId));
      setProcessedCount((c) => c + 1);
      setShowReimbModal(false);
      await onRefresh();

      if (action === 'CONFIRM' && res.learnedRule?.keyword) {
        onNotify(`Đã chốt & tự học quy tắc cho "${res.learnedRule.keyword}"!`);
      } else if (action === 'TRANSFER') {
        onNotify('Đã đánh dấu Chuyển ví nội bộ (0đ chi tiêu).');
      } else if (action === 'REIMBURSE_LINK') {
        onNotify('Đã khấu trừ thẳng vào khoản Chi hộ ăn nhóm!');
      } else if (action === 'IGNORE') {
        onNotify('Đã bỏ qua thẻ giao dịch.');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi duyệt thẻ.');
    }
  };

  // Pointer drag handlers for Tinder-style left/right swipe
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, label')) return;
    dragStartXRef.current = e.clientX;
    setIsDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!isDragging || dragStartXRef.current === null) return;
    setDragX(e.clientX - dragStartXRef.current);
  };

  const onPointerEnd = () => {
    if (!isDragging) return;
    setIsDragging(false);
    dragStartXRef.current = null;
    if (dragX > 95) {
      void decideTopCard('CONFIRM');
    } else if (dragX < -95) {
      void decideTopCard('IGNORE');
    } else {
      setDragX(0);
    }
  };

  const matchingCategories = topCard
    ? categories.filter(
        (c) =>
          c.workspace_id === topCard.workspace_id &&
          c.kind === (topCard.type === 'INCOME' ? 'INCOME' : 'EXPENSE')
      )
    : [];

  return (
    <>
      <div className="page-title-row">
        <div>
          <h1 className="page-h1">Chốt sổ 60 giây cuối ngày</h1>
          <p className="page-subtitle">
            Chỉ duyệt các giao dịch hệ thống chưa chắc chắn 100% • Vuốt phải để chốt
          </p>
        </div>
        <div className="tx-badge num" style={{ padding: '5px 10px', fontSize: 12 }}>
          <Clock size={13} />
          &nbsp;{elapsedSec}s • Đã chốt {processedCount}
        </div>
      </div>

      {loading ? (
        <div className="surface-card" style={{ textAlign: 'center', padding: 32 }}>
          Đang gom thẻ giao dịch cần đối soát...
        </div>
      ) : !topCard ? (
        <section
          className="surface-card"
          style={{ textAlign: 'center', padding: '34px 20px' }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: 'var(--forest-100)',
              color: 'var(--forest-900)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 12,
            }}
          >
            <CheckCircle2 size={30} />
          </div>
          <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>
            Sổ hôm nay đã sạch bóng!
          </h2>
          <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            {processedCount > 0
              ? `Bạn vừa xử lý xong ${processedCount} giao dịch chỉ trong ${elapsedSec} giây.`
              : 'Mọi giao dịch tự động đều đã khớp quy tắc phân loại.'}
          </p>
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-shell)',
              fontSize: 13.5,
            }}
          >
            Hạn mức dự kiến cho ngày mai:{' '}
            <strong className="num" style={{ color: 'var(--forest-800)' }}>
              {formatVnd(tomorrowProjectedAllowanceVnd)}/ngày
            </strong>
          </div>
        </section>
      ) : (
        <section className="swipe-stage">
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 8, textAlign: 'center' }}>
            Còn <strong>{cards.length}</strong> thẻ chờ duyệt • Kéo sang phải = Xác nhận, kéo sang trái = Bỏ qua
          </div>

          <article
            id="active-swipe-card"
            className={`swipe-card ${isDragging ? 'dragging' : ''}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            style={{
              transform: `translateX(${dragX}px) rotate(${dragX * 0.04}deg)`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="tx-badge">
                {topCard.account_name} • {formatShortDateTime(topCard.occurred_at)}
              </span>
              <span className="tx-badge num">
                Độ tự tin AI: {Math.round(topCard.confidence * 100)}%
              </span>
            </div>

            <div
              className={`num ${topCard.type === 'INCOME' ? 'income' : ''}`}
              style={{
                fontSize: 30,
                fontWeight: 700,
                margin: '12px 0 4px',
                color: topCard.type === 'INCOME' ? 'var(--forest-700)' : 'var(--ink-primary)',
              }}
            >
              {topCard.type === 'INCOME' ? '+' : '-'}
              {formatVnd(topCard.amount_vnd)}
            </div>

            <div style={{ fontWeight: 600, fontSize: 15 }}>
              {topCard.counterparty ? `${topCard.counterparty} — ` : ''}
              {topCard.note || 'Giao dịch chuyển khoản'}
            </div>

            {topCard.raw_source_text && (
              <div className="raw-sms-box">{topCard.raw_source_text}</div>
            )}

            <div style={{ marginTop: 10 }}>
              <div className="field-label">
                Chạm chọn hạng mục (Hệ thống tự nhớ cho lần sau):
              </div>
              <div className="cat-grid">
                {matchingCategories.map((cat) => {
                  const isSelected = selectedCatId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      className={`quick-chip ${isSelected ? 'selected' : ''}`}
                      onClick={() => setSelectedCatId(cat.id)}
                    >
                      {isSelected ? '✓ ' : ''}
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                marginTop: 12,
                paddingTop: 10,
                borderTop: '1px solid var(--hairline)',
                fontSize: 12.5,
                color: 'var(--ink-secondary)',
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={learnRule}
                  onChange={(e) => setLearnRule(e.target.checked)}
                />
                <span>Tự động áp dụng hạng mục này từ lần thứ 2 (Personal Auto-Rule)</span>
              </label>

              {topCard.type === 'EXPENSE' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={markReimbursable}
                    onChange={(e) => setMarkReimbursable(e.target.checked)}
                  />
                  <span>Đánh dấu là khoản Chi hộ / Ứng trước chờ bạn bè trả</span>
                </label>
              )}
            </div>

            <div className="swipe-actions-grid">
              <button
                id="swipe-confirm-btn"
                type="button"
                className="primary-btn"
                onClick={() => void decideTopCard('CONFIRM')}
              >
                <Check size={16} />
                Chốt hạng mục
              </button>

              <button
                id="swipe-transfer-btn"
                type="button"
                className="secondary-btn"
                style={{ height: 44 }}
                onClick={() => void decideTopCard('TRANSFER')}
              >
                <ArrowLeftRight size={15} />
                Chuyển ví nội bộ
              </button>

              {topCard.type === 'INCOME' && openReimbursables.length > 0 && (
                <button
                  id="swipe-reimburse-btn"
                  type="button"
                  className="secondary-btn"
                  style={{
                    gridColumn: '1 / -1',
                    height: 42,
                    background: 'var(--amber-100)',
                    color: 'var(--amber-700)',
                  }}
                  onClick={() => setShowReimbModal(true)}
                >
                  <Link2 size={15} />
                  Gắn làm tiền bạn trả vào khoản Chi hộ ({openReimbursables.length} khoản đang mở)
                </button>
              )}

              <button
                id="swipe-ignore-btn"
                type="button"
                className="secondary-btn"
                style={{ gridColumn: '1 / -1', height: 38, color: 'var(--ink-secondary)' }}
                onClick={() => void decideTopCard('IGNORE')}
              >
                <X size={14} />
                Bỏ qua (Thông báo rác / Trùng)
              </button>
            </div>
          </article>
        </section>
      )}

      {/* Modal linking incoming refund to an open group expense */}
      {showReimbModal && topCard && (
        <div className="modal-backdrop" onClick={() => setShowReimbModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>
              Gắn khoản thu +{formatVnd(topCard.amount_vnd)} vào Chi hộ
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--ink-secondary)' }}>
              Số tiền này sẽ trừ trực tiếp vào khoản bạn đã ứng trước (không tính nhầm thành Thu nhập):
            </p>
            <div className="form-stack">
              {openReimbursables.map((exp) => (
                <button
                  key={exp.id}
                  type="button"
                  className="surface-card"
                  style={{ textAlign: 'left', padding: 13 }}
                  onClick={() =>
                    void decideTopCard('REIMBURSE_LINK', { reimburseExpenseTxId: exp.id })
                  }
                >
                  <div style={{ fontWeight: 700, fontSize: 14 }}>
                    {exp.note || exp.counterparty || 'Khoản chi hộ'}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 3 }}>
                    Đã chi gốc: <span className="num">{formatVnd(exp.amount_vnd)}</span> • Còn chưa
                    thu hồi: <strong className="num">{formatVnd(exp.net_amount_vnd)}</strong>
                  </div>
                </button>
              ))}
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setShowReimbModal(false)}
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
