import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  Download,
  Eye,
  KeyRound,
  Lock,
  Shield,
  Trash2,
  Unlock,
  UserPlus,
} from 'lucide-react';
import {
  apiFetch,
  formatShortDateTime,
  formatVnd,
  getStoredToken,
} from '../lib/api.ts';

interface AdminMember {
  id: string;
  email: string;
  displayName: string;
  isOwner: boolean;
  isDisabled: boolean;
  gmailConnected: boolean;
  telegramLinked: boolean;
  createdAt: string;
  walletCount: number;
  totalBalanceVnd: number;
  txCount: number;
  openDebtCount: number;
  lastTxAt: string | null;
}

interface AdminMemberSummary {
  user: {
    id: string;
    email: string;
    displayName: string;
    isOwner: boolean;
    isDisabled: boolean;
    createdAt: string;
  };
  accounts: Array<{
    id: string;
    name: string;
    kind: string;
    balance_vnd: number;
  }>;
  debts: Array<{
    id: string;
    kind: string;
    person_or_title: string;
    remaining_amount_vnd: number;
  }>;
  recentTransactions: Array<{
    id: string;
    type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
    amount_vnd: number;
    net_amount_vnd: number;
    note: string | null;
    counterparty: string | null;
    account_name: string;
    category_name: string | null;
    occurred_at: string;
    balance_after_vnd?: number | null;
  }>;
}

interface OwnerAdminPanelProps {
  onNotify: (msg: string) => void;
}

