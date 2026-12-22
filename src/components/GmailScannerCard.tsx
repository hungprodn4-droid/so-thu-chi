import React, { useEffect, useState } from 'react';
import { Mail, Search, DownloadCloud, Unlink } from 'lucide-react';
import { apiFetch, formatShortDateTime, formatVnd } from '../lib/api.ts';

interface GmailScanItem {
  bankLabel: string;
  institutionId: string;
  accountHint?: string;
  direction: 'EXPENSE' | 'INCOME';
  amountVnd: number;
  note: string;
  counterparty?: string;
  occurredAt: string;
  alreadyExists: boolean;
  imported?: boolean;
  pairedAsTransfer?: boolean;
}

interface GmailScanSummary {
  mode: 'preview' | 'import';
  fromDate: string;
  scannedEmails: number;
  matchedReceipts: number;
  newCount: number;
  duplicateCount: number;
  importedCount: number;
  items: GmailScanItem[];
}

interface GmailScannerCardProps {
  defaultEmail?: string;
  onRefreshFinance: () => Promise<void>;
  onNotify: (msg: string) => void;
}

function getVnDateStr(offsetDays = 0): string {
  const vnMs = Date.now() + 7 * 60 * 60 * 1000 + offsetDays * 86_400_000;
  return new Date(vnMs).toISOString().slice(0, 10);
}

function getStartOfCurrentVnMonth(): string {
  return `${getVnDateStr(0).slice(0, 7)}-01`;
}

