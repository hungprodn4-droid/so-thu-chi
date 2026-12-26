import React, { useEffect, useState } from 'react';
import {
  Copy,
  Download,
  FileSpreadsheet,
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
  UI_STYLE_OPTIONS,
  UI_ZOOM_STEPS,
  type BrandColor,
  type ThemeMode,
  type UiStyle,
  type UiZoomPercent,
} from '../lib/theme.ts';
import { getWalletVisual } from '../lib/walletStyles.ts';
import type { Account, UserProfile, Workspace } from '../types.ts';

interface ConnectAndSimulatorPageProps {
  user: UserProfile;
  activeWorkspaceId?: string;
  activeWorkspaceName?: string;
  accounts?: Account[];
  workspaces?: Workspace[];
  theme?: ThemeMode;
  uiStyle?: UiStyle;
  brandColor?: BrandColor;
  uiZoom?: UiZoomPercent;
  onToggleTheme?: () => void;
  onSelectUiStyle?: (style: UiStyle) => void;
  onSelectBrandColor?: (brand: BrandColor) => void;
  onSelectUiZoom?: (zoom: UiZoomPercent) => void;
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
  accounts = [],
  workspaces = [],
  theme = 'light',
  uiStyle = 'crisp',
  brandColor = 'gold',
  uiZoom = 110,
  onToggleTheme,
  onSelectUiStyle,
  onSelectBrandColor,
  onSelectUiZoom,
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

