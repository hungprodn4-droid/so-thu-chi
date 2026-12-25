import { Router } from 'express';
import type { Response } from 'express';
import { getDb } from '../db/schema.ts';
import { provisionNewUserDefaults, seedSampleTransactionsForUser } from '../db/seedUser.ts';
import { requireAuth } from '../middleware/auth.ts';
import type { AuthedRequest } from '../middleware/auth.ts';
import {
  generateId,
  generatePairingCode,
  generateWebhookKey,
  hashPassword,
  signAuthToken,
  verifyPassword,
} from '../utils/crypto.ts';

export const authRouter = Router();

function getSystemSetting(key: string): string | null {
  const db = getDb();
  const row = db
    .prepare('SELECT value FROM system_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

function setSystemSetting(key: string, value: string): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO system_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

function getEffectiveInviteCode(): string {
  const fromDb = getSystemSetting('invite_code');
  if (fromDb !== null) return fromDb.trim();
  return (process.env.INVITE_CODE ?? '').trim();
}

function setAuthCookie(res: Response, token: string): void {
  res.cookie('sg_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && process.env.COOKIE_INSECURE !== '1',
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function serializeUserResponse(userId: string) {
  const db = getDb();
  const user = db
    .prepare(
      `SELECT id, email, display_name, is_owner, webhook_key, telegram_chat_id,
              telegram_link_code, telegram_link_expires_at, gemini_api_key, created_at
       FROM users WHERE id = ?`
    )
    .get(userId) as {
    id: string;
    email: string;
    display_name: string;
    is_owner: number;
    webhook_key: string;
    telegram_chat_id: string | null;
    telegram_link_code: string | null;
    telegram_link_expires_at: string | null;
    gemini_api_key: string | null;
    created_at: string;
  };

  const workspaces = db
    .prepare(
      `SELECT id, name, type, is_default, monthly_income_vnd
       FROM workspaces WHERE user_id = ? ORDER BY is_default DESC, created_at ASC`
    )
    .all(userId);

  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    isOwner: Boolean(user.is_owner),
    webhookKey: user.webhook_key,
    telegramLinked: Boolean(user.telegram_chat_id),
    telegramChatId: user.telegram_chat_id,
    telegramLinkCode: user.telegram_link_code,
    telegramLinkExpiresAt: user.telegram_link_expires_at,
    hasGeminiKey: Boolean(user.gemini_api_key && user.gemini_api_key.trim().length > 0),
    inviteCode: user.is_owner ? getEffectiveInviteCode() : undefined,
    hasTelegramBotToken: Boolean(
      (getSystemSetting('telegram_bot_token') || process.env.TELEGRAM_BOT_TOKEN || '').trim()
    ),
    workspaces,
  };
}

authRouter.get('/public-config', (_req, res) => {
  const inviteCode = getEffectiveInviteCode();
  const regMode = (getSystemSetting('registration_mode') || '').trim().toUpperCase();
  const db = getDb();
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  const registrationMode =
    regMode === 'CLOSED' || regMode === 'INVITE_ONLY' || regMode === 'OPEN'
      ? regMode
      : inviteCode.length > 0
        ? 'INVITE_ONLY'
        : 'OPEN';

  res.json({
    inviteRequired:
      countRow.cnt > 0 &&
      (registrationMode === 'INVITE_ONLY' || (registrationMode !== 'CLOSED' && inviteCode.length > 0)),
    registrationClosed: countRow.cnt > 0 && registrationMode === 'CLOSED',
    registrationMode,
    hasUsers: countRow.cnt > 0,
  });
});

authRouter.post('/register', (req, res) => {
  const { email, password, displayName, inviteCode, withSampleData } = req.body as {
    email?: string;
    password?: string;
    displayName?: string;
    inviteCode?: string;
    withSampleData?: boolean;
  };

  const cleanEmail = (email ?? '').trim().toLowerCase();
  const cleanName = (displayName ?? '').trim();

  if (!cleanEmail || !cleanEmail.includes('@')) {
    res.status(400).json({ error: 'Email không hợp lệ.' });
    return;
  }
  if (!password || password.length < 6) {
    res.status(400).json({ error: 'Mật khẩu cần ít nhất 6 ký tự.' });
    return;
  }
  if (!cleanName) {
    res.status(400).json({ error: 'Vui lòng nhập tên hiển thị.' });
    return;
  }

  const db = getDb();
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  const isFirstUser = countRow.cnt === 0;

  const regMode = (getSystemSetting('registration_mode') || '').trim().toUpperCase();
  if (!isFirstUser && regMode === 'CLOSED') {
    res.status(403).json({
      error: 'Chủ app đã tắt chế độ tự đăng ký. Vui lòng liên hệ quản trị viên để được cấp tài khoản.',
    });
    return;
  }

  const requiredInvite = getEffectiveInviteCode();
  if (!isFirstUser && (regMode === 'INVITE_ONLY' || (regMode !== 'OPEN' && requiredInvite.length > 0))) {
    if (!requiredInvite || (inviteCode ?? '').trim() !== requiredInvite) {
      res.status(403).json({ error: 'Mã mời bạn bè không chính xác.' });
      return;
    }
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'Email này đã được đăng ký.' });
    return;
  }

  const userId = generateId('usr');
  const now = new Date().toISOString();
  const pwHash = hashPassword(password);
  const webhookKey = generateWebhookKey();

  db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, is_owner, webhook_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(userId, cleanEmail, pwHash, cleanName, isFirstUser ? 1 : 0, webhookKey, now);

  provisionNewUserDefaults(db, userId, {
    withSampleTransactions: Boolean(withSampleData),
  });

  const token = signAuthToken(userId, cleanEmail);
  setAuthCookie(res, token);

  res.status(201).json({
    token,
    user: serializeUserResponse(userId),
  });
});

authRouter.post('/login', (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  const cleanEmail = (email ?? '').trim().toLowerCase();

  if (!cleanEmail || !password) {
    res.status(400).json({ error: 'Vui lòng nhập email và mật khẩu.' });
    return;
  }

  const db = getDb();
  const user = db
    .prepare('SELECT id, email, password_hash, is_disabled FROM users WHERE email = ?')
    .get(cleanEmail) as
    | { id: string; email: string; password_hash: string; is_disabled: number }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Email hoặc mật khẩu không đúng.' });
    return;
  }

  if (user.is_disabled) {
    res.status(403).json({ error: 'Tài khoản của bạn đang bị tạm khóa bởi quản trị viên.' });
    return;
  }

  const token = signAuthToken(user.id, user.email);
  setAuthCookie(res, token);

  res.json({
    token,
    user: serializeUserResponse(user.id),
  });
});