export const OwnerAdminPanel: React.FC<OwnerAdminPanelProps> = ({ onNotify }) => {
  const [members, setMembers] = useState<AdminMember[]>([]);
  const [regMode, setRegMode] = useState<'CLOSED' | 'INVITE_ONLY' | 'OPEN'>('INVITE_ONLY');
  const [inviteCode, setInviteCode] = useState('');
  const [loading, setLoading] = useState(true);

  // Create friend account modal
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPass, setNewPass] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdCredentialsText, setCreatedCredentialsText] = useState<string | null>(null);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<AdminMember | null>(null);
  const [resetPass, setResetPass] = useState('');

  // Inspect member data modal
  const [inspectData, setInspectData] = useState<AdminMemberSummary | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        config: { registrationMode: 'CLOSED' | 'INVITE_ONLY' | 'OPEN'; inviteCode: string };
        users: AdminMember[];
      }>('/api/admin/users');
      setMembers(res.users);
      setRegMode(res.config.registrationMode);
      setInviteCode(res.config.inviteCode);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải danh sách thành viên.');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const handleUpdateConfig = async (
    nextMode: 'CLOSED' | 'INVITE_ONLY' | 'OPEN',
    nextCode?: string
  ) => {
    try {
      const res = await apiFetch<{
        config: { registrationMode: 'CLOSED' | 'INVITE_ONLY' | 'OPEN'; inviteCode: string };
      }>('/api/admin/config', {
        method: 'PATCH',
        body: JSON.stringify({
          registrationMode: nextMode,
          ...(nextCode !== undefined ? { inviteCode: nextCode } : {}),
        }),
      });
      setRegMode(res.config.registrationMode);
      setInviteCode(res.config.inviteCode);
      onNotify(
        nextMode === 'CLOSED'
          ? 'Đã bật chế độ: Chỉ mình bạn mới được tạo tài khoản cho bạn bè!'
          : nextMode === 'INVITE_ONLY'
            ? 'Đã bật chế độ: Bạn bè cần có Mã mời mới đăng ký được.'
            : 'Đã mở đăng ký tự do.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật chế độ đăng ký.');
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const cleanEmail = newEmail.trim().toLowerCase();
      const cleanPass = newPass.trim();
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          displayName: newName.trim(),
          email: cleanEmail,
          password: cleanPass,
        }),
      });
      const shareText = `Link app Sổ Thu Chi: ${window.location.origin}\nEmail đăng nhập: ${cleanEmail}\nMật khẩu: ${cleanPass}`;
      setCreatedCredentialsText(shareText);
      setNewName('');
      setNewEmail('');
      setNewPass('');
      await loadAdminData();
      onNotify(`Đã tạo tài khoản cho ${cleanEmail}!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tạo tài khoản.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleLock = async (m: AdminMember) => {
    const nextDisabled = !m.isDisabled;
    if (
      nextDisabled &&
      !window.confirm(`Tạm khóa tài khoản "${m.displayName}" (${m.email})? Người này sẽ không đăng nhập được cho đến khi bạn mở lại.`)
    ) {
      return;
    }
    try {
      await apiFetch(`/api/admin/users/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDisabled: nextDisabled }),
      });
      await loadAdminData();
      onNotify(nextDisabled ? `Đã khóa tài khoản ${m.displayName}.` : `Đã mở khóa ${m.displayName}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || resetPass.trim().length < 6) {
      onNotify('Mật khẩu mới cần ít nhất 6 ký tự.');
      return;
    }
    try {
      await apiFetch(`/api/admin/users/${resetTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword: resetPass.trim() }),
      });
      onNotify(`Đã đổi mật khẩu mới cho ${resetTarget.displayName}!`);
      setResetTarget(null);
      setResetPass('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đổi mật khẩu.');
    }
  };

  const handleInspect = async (m: AdminMember) => {
    setInspectLoading(true);
    try {
      const res = await apiFetch<AdminMemberSummary>(`/api/admin/users/${m.id}/summary`);
      setInspectData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xem dữ liệu thành viên.');
    } finally {
      setInspectLoading(false);
    }
  };

  const handleDownloadMemberBackup = async (m: AdminMember) => {
    try {
      const token = getStoredToken();
      const resp = await fetch(`/api/admin/users/${m.id}/backup`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!resp.ok) throw new Error('Lỗi tải sao lưu.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `so-thu-chi-${m.email.replace(/[^a-z0-9]/gi, '-')}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(`Đã tải file sao lưu dữ liệu của ${m.displayName}!`);
    } catch {
      onNotify('Không thể tải file sao lưu.');
    }
  };

  const handleClearMemberData = async (mId: string, name: string) => {
    if (
      !window.confirm(
        `Xóa sạch toàn bộ giao dịch & sổ nợ của "${name}" và đưa số dư ví về 0đ? (Tài khoản vẫn giữ nguyên.)`
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/admin/users/${mId}/clear-data`, { method: 'POST' });
      onNotify(`Đã làm sạch dữ liệu của ${name}.`);
      setInspectData(null);
      await loadAdminData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xóa dữ liệu.');
    }
  };

  const handleDeleteMember = async (m: AdminMember) => {
    if (
      !window.confirm(
        `XÓA VĨNH VIỄN tài khoản "${m.displayName}" (${m.email}) cùng toàn bộ ví & giao dịch của họ? Hành động này không thể hoàn tác!`
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/admin/users/${m.id}`, { method: 'DELETE' });
      onNotify(`Đã xóa tài khoản ${m.displayName}.`);
      await loadAdminData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa tài khoản.');
    }
  };

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      onNotify(`Đã sao chép ${label}!`);
    } catch {
      onNotify('Không thể tự copy — hãy bôi đen sao chép thủ công.');
    }
  };

  return (
    <section
      className="surface-card"
      style={{ border: '1.5px solid rgba(238, 77, 45, 0.35)' }}
    >
      <div className="section-heading" style={{ marginBottom: 8 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--brand-orange)' }}>
          <Shield size={16} />
          Quản trị Bạn bè &amp; Dữ liệu ({members.length})
        </span>
        <button
          id="admin-open-create-btn"
          type="button"
          className="primary-btn"
          style={{ height: 30, padding: '0 10px', fontSize: 12 }}
          onClick={() => {
            setCreatedCredentialsText(null);
            setShowCreate(true);
          }}
        >
          <UserPlus size={13} /> Tạo tài khoản
        </button>
      </div>

      {/* Registration Access Control */}
      <div
        style={{
          background: 'var(--bg-subtle)',
          borderRadius: 10,
          padding: 10,
          marginBottom: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-secondary)' }}>
          Chế độ tham gia của bạn bè:
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
          {(
            [
              ['CLOSED', '🔒 Chỉ tôi tạo'],
              ['INVITE_ONLY', '🔑 Mã mời'],
              ['OPEN', '🌐 Tự do'],
            ] as const
          ).map(([modeKey, label]) => (
            <button
              key={modeKey}
              type="button"
              className={regMode === modeKey ? 'primary-btn' : 'secondary-btn'}
              style={{ height: 32, padding: '0 6px', fontSize: 11.5 }}
              onClick={() => void handleUpdateConfig(modeKey)}
            >
              {label}
            </button>
          ))}
        </div>

        {regMode === 'INVITE_ONLY' && (
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="text-input"
              type="text"
              placeholder="Đặt mã mời (VD: HUNG2026)"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              style={{ height: 34, fontSize: 12.5 }}
            />
            <button
              type="button"
              className="secondary-btn"
              style={{ height: 34, fontSize: 12, flexShrink: 0 }}
              onClick={() => void handleUpdateConfig('INVITE_ONLY', inviteCode)}
            >
              Lưu mã
            </button>
          </div>
        )}
      </div>

      {/* Member List */}
      {loading && members.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 14, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          Đang tải danh sách thành viên...
        </div>
      ) : (
        <div className="tx-list">
          {members.map((m) => (
            <div
              key={m.id}
              className="tx-item"
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13.5 }}>{m.displayName}</strong>
                    {m.isOwner ? (
                      <span
                        className="tx-badge"
                        style={{ background: 'var(--brand-orange-soft)', color: 'var(--brand-orange)', fontWeight: 700 }}
                      >
                        👑 Chủ app
                      </span>
                    ) : m.isDisabled ? (
                      <span
                        className="tx-badge"
                        style={{ background: 'var(--coral-100)', color: 'var(--coral-700)', fontWeight: 700 }}
                      >
                        🔒 Đang khóa
                      </span>
                    ) : (
                      <span
                        className="tx-badge"
                        style={{ background: 'var(--brand-teal-soft)', color: 'var(--brand-teal)', fontWeight: 700 }}
                      >
                        Hoạt động
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    {m.email}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-tertiary)', marginTop: 2 }} className="num">
                    {m.walletCount} ví • {m.txCount} GD • Tổng dư:{' '}
                    <strong style={{ color: 'var(--ink-primary)' }}>{formatVnd(m.totalBalanceVnd)}</strong>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ height: 28, padding: '0 8px', fontSize: 11.5 }}
                  disabled={inspectLoading}
                  onClick={() => void handleInspect(m)}
                >
                  <Eye size={12} /> Xem dữ liệu
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ height: 28, padding: '0 8px', fontSize: 11.5 }}
                  onClick={() => void handleDownloadMemberBackup(m)}
                >
                  <Download size={12} /> Sao lưu
                </button>
                {!m.isOwner && (
                  <>
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ height: 28, padding: '0 8px', fontSize: 11.5 }}
                      onClick={() => {
                        setResetTarget(m);
                        setResetPass('');
                      }}
                    >
                      <KeyRound size={12} /> Đổi MK
                    </button>
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ height: 28, padding: '0 8px', fontSize: 11.5 }}
                      onClick={() => void handleToggleLock(m)}
                    >
                      {m.isDisabled ? <Unlock size={12} /> : <Lock size={12} />}
                      {m.isDisabled ? 'Mở khóa' : 'Khóa'}
                    </button>
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ height: 28, padding: '0 8px', fontSize: 11.5, color: 'var(--coral-700)' }}
                      onClick={() => void handleDeleteMember(m)}
                    >
                      <Trash2 size={12} /> Xóa
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal: Create Friend Account */}
      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="form-stack">
              <div className="section-heading">
                <span>👤 Tạo tài khoản cho bạn bè</span>
                <button type="button" onClick={() => setShowCreate(false)}>
                  ✕
                </button>
              </div>

              {createdCredentialsText ? (
                <>
                  <div style={{ fontSize: 12.5, color: 'var(--brand-teal)', fontWeight: 700 }}>
                    ✅ Đã tạo tài khoản thành công! Gửi thông tin này cho bạn của bạn:
                  </div>
                  <pre className="code-snippet" style={{ whiteSpace: 'pre-wrap' }}>
                    {createdCredentialsText}
                  </pre>
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => void copyText(createdCredentialsText, 'thông tin đăng nhập')}
                  >
                    <Copy size={14} /> Sao chép gửi Zalo
                  </button>
                </>
              ) : (
                <form className="form-stack" onSubmit={handleCreateMember}>
                  <input
                    className="text-input"
                    type="text"
                    placeholder="Tên bạn bè (VD: Minh Khang)"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    required
                  />
                  <input
                    className="text-input"
                    type="email"
                    placeholder="Email đăng nhập (VD: khang@gmail.com)"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    required
                  />
                  <input
                    className="text-input"
                    type="text"
                    placeholder="Mật khẩu ban đầu (tối thiểu 6 ký tự)"
                    value={newPass}
                    onChange={(e) => setNewPass(e.target.value)}
                    minLength={6}
                    required
                  />
                  <button type="submit" className="primary-btn" disabled={creating}>
                    {creating ? 'Đang tạo...' : 'Tạo tài khoản ngay'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Reset Friend Password */}
      {resetTarget && (
        <div className="modal-backdrop" onClick={() => setResetTarget(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <form className="form-stack" onSubmit={handleResetPassword}>
              <div className="section-heading">
                <span>🔑 Đặt lại mật khẩu: {resetTarget.displayName}</span>
                <button type="button" onClick={() => setResetTarget(null)}>
                  ✕
                </button>
              </div>
              <input
                className="text-input"
                type="text"
                placeholder="Nhập mật khẩu mới (tối thiểu 6 ký tự)"
                value={resetPass}
                onChange={(e) => setResetPass(e.target.value)}
                minLength={6}
                required
                autoFocus
              />
              <button type="submit" className="primary-btn">
                Lưu mật khẩu mới
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Inspect Member Wallets & Recent Transactions */}
      {inspectData && (
        <div className="modal-backdrop" onClick={() => setInspectData(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="form-stack">
              <div className="section-heading">
                <span>👁️ Dữ liệu: {inspectData.user.displayName}</span>
                <button type="button" onClick={() => setInspectData(null)}>
                  ✕
                </button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {inspectData.user.email}
              </div>

              <div style={{ fontWeight: 700, fontSize: 12.5, marginTop: 4 }}>
                Ví &amp; Thẻ ({inspectData.accounts.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {inspectData.accounts.map((a) => (
                  <div
                    key={a.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12.5,
                      background: 'var(--bg-subtle)',
                      padding: '7px 10px',
                      borderRadius: 8,
                    }}
                  >
                    <span>{a.name}</span>
                    <strong className="num">{formatVnd(a.balance_vnd)}</strong>
                  </div>
                ))}
              </div>

              <div style={{ fontWeight: 700, fontSize: 12.5, marginTop: 6 }}>
                Giao dịch gần nhất ({inspectData.recentTransactions.length})
              </div>
              {inspectData.recentTransactions.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  Chưa có giao dịch nào.
                </div>
              ) : (
                <div className="tx-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
                  {inspectData.recentTransactions.map((tx) => (
                    <div key={tx.id} className="tx-item">
                      <div className="tx-main">
                        <div className="tx-title">{tx.note || tx.counterparty || 'Giao dịch'}</div>
                        <div className="tx-sub">
                          <span>{tx.account_name}</span>
                          <span>•</span>
                          <span>{formatShortDateTime(tx.occurred_at)}</span>
                        </div>
                        {typeof tx.balance_after_vnd === 'number' && (
                          <div style={{ fontSize: 11, color: 'var(--ink-tertiary)' }} className="num">
                            Dư ví: <strong>{formatVnd(tx.balance_after_vnd)}</strong>
                          </div>
                        )}
                      </div>
                      <div className="tx-amount-col">
                        <div className={`tx-amount ${tx.type.toLowerCase()}`}>
                          {tx.type === 'EXPENSE'
                            ? `-${formatVnd(tx.net_amount_vnd)}`
                            : tx.type === 'INCOME'
                              ? `+${formatVnd(tx.net_amount_vnd)}`
                              : formatVnd(tx.amount_vnd)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!inspectData.user.isOwner && (
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ color: 'var(--coral-700)', marginTop: 4 }}
                  onClick={() =>
                    void handleClearMemberData(inspectData.user.id, inspectData.user.displayName)
                  }
                >
                  <Trash2 size={13} /> Xóa trắng giao dịch &amp; đưa số dư về 0đ
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