  // Flexible Delete Transactions modal state (ACCOUNTS checkbox selection, WORKSPACE, or ALL)
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearScope, setClearScope] = useState<'ACCOUNTS' | 'WORKSPACE' | 'ALL'>('ACCOUNTS');
  const [clearSelectedAccountIds, setClearSelectedAccountIds] = useState<string[]>([]);
  const [clearResetBalances, setClearResetBalances] = useState(false);
  const [clearConfirmText, setClearConfirmText] = useState('');
  const [clearingAll, setClearingAll] = useState(false);

  // MB Bank CSV Statement Importer modal state
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvAccountId, setCsvAccountId] = useState('');
  const [csvFileName, setCsvFileName] = useState('');
  const [csvRawText, setCsvRawText] = useState('');
  const [csvSelfAsTransfer, setCsvSelfAsTransfer] = useState(true);
  const [csvSyncBalance, setCsvSyncBalance] = useState(true);
  const [importingCsv, setImportingCsv] = useState(false);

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
    if (clearScope === 'ACCOUNTS' && clearSelectedAccountIds.length === 0) {
      onNotify('Vui lòng tích chọn ít nhất 1 ví hoặc thẻ cần xóa giao dịch.');
      return;
    }
    const norm = clearConfirmText
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (norm !== 'XOA') {
      onNotify('Vui lòng gõ chữ XOA vào ô xác nhận để xóa giao dịch.');
      return;
    }

    setClearingAll(true);
    try {
      const res = await apiFetch<{
        deletedTransactions: number;
        resetBalancesToZero: boolean;
        accountNames?: string[];
      }>('/api/finance/transactions/clear-all', {
        method: 'POST',
        body: JSON.stringify({
          scope: clearScope,
          workspaceId: clearScope === 'WORKSPACE' ? activeWorkspaceId : undefined,
          accountIds: clearScope === 'ACCOUNTS' ? clearSelectedAccountIds : undefined,
          resetBalancesToZero: clearResetBalances,
        }),
      });
      setShowClearModal(false);
      setClearConfirmText('');
      setClearResetBalances(false);
      await onRefreshFinance();
      const targetDesc =
        clearScope === 'ACCOUNTS' && res.accountNames?.length
          ? ` từ ${res.accountNames.join(', ')}`
          : '';
      onNotify(
        res.resetBalancesToZero
          ? `Đã xóa ${res.deletedTransactions} giao dịch${targetDesc} và đặt số dư về 0đ!`
          : `Đã xóa ${res.deletedTransactions} giao dịch${targetDesc} (giữ nguyên số dư)!`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa dữ liệu giao dịch.');
    } finally {
      setClearingAll(false);
    }
  };

  const handleImportCsvStatement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvAccountId) {
      onNotify('Vui lòng chọn ví ngân hàng để nạp sao kê.');
      return;
    }
    if (!csvRawText.trim()) {
      onNotify('Vui lòng chọn file sao kê MB Bank (.csv).');
      return;
    }
    setImportingCsv(true);
    try {
      const res = await apiFetch<{
        result: {
          importedCount: number;
          skippedDuplicateCount: number;
          expenseCount: number;
          incomeCount: number;
          transferCount: number;
        };
      }>('/api/finance/import-statement-csv', {
        method: 'POST',
        body: JSON.stringify({
          accountId: csvAccountId,
          csvText: csvRawText,
          treatSelfTransfersAsTransfer: csvSelfAsTransfer,
          syncClosingBalance: csvSyncBalance,
        }),
      });
      setShowCsvModal(false);
      setCsvRawText('');
      setCsvFileName('');
      await onRefreshFinance();
      onNotify(
        `Đã nạp ${res.result.importedCount} giao dịch (${res.result.expenseCount} chi, ${res.result.incomeCount} thu, ${res.result.transferCount} chuyển ví${
          res.result.skippedDuplicateCount > 0
            ? `, bỏ qua ${res.result.skippedDuplicateCount} trùng`
            : ''
        })!`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể nhập file sao kê CSV.');
    } finally {
      setImportingCsv(false);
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

      {/* Personalization Studio: Accessibility Zoom, 4 UI Styles, 8 Brand Colors & Light/Dark */}
      <section className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontWeight: 900, fontSize: 'var(--fs-section)' }}>
              ✨ Cá nhân hóa Giao diện
            </div>
            <div style={{ fontSize: 'var(--fs-sub)', color: 'var(--ink-secondary)', marginTop: 2 }}>
              Tự chỉnh cỡ chữ, kiểu giao diện &amp; màu sắc theo ý thích
            </div>
          </div>
          {onToggleTheme && (
            <button
              id="utilities-theme-toggle-btn"
              type="button"
              className="secondary-btn"
              style={{ flexShrink: 0 }}
              onClick={onToggleTheme}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              {theme === 'dark' ? 'Sáng' : 'Tối'}
            </button>
          )}
        </div>

        {/* 1. Accessibility Zoom (90% - 140%) for Weak Eyesight */}
        {onSelectUiZoom && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 800, fontSize: 'var(--fs-sub)' }}>
                🔍 Phóng to chữ &amp; giao diện (Mắt yếu)
              </span>
              <span className="tx-badge num">{uiZoom}%</span>
            </div>

            <div className="zoom-control-bar">
              <button
                id="ui-zoom-minus-btn"
                type="button"
                className="zoom-step-btn"
                disabled={uiZoom <= UI_ZOOM_STEPS[0]}
                onClick={() => {
                  const idx = UI_ZOOM_STEPS.indexOf(uiZoom);
                  if (idx > 0) onSelectUiZoom(UI_ZOOM_STEPS[idx - 1]);
                }}
                aria-label="Thu nhỏ chữ và giao diện"
              >
                −
              </button>

              <div style={{ textAlign: 'center', flex: 1 }}>
                <div style={{ fontWeight: 900, fontSize: 'var(--fs-title)' }} className="num">
                  {uiZoom}% —{' '}
                  {uiZoom <= 90
                    ? 'Nhỏ gọn'
                    : uiZoom === 100
                      ? 'Tiêu chuẩn'
                      : uiZoom === 110
                        ? 'Chữ To'
                        : uiZoom === 120
                          ? 'Rất To'
                          : uiZoom === 130
                            ? 'Mắt yếu'
                            : 'Cực đại'}
                </div>
                <div style={{ fontSize: 'calc(11px * var(--zoom-factor))', color: 'var(--ink-secondary)' }}>
                  Bấm − / + để phóng to cả chữ lẫn nút bấm
                </div>
              </div>

              <button
                id="ui-zoom-plus-btn"
                type="button"
                className="zoom-step-btn"
                disabled={uiZoom >= UI_ZOOM_STEPS[UI_ZOOM_STEPS.length - 1]}
                onClick={() => {
                  const idx = UI_ZOOM_STEPS.indexOf(uiZoom);
                  if (idx < UI_ZOOM_STEPS.length - 1) onSelectUiZoom(UI_ZOOM_STEPS[idx + 1]);
                }}
                aria-label="Phóng to chữ và giao diện"
              >
                +
              </button>
            </div>

            {/* Quick Zoom Presets */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
              {(
                [
                  [100, '100% Vừa'],
                  [110, '110% To'],
                  [130, '130% Rất to'],
                  [140, '140% Tối đa'],
                ] as const
              ).map(([pct, lbl]) => (
                <button
                  key={pct}
                  type="button"
                  className={uiZoom === pct ? 'primary-btn' : 'secondary-btn'}
                  style={{ minHeight: 34, padding: '4px 4px', fontSize: 12 }}
                  onClick={() => {
                    onSelectUiZoom(pct);
                    onNotify(`Đã chỉnh độ phóng to giao diện: ${pct}%`);
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Live Readability Preview */}
            <div
              style={{
                background: 'var(--bg-subtle)',
                border: '1.5px dashed var(--hairline-strong)',
                borderRadius: 12,
                padding: '9px 12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <div>
                <div className="tx-title">🍜 Phở Bò Tái Nạm (Mẫu xem thử)</div>
                <div className="tx-sub">MB Bank • Ăn uống • 12:15</div>
              </div>
              <div className="tx-amount expense">-65,000đ</div>
            </div>
          </div>
        )}

        {/* 2. 4 UI Style Packs */}
        {onSelectUiStyle && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ fontWeight: 800, fontSize: 'var(--fs-sub)' }}>
              🖼️ Chọn bộ giao diện (4 phong cách)
            </div>
            <div className="ui-style-grid">
              {UI_STYLE_OPTIONS.map((st) => {
                const active = st.id === uiStyle;
                return (
                  <button
                    key={st.id}
                    type="button"
                    className={`ui-style-card ${active ? 'active' : ''}`}
                    onClick={() => {
                      onSelectUiStyle(st.id);
                      onNotify(`Đã đổi sang bộ giao diện: ${st.label}`);
                    }}
                  >
                    <span style={{ fontWeight: 900, fontSize: 'var(--fs-sub)' }}>{st.label}</span>
                    <span style={{ fontSize: 12, opacity: 0.85, lineHeight: 1.3 }}>{st.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 3. 8 Signature Brand Colors */}
        {onSelectBrandColor && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ fontWeight: 800, fontSize: 'var(--fs-sub)' }}>
              🎨 Màu sắc cá nhân hóa (8 tông màu):{' '}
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
                      onNotify(`Đã đổi tông màu sang ${opt.label}!`);
                    }}
                    title={opt.tagline}
                  >
                    <span
                      className="brand-swatch-dot"
                      style={{ background: opt.swatch, borderColor: opt.swatchBorder }}
                    />
                    <span style={{ lineHeight: 1.15, textAlign: 'center' }}>
                      {opt.label}
                    </span>
                  </button>
                );
              })}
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
              padding: '8px 14px',
            }}
            onClick={onOpenBudget}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <PieChart size={17} />
              <span>Ngân sách, Danh mục &amp; Quy tắc tự phân loại</span>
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

        {/* MB Bank Statement CSV Importer Row */}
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
            <div style={{ fontWeight: 800, fontSize: 'var(--fs-sub)', color: 'var(--brand-teal)' }}>
              📄 Nhập sao kê MB Bank (.csv)
            </div>
            <div style={{ fontSize: 'calc(11.5px * var(--zoom-factor))', color: 'var(--ink-secondary)', marginTop: 2 }}>
              Tự tách trả sao kê thẻ, tự chuyển ví nội bộ, chống trùng &amp; khớp số dư lịch sử.
            </div>
          </div>
          <button
            id="open-import-csv-btn"
            type="button"
            className="secondary-btn"
            style={{
              flexShrink: 0,
              color: 'var(--brand-teal)',
              borderColor: 'var(--brand-teal)',
            }}
            onClick={() => {
              const firstBank =
                accounts.find((a) => a.workspace_id === activeWorkspaceId && a.kind === 'BANK') ??
                accounts.find((a) => a.kind === 'BANK') ??
                accounts[0];
              setCsvAccountId(firstBank?.id ?? '');
              setCsvRawText('');
              setCsvFileName('');
              setCsvSelfAsTransfer(true);
              setCsvSyncBalance(true);
              setShowCsvModal(true);
            }}
          >
            <FileSpreadsheet size={15} />
            Nhập CSV
          </button>
        </div>

        {/* Flexible Delete Transactions Danger Row */}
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
            <div style={{ fontWeight: 800, fontSize: 'var(--fs-sub)', color: 'var(--coral-700)' }}>
              🗑️ Xóa dữ liệu giao dịch (Tùy chọn Ví / Thẻ)
            </div>
            <div style={{ fontSize: 'calc(11.5px * var(--zoom-factor))', color: 'var(--ink-secondary)', marginTop: 2 }}>
              Tích chọn xóa riêng từng ví/thẻ, trừ thẻ tín dụng, hoặc xóa tất cả.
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
              setClearScope(accounts.length > 0 ? 'ACCOUNTS' : 'ALL');
              setClearSelectedAccountIds(
                accounts.filter((a) => a.kind !== 'CREDIT').map((a) => a.id)
              );
              setClearResetBalances(false);
              setClearConfirmText('');
              setShowClearModal(true);
            }}
          >
            <Trash2 size={15} />
            Xóa GD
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

      {/* Flexible Multi-Option Delete Transactions Modal */}
      {showClearModal && (
        <div className="modal-backdrop" onClick={() => !clearingAll && setShowClearModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleClearAllTransactions}>
              <div className="section-heading">
                <span style={{ color: 'var(--coral-700)' }}>🗑️ Xóa dữ liệu giao dịch</span>
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => setShowClearModal(false)}
                >
                  ✕
                </button>
              </div>

              <div className="danger-callout">
                <strong>Lưu ý:</strong> Thao tác này không thể hoàn tác. Nên bấm{' '}
                <strong>Sao lưu</strong> trước nếu cần giữ lịch sử cũ. Ví, Danh mục &amp; Cài đặt
                vẫn được giữ nguyên.
              </div>

              <div>
                <label className="field-label">Chọn phạm vi xóa</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  <button
                    type="button"
                    className={clearScope === 'ACCOUNTS' ? 'primary-btn' : 'secondary-btn'}
                    style={{
                      minHeight: 38,
                      padding: '4px 6px',
                      fontSize: 12.5,
                      ...(clearScope === 'ACCOUNTS'
                        ? { background: 'var(--coral-700)', color: '#ffffff' }
                        : {}),
                    }}
                    onClick={() => setClearScope('ACCOUNTS')}
                  >
                    Tích chọn Ví
                  </button>
                  {activeWorkspaceId && (
                    <button
                      type="button"
                      className={clearScope === 'WORKSPACE' ? 'primary-btn' : 'secondary-btn'}
                      style={{
                        minHeight: 38,
                        padding: '4px 6px',
                        fontSize: 12.5,
                        ...(clearScope === 'WORKSPACE'
                          ? { background: 'var(--coral-700)', color: '#ffffff' }
                          : {}),
                      }}
                      onClick={() => setClearScope('WORKSPACE')}
                    >
                      Sổ hiện tại
                    </button>
                  )}
                  <button
                    type="button"
                    className={clearScope === 'ALL' ? 'primary-btn' : 'secondary-btn'}
                    style={{
                      minHeight: 38,
                      padding: '4px 6px',
                      fontSize: 12.5,
                      ...(clearScope === 'ALL'
                        ? { background: 'var(--coral-700)', color: '#ffffff' }
                        : {}),
                    }}
                    onClick={() => setClearScope('ALL')}
                  >
                    Xóa tất cả
                  </button>
                </div>
              </div>

              {/* Per-Wallet / Card Checkbox Picker with 3 Quick-Select Buttons */}
              {clearScope === 'ACCOUNTS' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      className="quick-chip"
                      onClick={() => setClearSelectedAccountIds(accounts.map((a) => a.id))}
                    >
                      Chọn tất cả ({accounts.length})
                    </button>
                    <button
                      type="button"
                      className="quick-chip"
                      onClick={() =>
                        setClearSelectedAccountIds(
                          accounts.filter((a) => a.kind === 'CREDIT').map((a) => a.id)
                        )
                      }
                    >
                      💳 Chỉ Thẻ tín dụng
                    </button>
                    <button
                      type="button"
                      className="quick-chip selected"
                      onClick={() =>
                        setClearSelectedAccountIds(
                          accounts.filter((a) => a.kind !== 'CREDIT').map((a) => a.id)
                        )
                      }
                    >
                      🛡️ Tất cả TRỪ Thẻ TD
                    </button>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      maxHeight: 200,
                      overflowY: 'auto',
                      paddingRight: 2,
                    }}
                  >
                    {accounts.map((acc) => {
                      const checked = clearSelectedAccountIds.includes(acc.id);
                      const vis = getWalletVisual(acc.kind, acc.name, acc.id, acc.color);
                      const isDark = theme === 'dark';
                      const wsName =
                        workspaces.find((w) => w.id === acc.workspace_id)?.name ?? '';
                      return (
                        <label
                          key={acc.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '8px 10px',
                            borderRadius: 11,
                            background: checked
                              ? isDark
                                ? vis.bgDark
                                : vis.bgLight
                              : 'var(--bg-subtle)',
                            border: checked
                              ? `1.5px solid ${vis.accent}`
                              : '1.5px solid var(--hairline)',
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setClearSelectedAccountIds((prev) =>
                                e.target.checked
                                  ? [...prev, acc.id]
                                  : prev.filter((id) => id !== acc.id)
                              );
                            }}
                          />
                          <span style={{ fontSize: 17 }}>{vis.icon}</span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 800, fontSize: 'var(--fs-sub)' }}>
                              {acc.name}
                            </div>
                            <div
                              style={{
                                fontSize: 'calc(11px * var(--zoom-factor))',
                                color: 'var(--ink-secondary)',
                              }}
                            >
                              {vis.kindLabel}
                              {wsName ? ` • Sổ ${wsName}` : ''}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 'var(--fs-sub)',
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
                <span>
                  Đồng thời đặt số dư các ví {clearScope === 'ACCOUNTS' ? 'đã tích chọn' : ''} về
                  0đ (bỏ chọn để giữ nguyên số dư hiện tại)
                </span>
              </label>

              <div>
                <label className="field-label" htmlFor="clear-confirm-input">
                  Gõ chữ <strong>XOA</strong> để xác nhận:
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
                  disabled={
                    clearingAll ||
                    (clearScope === 'ACCOUNTS' && clearSelectedAccountIds.length === 0)
                  }
                  style={{ background: 'var(--coral-700)', color: '#ffffff' }}
                >
                  {clearingAll
                    ? 'Đang xóa...'
                    : clearScope === 'ACCOUNTS'
                      ? `Xóa GD của ${clearSelectedAccountIds.length} ví`
                      : clearScope === 'WORKSPACE'
                        ? `Xóa sổ ${activeWorkspaceName || 'này'}`
                        : 'Xác nhận xóa tất cả'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MB Bank Statement CSV Importer Modal */}
      {showCsvModal && (
        <div className="modal-backdrop" onClick={() => !importingCsv && setShowCsvModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleImportCsvStatement}>
              <div className="section-heading">
                <span>📄 Nhập sao kê MB Bank (.csv)</span>
                <button
                  type="button"
                  disabled={importingCsv}
                  onClick={() => setShowCsvModal(false)}
                >
                  ✕
                </button>
              </div>

              <div className="info-callout">
                Tải file <strong>Sao kê tài khoản (.csv)</strong> xuất từ MB Bank. Hệ thống tự lọc
                trả sao kê thẻ (0đ chi trùng), tự chuyển khoản nội bộ, chống trùng lặp và lưu đúng
                số dư lịch sử từng dòng.
              </div>

              <div>
                <label className="field-label" htmlFor="csv-target-wallet">
                  Ví nhận dữ liệu sao kê
                </label>
                <select
                  id="csv-target-wallet"
                  className="select-input"
                  value={csvAccountId}
                  onChange={(e) => setCsvAccountId(e.target.value)}
                  required
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.kind === 'CREDIT' ? 'Thẻ TD' : a.kind})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label" htmlFor="csv-file-input">
                  Chọn file CSV sao kê MB Bank
                </label>
                <input
                  id="csv-file-input"
                  className="text-input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setCsvFileName(file.name);
                    const reader = new FileReader();
                    reader.onload = () => {
                      setCsvRawText(String(reader.result ?? ''));
                    };
                    reader.readAsText(file, 'utf-8');
                  }}
                />
                {csvFileName && (
                  <div style={{ fontSize: 12, color: 'var(--brand-teal)', marginTop: 4, fontWeight: 700 }}>
                    ✓ Đã đọc file: {csvFileName} ({csvRawText.split('\n').length} dòng)
                  </div>
                )}
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 'var(--fs-sub)',
                  background: 'var(--bg-subtle)',
                  padding: '8px 10px',
                  borderRadius: 10,
                }}
              >
                <input
                  type="checkbox"
                  checked={csvSelfAsTransfer}
                  onChange={(e) => setCsvSelfAsTransfer(e.target.checked)}
                />
                <span>Xếp giao dịch tự chuyển cùng tên sang Chuyển ví (0đ Thu/Chi)</span>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 'var(--fs-sub)',
                  background: 'var(--bg-subtle)',
                  padding: '8px 10px',
                  borderRadius: 10,
                }}
              >
                <input
                  type="checkbox"
                  checked={csvSyncBalance}
                  onChange={(e) => setCsvSyncBalance(e.target.checked)}
                />
                <span>Tự cập nhật số dư ví theo Số dư cuối kỳ trong sao kê</span>
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 8 }}>
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={importingCsv}
                  onClick={() => setShowCsvModal(false)}
                >
                  Hủy
                </button>
                <button
                  id="confirm-import-csv-btn"
                  type="submit"
                  className="primary-btn"
                  disabled={importingCsv || !csvRawText.trim()}
                >
                  {importingCsv ? 'Đang nạp...' : 'Nạp sao kê ngay'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