authRouter.post('/logout', (_req, res) => {
  res.clearCookie('sg_token', { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({
    user: serializeUserResponse(req.user!.id),
  });
});

authRouter.patch('/settings', requireAuth, (req: AuthedRequest, res) => {
  const { displayName, geminiApiKey, inviteCode, telegramBotToken } = req.body as {
    displayName?: string;
    geminiApiKey?: string | null;
    inviteCode?: string;
    telegramBotToken?: string;
  };

  const db = getDb();
  const userId = req.user!.id;

  if (typeof displayName === 'string' && displayName.trim()) {
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName.trim(), userId);
  }

  if (geminiApiKey !== undefined) {
    const cleanKey = geminiApiKey ? geminiApiKey.trim() : null;
    db.prepare('UPDATE users SET gemini_api_key = ? WHERE id = ?').run(cleanKey, userId);
  }

  if (req.user!.is_owner) {
    if (inviteCode !== undefined) {
      setSystemSetting('invite_code', inviteCode.trim());
    }
    if (telegramBotToken !== undefined) {
      setSystemSetting('telegram_bot_token', telegramBotToken.trim());
    }
  }

  res.json({
    user: serializeUserResponse(userId),
  });
});

authRouter.post('/webhook-key/rotate', requireAuth, (req: AuthedRequest, res) => {
  const newKey = generateWebhookKey();
  const db = getDb();
  db.prepare('UPDATE users SET webhook_key = ? WHERE id = ?').run(newKey, req.user!.id);
  res.json({
    webhookKey: newKey,
    user: serializeUserResponse(req.user!.id),
  });
});

authRouter.post('/telegram-link-code', requireAuth, (req: AuthedRequest, res) => {
  const code = generatePairingCode();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const db = getDb();
  db.prepare(
    'UPDATE users SET telegram_link_code = ?, telegram_link_expires_at = ? WHERE id = ?'
  ).run(code, expiresAt, req.user!.id);

  res.json({
    code,
    expiresAt,
  });
});

authRouter.post('/seed-demo', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  seedSampleTransactionsForUser(db, req.user!.id);
  res.json({ ok: true });
});
