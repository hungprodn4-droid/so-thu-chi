import React, { useEffect, useState } from 'react';
import {
  Copy,
  Download,
  LogOut,
  Moon,
  PieChart,
  RefreshCw,
  Share2,
  Smartphone,
  Sun,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { GmailScannerCard } from '../components/GmailScannerCard.tsx';
import { OwnerAdminPanel } from '../components/OwnerAdminPanel.tsx';
import { apiFetch, getStoredToken } from '../lib/api.ts';
import {
  APP_BUILD_ID,
  checkServerBuildAndAutoReload,
  forceRefreshApp,
} from '../lib/pwaAutoUpdate.ts';
import {
  BRAND_COLOR_OPTIONS,
  type BrandColor,
  type FontScaleMode,
  type ThemeMode,
} from '../lib/theme.ts';
import type { UserProfile } from '../types.ts';

interface ConnectAndSimulatorPageProps {
  user: UserProfile;
  activeWorkspaceId?: string;
  activeWorkspaceName?: string;
  theme?: ThemeMode;
  brandColor?: BrandColor;
  fontScale?: FontScaleMode;
  onToggleTheme?: () => void;
  onSelectBrandColor?: (brand: BrandColor) => void;
  onSelectFontScale?: (scale: FontScaleMode) => void;
  onOpenBudget?: () => void;
  onUserUpdated: (u: UserProfile) => void;
  onRefreshFinance: () => Promise<void>;
  onLogout: () => void;
  onNotify: (msg: string) => void;
}

export const ConnectAndSimulatorPage: React.FC<ConnectAndSimulatorPageProps> = ({
  user,
  activeWorkspaceId,
  activeWorkspaceName,
  theme = 'light',
  brandColor = 'gold',
  fontScale = 'xl',
  onToggleTheme,
  onSelectBrandColor,
  onSelectFontScale,
  onOpenBudget,
  onUserUpdated,
  onRefreshFinance,
  onLogout,
  onNotify,
}) => {
  const [inviteCode, setInviteCode] = useState(user.inviteCode ?? '');
  const [geminiKey, setGeminiKey] = useState('');
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(user.telegramLinkCode);
  const [simRunning, setSimRunning] = useState(false);

  // Clear All Transactions confirmation modal state
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearScope, setClearScope] = useState<'ALL' | 'WORKSPACE'>('ALL');
  const [clearResetBalances, setClearResetBalances] = useState(false);
  const [clearConfirmText, setClearConfirmText] = useState('');
  const [clearingAll, setClearingAll] = useState(false);

  // Remote Bank Parser tester state
  const [parserVersion, setParserVersion] = useState('');
  const [institutionCount, setInstitutionCount] = useState(15);
  const [testSms, setTestSms] = useState(
    'SD TK 0071004567 -65,000VND luc 12:30 15/12/2026. SD 11,850,000VND. Ref MBVCB.8812.PHO THIN'
  );
  const [testResultJson, setTestResultJson] = useState<string | null>(null);

  const origin = window.location.origin;
  const ingestUrl = `${origin}/api/webhooks/ingest`;
  const shareUrl =
    user.isOwner && inviteCode.trim()
      ? `${origin}/?invite=${encodeURIComponent(inviteCode.trim())}`
      : origin;

  useEffect(() => {
    apiFetch<{ config: { version: string; institutions: unknown[] } }>('/api/webhooks/parsers')
      .then((res) => {
        setParserVersion(res.config.version);
        setInstitutionCount(res.config.institutions.length);
      })
      .catch(() => {});
  }, []);

  const copyText = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      onNotify(`Đã sao chép ${label}!`);
    } catch {
      onNotify(`Không thể tự copy, bạn hãy bôi đen để chép ${label}.`);
    }
  };

  const handleSimulate = async (
    scenario:
      | 'vcb_coffee'
      | 'internal_transfer_pair'
      | 'ambiguous_p2p'
      | 'friend_reimburse'
      | 'biz_invoice'
  ) => {
    setSimRunning(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/webhooks/simulate', {
        method: 'POST',
        body: JSON.stringify({ scenario }),
      });
      await onRefreshFinance();
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi chạy giả lập.');
    } finally {
      setSimRunning(false);
    }
  };

  const handleDownloadMacroDroid = async () => {
    try {
      const token = getStoredToken();
      const resp = await fetch(
        `/api/webhooks/macrodroid-template?origin=${encodeURIComponent(origin)}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        }
      );
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'so-chat-macrodroid-webhook.json';
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Đã tải file mẫu cấu hình Android MacroDroid gắn sẵn khóa riêng của bạn!');
    } catch {
      onNotify('Không thể tải file cấu hình.');
    }
  };

  const handleRotateWebhookKey = async () => {
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/webhook-key/rotate', {
        method: 'POST',
      });
      onUserUpdated(res.user);
      onNotify('Đã đổi khóa Webhook mới (khóa cũ đã vô hiệu hóa).');
    } catch {
      onNotify('Không thể đổi khóa.');
    }
  };

  const handleGenerateTelegramCode = async () => {
    try {
      const res = await apiFetch<{ code: string }>('/api/auth/telegram-link-code', {
        method: 'POST',
      });
      setPairingCode(res.code);
      onNotify(`Mã ghép đôi Telegram của bạn là: ${res.code}`);
    } catch {
      onNotify('Không thể tạo mã ghép đôi.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload: Record<string, unknown> = {};
      if (geminiKey.trim()) payload.geminiApiKey = geminiKey.trim();
      if (user.isOwner) {
        payload.inviteCode = inviteCode.trim();
        if (telegramBotToken.trim()) {
          payload.telegramBotToken = telegramBotToken.trim();
        }
      }
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setGeminiKey('');
      setTelegramBotToken('');
      onUserUpdated(res.user);
      onNotify('Đã lưu cài đặt hệ thống & khóa AI!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu cài đặt.');
    }
  };

  const handleTestParser = async () => {
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/webhooks/parsers/test', {
        method: 'POST',
        body: JSON.stringify({ text: testSms }),
      });
      setTestResultJson(JSON.stringify(res, null, 2));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi test parser.');
    }
  };

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [storageMode, setStorageMode] = useState<'cloud-postgres' | 'ephemeral-local' | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/health?_t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          d: {
            storage?: { mode?: 'cloud-postgres' | 'ephemeral-local'; lastSyncedAt?: string | null };
          } | null
        ) => {
          if (d?.storage?.mode) {
            setStorageMode(d.storage.mode);
            setLastSyncedAt(d.storage.lastSyncedAt ?? null);
          }
        }
      )
      .catch(() => {});
  }, []);

  const handleDownloadJsonBackup = async () => {
    try {
      const token = getStoredToken();
      const resp = await fetch('/api/finance/backup', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!resp.ok) throw new Error('Không thể tải bản sao lưu.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `so-thu-chi-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Đã tải xong file sao lưu dữ liệu (.json) về máy!');
    } catch {
      onNotify('Không thể tải bản sao lưu lúc này.');
    }
  };

  const handleClearAllTransactions = async (e: React.FormEvent) => {
    e.preventDefault();
    const norm = clearConfirmText
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (norm !== 'XOA') {
      onNotify('Vui lòng gõ chữ XOA vào ô xác nhận để xóa hết giao dịch.');
      return;
    }

    setClearingAll(true);
    try {
      const res = await apiFetch<{
        deletedTransactions: number;
        resetBalancesToZero: boolean;
      }>('/api/finance/transactions/clear-all', {
        method: 'POST',
        body: JSON.stringify({
          scope: clearScope,
          workspaceId: clearScope === 'WORKSPACE' ? activeWorkspaceId : undefined,
          resetBalancesToZero: clearResetBalances,
        }),
      });
      setShowClearModal(false);
      setClearConfirmText('');
      setClearResetBalances(false);
      await onRefreshFinance();
      onNotify(
        res.resetBalancesToZero
          ? `Đã xóa sạch ${res.deletedTransactions} giao dịch và đặt số dư ví về 0đ!`
          : `Đã xóa sạch ${res.deletedTransactions} giao dịch (giữ nguyên số dư ví)!`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa dữ liệu giao dịch.');
    } finally {
      setClearingAll(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await checkServerBuildAndAutoReload();
      if (!res.updated) {
        onNotify(`Đang ở bản mới nhất (${APP_BUILD_ID}) — đang làm sạch bộ nhớ đệm...`);
        window.setTimeout(() => {
          void forceRefreshApp();
        }, 450);
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <>
      <div className="page-title-row">
        <div>
          <h1 className="page-h1">Tự động hóa &amp; Tiện ích</h1>
          <p className="page-subtitle">
            Giao diện Sáng/Tối • Lưu mây vĩnh viễn • Webhook • Gmail
          </p>
        </div>
      </div>

      {/* Appearance, Brand Color & Font Size Card */}
      <section className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>
              {theme === 'dark' ? '🌙 Chế độ Tối (Đậm nét)' : '☀️ Chế độ Sáng (Siêu rõ)'}
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 2 }}>
              Tương phản cao, tự nhớ cho lần mở sau
            </div>
          </div>
          {onToggleTheme && (
            <button
              id="utilities-theme-toggle-btn"
              type="button"
              className="secondary-btn"
              style={{ height: 38, padding: '0 13px', fontSize: 13.5, flexShrink: 0 }}
              onClick={onToggleTheme}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              {theme === 'dark' ? 'Sáng' : 'Tối'}
            </button>
          )}
        </div>

        {/* 5 Signature Brand Color Picker */}
        {onSelectBrandColor && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ fontWeight: 800, fontSize: 14 }}>
              🎨 Màu đại diện app:{' '}
              <span style={{ color: 'var(--brand-nav-active)' }}>
                {BRAND_COLOR_OPTIONS.find((b) => b.id === brandColor)?.label}
              </span>
            </div>
            <div className="brand-swatch-grid">
              {BRAND_COLOR_OPTIONS.map((opt) => {
                const active = opt.id === brandColor;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`brand-swatch-btn ${active ? 'active' : ''}`}
                    onClick={() => {
                      onSelectBrandColor(opt.id);
                      onNotify(`Đã đổi màu đại diện sang ${opt.label}!`);
                    }}
                    title={opt.tagline}
                  >
                    <span
                      className="brand-swatch-dot"
                      style={{ background: opt.swatch, borderColor: opt.swatchBorder }}
                    />
                    <span style={{ lineHeight: 1.15, textAlign: 'center' }}>
                      {opt.label.split(' ').slice(0, 2).join(' ')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Font Scale Switcher (Chữ Siêu To default vs Chữ Rõ) */}
        {onSelectFontScale && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontWeight: 800, fontSize: 14 }}>🔤 Cỡ chữ toàn app</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                className={fontScale === 'xl' ? 'primary-btn' : 'secondary-btn'}
                style={{ height: 40, fontSize: 14 }}
                onClick={() => {
                  onSelectFontScale('xl');
                  onNotify('Đang dùng Chữ Siêu To!');
                }}
              >
                AA Siêu To (Mặc định)
              </button>
              <button
                type="button"
                className={fontScale === 'std' ? 'primary-btn' : 'secondary-btn'}
                style={{ height: 40, fontSize: 14 }}
                onClick={() => {
                  onSelectFontScale('std');
                  onNotify('Đã chuyển sang Chữ Rõ tiêu chuẩn!');
                }}
              >
                Aa Chữ Rõ
              </button>
            </div>
          </div>
        )}

        {onOpenBudget && (
          <button
            type="button"
            className="secondary-btn"
            style={{
              width: '100%',
              justifyContent: 'space-between',
              padding: '0 14px',
              height: 44,
            }}
            onClick={onOpenBudget}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <PieChart size={17} />
              <span>Ngân sách, Danh mục &amp; Quỹ định kỳ</span>
            </span>
            <span style={{ color: 'var(--ink-secondary)' }}>Mở ›</span>
          </button>
        )}
      </section>

      {/* Zero-Touch Auto-Update & Cloud Storage Status */}
      <section className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>
              Phiên bản app: <span className="tx-badge num">{APP_BUILD_ID}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 3 }}>
              Tự động nhận bản mới mỗi khi mở app.
            </div>
          </div>
          <button
            id="force-update-app-btn"
            type="button"
            className="secondary-btn"
            disabled={checkingUpdate}
            onClick={() => void handleCheckUpdate()}
            style={{ flexShrink: 0 }}
          >
            <RefreshCw size={14} />
            {checkingUpdate ? 'Đang tải...' : 'Làm mới app'}
          </button>
        </div>

        <div
          style={{
            borderTop: '1px solid var(--hairline)',
            paddingTop: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 13 }}>
              {storageMode === 'cloud-postgres'
                ? '☁️ Lưu dữ liệu mây vĩnh viễn: Đang bật'
                : '💾 Chế độ lưu trữ: Cục bộ (chưa nối DB mây)'}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
              {storageMode === 'cloud-postgres'
                ? lastSyncedAt
                  ? `Đồng bộ gần nhất: ${new Date(lastSyncedAt).toLocaleString('vi-VN')}`
                  : 'Tự đồng bộ sau mỗi giao dịch — không bao giờ mất khi update.'
                : 'Dữ liệu có thể bị reset khi Render khởi động lại nếu chưa gắn DATABASE_URL.'}
            </div>
          </div>
          <button
            id="download-backup-json-btn"
            type="button"
            className="secondary-btn"
            onClick={() => void handleDownloadJsonBackup()}
            style={{ flexShrink: 0 }}
          >
            <Download size={14} />
            Sao lưu
          </button>
        </div>

        {/* Clear All Transactions Danger Row */}
        <div
          style={{
            borderTop: '1px solid var(--hairline)',
            paddingTop: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--coral-700)' }}>
              🗑️ Xóa hết dữ liệu giao dịch
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
              Làm sạch lịch sử thu chi (giữ nguyên ví, danh mục &amp; cài đặt).
            </div>
          </div>
          <button
            id="open-clear-all-tx-btn"
            type="button"
            className="secondary-btn"
            style={{
              flexShrink: 0,
              color: 'var(--coral-700)',
              borderColor: 'var(--coral-700)',
            }}
            onClick={() => {
              setClearScope('ALL');
              setClearResetBalances(false);
              setClearConfirmText('');
              setShowClearModal(true);
            }}
          >
            <Trash2 size={14} />
            Xóa hết
          </button>
        </div>
      </section>

      {/* Gmail Bank Receipt Auto-Scanner */}
      <GmailScannerCard
        defaultEmail={user.email}
        onRefreshFinance={onRefreshFinance}
        onNotify={onNotify}
      />

      {/* Owner-Only Member & Data Management Panel */}
      {user.isOwner && <OwnerAdminPanel onNotify={onNotify} />}

      {/* Live Bank Notification Simulator for Instant Verification */}
      <section className="surface-card">
        <div className="section-heading">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Zap size={16} />
            Phòng Giả lập Biến động Số dư Thực tế (1-Chạm)
          </span>
        </div>
        <p style={{ margin: '0 0 10px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          Bấm thử các tình huống dưới đây để kiểm chứng cách hệ thống tự bóc tách tin nhắn ngân hàng,
          chống tính trùng chuyển khoản và đẩy thẻ mập mờ sang <strong>Chốt 60s</strong>:
        </p>
        <div className="form-stack">
          <button
            id="sim-vcb-coffee-btn"
            type="button"
            className="secondary-btn"
            style={{ justifyContent: 'flex-start', height: 'auto', padding: '10px 12px', textAlign: 'left' }}
            disabled={simRunning}
            onClick={() => void handleSimulate('vcb_coffee')}
          >
            1. VCB trừ -59.000đ Highlands Coffee &rarr; Tự nhận diện & chốt thẳng (0 giây)
          </button>
          <button
            id="sim-transfer-pair-btn"
            type="button"
            className="secondary-btn"
            style={{ justifyContent: 'flex-start', height: 'auto', padding: '10px 12px', textAlign: 'left' }}
            disabled={simRunning}
            onClick={() => void handleSimulate('internal_transfer_pair')}
          >
            2. Techcombank -300k & MoMo +300k &rarr; Tự khớp cặp Chuyển ví nội bộ (0đ chi tiêu)
          </button>
          <button
            id="sim-ambiguous-p2p-btn"
            type="button"
            className="secondary-btn"
            style={{ justifyContent: 'flex-start', height: 'auto', padding: '10px 12px', textAlign: 'left' }}
            disabled={simRunning}
            onClick={() => void handleSimulate('ambiguous_p2p')}
          >
            3. VCB chuyển cá nhân -125k không rõ nội dung &rarr; Đẩy vào thẻ Chốt sổ 60s
          </button>
          <button
            id="sim-friend-reimburse-btn"
            type="button"
            className="secondary-btn"
            style={{ justifyContent: 'flex-start', height: 'auto', padding: '10px 12px', textAlign: 'left' }}
            disabled={simRunning}
            onClick={() => void handleSimulate('friend_reimburse')}
          >
            4. Bạn chuyển trả +250k tiền ăn nhóm qua MoMo &rarr; Gợi ý khấu trừ Chi hộ
          </button>
          <button
            id="sim-biz-invoice-btn"
            type="button"
            className="secondary-btn"
            style={{ justifyContent: 'flex-start', height: 'auto', padding: '10px 12px', textAlign: 'left' }}
            disabled={simRunning}
            onClick={() => void handleSimulate('biz_invoice')}
          >
            5. MB Bank Dự án -4.200.000đ &rarr; Tự vào Sổ Làm ăn (Tách bạch hoàn toàn với Sổ Cá nhân)
          </button>
        </div>
      </section>

      {/* Share with Friends on iPhone & Android */}
      <section className="surface-card">
        <div className="section-heading">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Share2 size={16} />
            Chia sẻ cho Bạn bè (iPhone & Android)
          </span>
        </div>
        <p style={{ margin: '0 0 8px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          Gửi đường link này cho bạn bè. Mỗi người tự tạo tài khoản độc lập:
        </p>
        <div className="code-snippet" style={{ marginBottom: 8 }}>
          {shareUrl}
        </div>
        <button
          id="copy-share-link-btn"
          type="button"
          className="primary-btn"
          style={{ width: '100%', marginBottom: 10 }}
          onClick={() => void copyText(shareUrl, 'đường link mời bạn bè')}
        >
          <Copy size={15} />
          Sao chép Link gửi bạn bè
        </button>
        <div
          style={{
            fontSize: 12.5,
            color: 'var(--ink-secondary)',
            background: 'var(--bg-shell)',
            padding: '10px 12px',
            borderRadius: 'var(--radius-sm)',
            lineHeight: 1.55,
          }}
        >
          <div>
            <strong>• Trên iPhone (iOS):</strong> Mở link bằng <strong>Safari</strong> &rarr; bấm nút{' '}
            <em>Chia sẻ (Share)</em> &rarr; chọn <strong>Thêm vào MH chính (Add to Home Screen)</strong>.
          </div>
          <div style={{ marginTop: 4 }}>
            <strong>• Trên Android:</strong> Mở link bằng <strong>Chrome</strong> &rarr; bấm menu{' '}
            <em>3 chấm</em> &rarr; chọn <strong>Cài đặt ứng dụng (Install App)</strong>.
          </div>
        </div>
      </section>

      {/* iOS Apple Shortcuts & Android MacroDroid Webhook */}
      <section className="surface-card">
        <div className="section-heading">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Smartphone size={16} />
            Bắt thông báo tự động (iOS Shortcuts & Android)
          </span>
        </div>

        <div className="field-label">Endpoint Webhook cá nhân của bạn:</div>
        <div className="code-snippet" style={{ marginBottom: 8 }}>
          {ingestUrl}
        </div>

        <div className="field-label">Khóa X-Webhook-Key riêng (Tuyệt đối không lộ cho người lạ):</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
          <div className="code-snippet" style={{ flex: 1 }}>
            {user.webhookKey}
          </div>
          <button
            type="button"
            className="secondary-btn"
            onClick={() => void copyText(user.webhookKey, 'Webhook Key')}
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={handleRotateWebhookKey}
            title="Đổi khóa mới"
          >
            <RefreshCw size={14} />
          </button>
        </div>

        <div className="form-stack">
          <button
            id="download-macrodroid-btn"
            type="button"
            className="secondary-btn"
            style={{ width: '100%' }}
            onClick={handleDownloadMacroDroid}
          >
            <Download size={15} />
            Android: Tải file cấu hình MacroDroid (15 Ngân hàng & Ví VN)
          </button>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--bg-shell)',
              fontSize: 12.5,
              color: 'var(--ink-secondary)',
            }}
          >
            <strong>iPhone (Apple Shortcuts Automation — 1 phút cài):</strong>
            <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              <li>
                Mở app <em>Phím tắt (Shortcuts)</em> &rarr; tab <em>Tự động hóa</em> &rarr; Khi nhận{' '}
                <strong>Tin nhắn</strong> (chứa chữ <code>VND</code> hoặc <code>SD</code>) hoặc khi
                chạm <strong>Ví (Apple Pay)</strong>.
              </li>
              <li>
                Thêm hành động <strong>Lấy nội dung của URL (POST)</strong> tới{' '}
                <code>{ingestUrl}</code>.
              </li>
              <li>
                Header: <code>X-Webhook-Key: {user.webhookKey.slice(0, 10)}...</code> và JSON Body:{' '}
                <code>{`{"text": "<Nội dung tin nhắn>"}`}</code>.
              </li>
            </ol>
          </div>
        </div>
      </section>

      {/* Telegram Bot Pairing & Optional Hybrid Gemini AI */}
      <section className="surface-card">
        <div className="section-heading">
          <span>Telegram Bot & Hybrid AI (Tùy chọn)</span>
          {user.telegramLinked && <span className="tx-badge">Đã nối Telegram ✓</span>}
        </div>

        <div style={{ marginBottom: 14 }}>
          <button
            id="generate-tg-code-btn"
            type="button"
            className="secondary-btn"
            onClick={handleGenerateTelegramCode}
          >
            Lấy mã 6 số ghép đôi Telegram Bot
          </button>
          {pairingCode && (
            <div className="code-snippet" style={{ marginTop: 8 }}>
              Gửi tin nhắn này vào Bot Telegram: <strong>/start {pairingCode}</strong>
            </div>
          )}
        </div>

        <form className="form-stack" onSubmit={handleSaveSettings}>
          <div>
            <label className="field-label" htmlFor="gemini-key-input">
              Gemini API Key cá nhân {user.hasGeminiKey ? '(Đã lưu ✓)' : '(Tùy chọn cho câu phức tạp)'}
            </label>
            <input
              id="gemini-key-input"
              className="text-input"
              type="password"
              placeholder="AIza... (Để trống nếu chỉ dùng bộ NLP tiếng Việt miễn phí 0đ)"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
            />
          </div>

          {user.isOwner && (
            <>
              <div>
                <label className="field-label" htmlFor="owner-invite-input">
                  [Quản trị nhóm] Mã mời bạn bè (Để trống = ai có link cũng đăng ký được)
                </label>
                <input
                  id="owner-invite-input"
                  className="text-input"
                  type="text"
                  placeholder="VD: BANBE2026"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                />
              </div>

              <div>
                <label className="field-label" htmlFor="owner-tg-token-input">
                  [Quản trị nhóm] Telegram Bot Token {user.hasTelegramBotToken ? '(Đang chạy ✓)' : ''}
                </label>
                <input
                  id="owner-tg-token-input"
                  className="text-input"
                  type="password"
                  placeholder="123456789:AAF... từ @BotFather"
                  value={telegramBotToken}
                  onChange={(e) => setTelegramBotToken(e.target.value)}
                />
              </div>
            </>
          )}

          <button id="save-settings-btn" type="submit" className="primary-btn">
            Lưu cấu hình mở rộng
          </button>
        </form>
      </section>

      {/* Remote-Config Bank Parser Sandbox */}
      <section className="surface-card">
        <div className="section-heading">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Terminal size={16} />
            Remote Bank Parser Engine
          </span>
          <span className="tx-badge num">
            v{parserVersion || '2026.12'} • {institutionCount} NH/Ví
          </span>
        </div>
        <p style={{ margin: '0 0 8px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          Dán thử bất kỳ nội dung SMS/thông báo biến động số dư nào để kiểm tra bộ bóc tách:
        </p>
        <textarea
          id="parser-test-textarea"
          className="textarea-input"
          rows={3}
          value={testSms}
          onChange={(e) => setTestSms(e.target.value)}
        />
        <button
          id="parser-test-btn"
          type="button"
          className="secondary-btn"
          style={{ marginTop: 8, width: '100%' }}
          onClick={handleTestParser}
        >
          Phân tích thử (Dry-Run)
        </button>
        {testResultJson && (
          <pre
            className="code-snippet"
            style={{ marginTop: 8, overflowX: 'auto', whiteSpace: 'pre-wrap' }}
          >
            {testResultJson}
          </pre>
        )}
      </section>

      {/* Account Footer & Logout */}
      <section className="surface-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{user.displayName}</div>
          <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{user.email}</div>
        </div>
        <button id="logout-btn" type="button" className="secondary-btn" onClick={onLogout}>
          <LogOut size={14} />
          Đăng xuất
        </button>
      </section>

      {/* 2-Step Confirmation Modal: Clear All Transactions */}
      {showClearModal && (
        <div className="modal-backdrop" onClick={() => !clearingAll && setShowClearModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleClearAllTransactions}>
              <div className="section-heading">
                <span style={{ color: 'var(--coral-700)' }}>🗑️ Xóa hết dữ liệu giao dịch</span>
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => setShowClearModal(false)}
                >
                  ✕
                </button>
              </div>

              <div className="danger-callout">
                <strong>Lưu ý:</strong> Thao tác này không thể hoàn tác. Bạn nên bấm{' '}
                <strong>Sao lưu</strong> trước nếu cần giữ lại lịch sử cũ. Các Ví, Danh mục và Cài
                đặt của bạn vẫn được giữ nguyên.
              </div>

              <div>
                <label className="field-label">Phạm vi xóa</label>
                <div style={{ display: 'grid', gridTemplateColumns: activeWorkspaceId ? '1fr 1fr' : '1fr', gap: 8 }}>
                  <button
                    type="button"
                    className={clearScope === 'ALL' ? 'primary-btn' : 'secondary-btn'}
                    style={{
                      height: 36,
                      fontSize: 12.5,
                      ...(clearScope === 'ALL' ? { background: 'var(--coral-700)' } : {}),
                    }}
                    onClick={() => setClearScope('ALL')}
                  >
                    Tất cả các sổ
                  </button>
                  {activeWorkspaceId && (
                    <button
                      type="button"
                      className={clearScope === 'WORKSPACE' ? 'primary-btn' : 'secondary-btn'}
                      style={{
                        height: 36,
                        fontSize: 12.5,
                        ...(clearScope === 'WORKSPACE' ? { background: 'var(--coral-700)' } : {}),
                      }}
                      onClick={() => setClearScope('WORKSPACE')}
                    >
                      Chỉ sổ: {activeWorkspaceName || 'Hiện tại'}
                    </button>
                  )}
                </div>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12.5,
                  color: 'var(--ink-primary)',
                  background: 'var(--bg-subtle)',
                  padding: '9px 10px',
                  borderRadius: 10,
                }}
              >
                <input
                  id="clear-reset-balances-checkbox"
                  type="checkbox"
                  checked={clearResetBalances}
                  onChange={(e) => setClearResetBalances(e.target.checked)}
                />
                <span>Đồng thời đặt số dư các ví về 0đ (bỏ chọn để giữ nguyên số dư hiện tại)</span>
              </label>

              <div>
                <label className="field-label" htmlFor="clear-confirm-input">
                  Gõ chữ <strong>XOA</strong> để xác nhận xóa:
                </label>
                <input
                  id="clear-confirm-input"
                  className="text-input"
                  type="text"
                  placeholder="Gõ XOA"
                  value={clearConfirmText}
                  onChange={(e) => setClearConfirmText(e.target.value)}
                  autoComplete="off"
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 8 }}>
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={clearingAll}
                  onClick={() => setShowClearModal(false)}
                >
                  Hủy
                </button>
                <button
                  id="confirm-clear-all-tx-btn"
                  type="submit"
                  className="primary-btn"
                  disabled={clearingAll}
                  style={{ background: 'var(--coral-700)' }}
                >
                  {clearingAll ? 'Đang xóa...' : 'Xác nhận xóa hết'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
