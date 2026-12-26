import React, { useEffect, useState } from 'react';
import { BookOpenCheck } from 'lucide-react';
import { apiFetch, setStoredToken } from '../lib/api.ts';
import type { UserProfile } from '../types.ts';

interface AuthPageProps {
  onAuthenticated: (user: UserProfile) => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [withSampleData, setWithSampleData] = useState(true);
  const [inviteRequired, setInviteRequired] = useState(false);
  const [registrationClosed, setRegistrationClosed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inv = params.get('invite');
    if (inv) setInviteCode(inv);

    apiFetch<{
      inviteRequired: boolean;
      registrationClosed?: boolean;
      hasUsers: boolean;
    }>('/api/auth/public-config')
      .then((cfg) => {
        setInviteRequired(cfg.inviteRequired);
        setRegistrationClosed(Boolean(cfg.registrationClosed));
        if (cfg.registrationClosed || (cfg.hasUsers && !inv)) {
          setMode('login');
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (mode === 'register') {
        const res = await apiFetch<{ token: string; user: UserProfile }>(
          '/api/auth/register',
          {
            method: 'POST',
            body: JSON.stringify({
              email,
              password,
              displayName,
              inviteCode,
              withSampleData,
            }),
          }
        );
        setStoredToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ token: string; user: UserProfile }>(
          '/api/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          }
        );
        setStoredToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-screen">
      <header style={{ textAlign: 'center' }}>
        <div
          style={{
            width: 62,
            height: 62,
            borderRadius: 18,
            background: 'var(--brand-fab-bg)',
            color: 'var(--brand-fab-ink)',
            border: '2px solid var(--frame-border)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 12,
            boxShadow: 'var(--shadow-hero)',
          }}
        >
          <BookOpenCheck size={30} />
        </div>
        <h1 className="page-h1" style={{ fontSize: 24, fontWeight: 800 }}>
          Sổ Thu Chi
        </h1>
        <p className="page-subtitle">
          Tự đọc thông báo ngân hàng • Lịch thu chi cả tháng • Sổ nợ &amp; thẻ tín dụng
        </p>
      </header>

      <section className="surface-card">
        <div className="underline-tabs" style={{ marginBottom: 14, padding: 0 }}>
          <button
            id="auth-tab-login"
            type="button"
            className={`u-tab ${mode === 'login' ? 'active' : ''}`}
            style={{ flex: 1, textAlign: 'center' }}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Đăng nhập
          </button>
          {!registrationClosed && (
            <button
              id="auth-tab-register"
              type="button"
              className={`u-tab ${mode === 'register' ? 'active' : ''}`}
              style={{ flex: 1, textAlign: 'center' }}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
            >
              Tạo sổ mới
            </button>
          )}
        </div>

        {error && (
          <div className="alert-banner critical" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}

        <form className="form-stack" onSubmit={handleSubmit}>
          {mode === 'register' && (
            <div>
              <label className="field-label" htmlFor="auth-name-input">
                Tên của bạn
              </label>
              <input
                id="auth-name-input"
                className="text-input"
                type="text"
                placeholder="VD: Minh Anh"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="auth-email-input">
              Email cá nhân
            </label>
            <input
              id="auth-email-input"
              className="text-input"
              type="email"
              placeholder="banbe@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="field-label" htmlFor="auth-password-input">
              Mật khẩu (từ 6 ký tự)
            </label>
            <input
              id="auth-password-input"
              className="text-input"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
            />
          </div>

          {mode === 'register' && (inviteRequired || inviteCode.length > 0) && (
            <div>
              <label className="field-label" htmlFor="auth-invite-input">
                Mã mời bạn bè
              </label>
              <input
                id="auth-invite-input"
                className="text-input"
                type="text"
                placeholder="Nhập mã mời"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                required={inviteRequired}
              />
            </div>
          )}

          {mode === 'register' && (
            <label
              htmlFor="auth-sample-checkbox"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                fontSize: 12.5,
                color: 'var(--ink-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                id="auth-sample-checkbox"
                type="checkbox"
                checked={withSampleData}
                onChange={(e) => setWithSampleData(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>Có sẵn dữ liệu mẫu để bấm dùng thử ngay</span>
            </label>
          )}

          <button
            id="auth-submit-btn"
            type="submit"
            className="primary-btn"
            disabled={loading}
            style={{ width: '100%', marginTop: 4 }}
          >
            {loading
              ? 'Đang mở...'
              : mode === 'register'
                ? 'Tạo Sổ Thu Chi'
                : 'Vào Sổ Thu Chi'}
          </button>
        </form>
      </section>
    </main>
  );
};