function getStartOfPreviousVnMonth(): string {
  const now = getVnDateStr(0);
  const [y, m] = now.split('-').map((n) => Number.parseInt(n, 10));
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export const GmailScannerCard: React.FC<GmailScannerCardProps> = ({
  defaultEmail,
  onRefreshFinance,
  onNotify,
}) => {
  const [connected, setConnected] = useState(false);
  const [connectedEmail, setConnectedEmail] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);

  const [emailInput, setEmailInput] = useState(defaultEmail ?? '');
  const [appPassword, setAppPassword] = useState('');
  const [connecting, setConnecting] = useState(false);

  const [fromDate, setFromDate] = useState<string>(getStartOfCurrentVnMonth);
  const [keepCurrentBalance, setKeepCurrentBalance] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<GmailScanSummary | null>(null);

  useEffect(() => {
    apiFetch<{ connected: boolean; email: string | null; lastSyncAt: string | null }>(
      '/api/gmail/status'
    )
      .then((res) => {
        setConnected(res.connected);
        setConnectedEmail(res.email);
        setLastSyncAt(res.lastSyncAt);
      })
      .catch(() => {});
  }, []);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    try {
      const res = await apiFetch<{ connected: boolean; email: string }>('/api/gmail/connect', {
        method: 'POST',
        body: JSON.stringify({ email: emailInput.trim(), appPassword }),
      });
      setConnected(res.connected);
      setConnectedEmail(res.email);
      setAppPassword('');
      onNotify(`Đã kết nối Gmail ${res.email} (chỉ đọc) thành công!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể kết nối Gmail.');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      await apiFetch('/api/gmail/disconnect', { method: 'DELETE' });
      setConnected(false);
      setConnectedEmail(null);
      setLastSyncAt(null);
      setResult(null);
      onNotify('Đã ngắt kết nối Gmail và xóa khóa đã lưu.');
    } catch {
      onNotify('Không thể ngắt kết nối.');
    }
  };

  const handleScan = async (mode: 'preview' | 'import') => {
    setScanning(true);
    try {
      const res = await apiFetch<{ summary: GmailScanSummary }>('/api/gmail/scan', {
        method: 'POST',
        body: JSON.stringify({
          fromDate,
          mode,
          keepCurrentBalance,
        }),
      });
      setResult(res.summary);
      if (mode === 'import') {
        setLastSyncAt(new Date().toISOString());
        await onRefreshFinance();
        onNotify(
          res.summary.importedCount > 0
            ? `Đã nạp ${res.summary.importedCount} biên lai mới vào Sổ Thu Chi (bỏ qua ${res.summary.duplicateCount} khoản trùng)!`
            : `Không có biên lai mới nào (đã có sẵn ${res.summary.duplicateCount} khoản).`
        );
      } else {
        onNotify(
          `Tìm thấy ${res.summary.matchedReceipts} biên lai (${res.summary.newCount} mới, ${res.summary.duplicateCount} đã có).`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi quét Gmail.');
    } finally {
      setScanning(false);
    }
  };

  return (
    <section className="surface-card">
      <div className="section-heading" style={{ marginBottom: 6 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Mail size={16} />
          Quét biên lai Gmail (MB Bank &amp; NH Việt Nam)
        </span>
        {connected && (
          <button
            type="button"
            className="tx-badge"
            onClick={() => void handleDisconnect()}
            style={{ color: 'var(--coral-700)' }}
          >
            <Unlink size={11} /> Ngắt
          </button>
        )}
      </div>

      {!connected ? (
        <form className="form-stack" onSubmit={handleConnect}>
          <div
            style={{
              background: 'var(--bg-subtle)',
              padding: '9px 11px',
              borderRadius: 10,
              fontSize: 12,
              color: 'var(--ink-secondary)',
              lineHeight: 1.5,
            }}
          >
            Quét lịch sử biên lai chuyển khoản &amp; thẻ tín dụng từ đầu tháng đến nay (chỉ đọc, tự chống trùng với NotifyHook).
            <br />
            1. Mở{' '}
            <a
              href="https://myaccount.google.com/apppasswords"
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--brand-orange)', fontWeight: 700, textDecoration: 'underline' }}
            >
              Google App Passwords
            </a>{' '}
            (cần bật xác minh 2 bước của Google).
            <br />
            2. Đặt tên <strong>Sổ Thu Chi</strong> → copy mã <strong>16 ký tự</strong> dán vào ô dưới.
          </div>

          <input
            id="gmail-email-input"
            className="text-input"
            type="email"
            placeholder="Địa chỉ Gmail của bạn (VD: tenban@gmail.com)"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            required
          />
          <input
            id="gmail-app-password-input"
            className="text-input"
            type="password"
            placeholder="Mật khẩu ứng dụng 16 ký tự (VD: abcd efgh ijkl mnop)"
            value={appPassword}
            onChange={(e) => setAppPassword(e.target.value)}
            required
          />
          <button
            id="gmail-connect-btn"
            type="submit"
            className="primary-btn"
            disabled={connecting}
          >
            {connecting ? 'Đang kiểm tra kết nối Gmail...' : 'Kết nối & Kiểm tra Gmail'}
          </button>
        </form>
      ) : (
        <div className="form-stack">
          <div style={{ fontSize: 12.5, color: 'var(--brand-teal)', fontWeight: 700 }}>
            ✅ Đã kết nối: {connectedEmail}
            {lastSyncAt && (
              <span style={{ color: 'var(--ink-secondary)', fontWeight: 500 }}>
                {' '}
                • Quét gần nhất: {formatShortDateTime(lastSyncAt)}
              </span>
            )}
          </div>

          {/* Quick Date Presets */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="tx-badge"
              style={
                fromDate === getStartOfCurrentVnMonth()
                  ? { background: 'var(--brand-orange-soft)', color: 'var(--brand-orange)', fontWeight: 700 }
                  : undefined
              }
              onClick={() => setFromDate(getStartOfCurrentVnMonth())}
            >
              Từ đầu tháng này
            </button>
            <button
              type="button"
              className="tx-badge"
              style={
                fromDate === getVnDateStr(-30)
                  ? { background: 'var(--brand-orange-soft)', color: 'var(--brand-orange)', fontWeight: 700 }
                  : undefined
              }
              onClick={() => setFromDate(getVnDateStr(-30))}
            >
              30 ngày gần nhất
            </button>
            <button
              type="button"
              className="tx-badge"
              style={
                fromDate === getStartOfPreviousVnMonth()
                  ? { background: 'var(--brand-orange-soft)', color: 'var(--brand-orange)', fontWeight: 700 }
                  : undefined
              }
              onClick={() => setFromDate(getStartOfPreviousVnMonth())}
            >
              Từ đầu tháng trước
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label
              htmlFor="gmail-from-date"
              style={{ fontSize: 12.5, color: 'var(--ink-secondary)', flexShrink: 0 }}
            >
              Quét từ ngày:
            </label>
            <input
              id="gmail-from-date"
              className="text-input num"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>

          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              fontSize: 12,
              color: 'var(--ink-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={keepCurrentBalance}
              onChange={(e) => setKeepCurrentBalance(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <span>
              <strong>Giữ nguyên số dư ví hiện tại</strong> (khuyên bật khi nạp lịch sử cũ từ đầu tháng để không trừ nhầm lại số dư thật hôm nay).
            </span>
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              id="gmail-preview-btn"
              type="button"
              className="secondary-btn"
              disabled={scanning}
              onClick={() => void handleScan('preview')}
            >
              <Search size={14} />
              {scanning ? 'Đang quét...' : 'Quét xem trước'}
            </button>
            <button
              id="gmail-import-btn"
              type="button"
              className="primary-btn"
              disabled={scanning}
              onClick={() => void handleScan('import')}
            >
              <DownloadCloud size={14} />
              {scanning ? 'Đang nạp...' : 'Quét & Nạp sổ'}
            </button>
          </div>

          {result && (
            <div
              style={{
                borderTop: '1px solid var(--hairline)',
                paddingTop: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                Đã duyệt <strong>{result.scannedEmails}</strong> mail • Tìm thấy{' '}
                <strong>{result.matchedReceipts}</strong> biên lai ({result.newCount} mới,{' '}
                {result.duplicateCount} đã có sẵn)
              </div>

              {result.items.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', textAlign: 'center', padding: 10 }}>
                  Không tìm thấy biên lai ngân hàng nào từ ngày {result.fromDate}.
                </div>
              ) : (
                <div className="tx-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
                  {result.items.map((item, idx) => (
                    <div key={`${item.occurredAt}-${idx}`} className="tx-item">
                      <div className="tx-main">
                        <div className="tx-title">{item.note}</div>
                        <div className="tx-sub">
                          <span>{item.bankLabel}</span>
                          <span>•</span>
                          <span>{formatShortDateTime(item.occurredAt)}</span>
                        </div>
                      </div>
                      <div className="tx-amount-col">
                        <div className={`tx-amount ${item.direction.toLowerCase()}`}>
                          {item.direction === 'EXPENSE' ? '-' : '+'}
                          {formatVnd(item.amountVnd)}
                        </div>
                        <span
                          className="tx-badge"
                          style={
                            item.imported
                              ? { background: 'var(--brand-teal-soft)', color: 'var(--brand-teal)' }
                              : item.alreadyExists
                                ? { color: 'var(--ink-tertiary)' }
                                : { background: 'var(--brand-orange-soft)', color: 'var(--brand-orange)' }
                          }
                        >
                          {item.imported
                            ? '✓ Đã nạp'
                            : item.alreadyExists
                              ? 'Đã có'
                              : 'Mới'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
