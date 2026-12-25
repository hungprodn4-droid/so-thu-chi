import { Router } from 'express';
import { getDb } from '../db/schema.ts';
import { provisionNewUserDefaults } from '../db/seedUser.ts';
import { attachHistoricalBalances } from '../engine/analytics.ts';
import { requireAuth, requireOwner } from '../middleware/auth.ts';
import type { AuthedRequest } from '../middleware/auth.ts';
import { generateId, generateWebhookKey, hashPassword } from '../utils/crypto.ts';

export const adminRouter = Router();

// Strictly restricted to the Owner account!
adminRouter.use(requireAuth, requireOwner);

function getSetting(key: string): string {
  const db = getDb();
  const row = db
    .prepare('SELECT value FROM system_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return (row?.value ?? '').trim();
}

function setSetting(key: string, value: string): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO system_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

adminRouter.get('/users', (_req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
         u.id,
         u.email,
         u.display_name,
         u.is_owner,
         u.is_disabled,
         u.gmail_email,
         u.telegram_chat_id,
         u.created_at,
         (SELECT COUNT(*) FROM accounts a WHERE a.user_id = u.id) as wallet_count,
         (SELECT COALESCE(SUM(a.balance_vnd), 0) FROM accounts a WHERE a.user_id = u.id AND a.kind != 'CREDIT') as total_balance_vnd,
         (SELECT COUNT(*) FROM transactions t WHERE t.user_id = u.id AND t.review_status != 'IGNORED') as tx_count,
         (SELECT COUNT(*) FROM debts d WHERE d.user_id = u.id AND d.status = 'OPEN') as open_debt_count,
         (SELECT MAX(t.occurred_at) FROM transactions t WHERE t.user_id = u.id) as last_tx_at
       FROM users u
       ORDER BY u.is_owner DESC, u.created_at ASC`
    )
    .all() as Array<{
    id: string;
    email: string;
    display_name: string;
    is_owner: number;
    is_disabled: number;
    gmail_email: string | null;
    telegram_chat_id: string | null;
    created_at: string;
    wallet_count: number;
    total_balance_vnd: number;
    tx_count: number;
    open_debt_count: number;
    last_tx_at: string | null;
  }>;

  const inviteCode = getSetting('invite_code') || (process.env.INVITE_CODE ?? '').trim();
  const rawMode = getSetting('registration_mode').toUpperCase();
  const registrationMode =
    rawMode === 'CLOSED' || rawMode === 'INVITE_ONLY' || rawMode === 'OPEN'
      ? rawMode
      : inviteCode.length > 0
        ? 'INVITE_ONLY'
        : 'OPEN';

  res.json({
    config: {
      registrationMode,
      inviteCode,
    },
    users: rows.map((r) => ({
      id: r.id,
      email: r.email,
      displayName: r.display_name,
      isOwner: Boolean(r.is_owner),
      isDisabled: Boolean(r.is_disabled),
      gmailConnected: Boolean(r.gmail_email),
      telegramLinked: Boolean(r.telegram_chat_id),
      createdAt: r.created_at,
      walletCount: r.wallet_count,
      totalBalanceVnd: r.total_balance_vnd,
      txCount: r.tx_count,
      openDebtCount: r.open_debt_count,
      lastTxAt: r.last_tx_at,
    })),
  });
});

adminRouter.patch('/config', (req: AuthedRequest, res) => {
  const { registrationMode, inviteCode } = req.body as {
    registrationMode?: 'CLOSED' | 'INVITE_ONLY' | 'OPEN';
    inviteCode?: string;
  };

  if (registrationMode) {
    if (!['CLOSED', 'INVITE_ONLY', 'OPEN'].includes(registrationMode)) {
      res.status(400).json({ error: 'Chế độ đăng ký không hợp lệ.' });
      return;
    }
    setSetting('registration_mode', registrationMode);
  }

  if (inviteCode !== undefined) {
    setSetting('invite_code', inviteCode.trim());
  }

  const effectiveInvite = getSetting('invite_code') || (process.env.INVITE_CODE ?? '').trim();
  const effectiveMode = getSetting('registration_mode') || (effectiveInvite ? 'INVITE_ONLY' : 'OPEN');

  res.json({
    ok: true,
    config: {
      registrationMode: effectiveMode,
      inviteCode: effectiveInvite,
    },
  });
});

adminRouter.post('/users', (req: AuthedRequest, res) => {
  const { email, password, displayName } = req.body as {
    email?: string;
    password?: string;
    displayName?: string;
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
    res.status(400).json({ error: 'Vui lòng nhập tên bạn bè.' });
    return;
  }

  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'Email này đã tồn tại trên hệ thống.' });
    return;
  }

  const userId = generateId('usr');
  const now = new Date().toISOString();
  const pwHash = hashPassword(password);
  const webhookKey = generateWebhookKey();

  db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, is_owner, is_disabled, webhook_key, created_at)
     VALUES (?, ?, ?, ?, 0, 0, ?, ?)`
  ).run(userId, cleanEmail, pwHash, cleanName, webhookKey, now);

  provisionNewUserDefaults(db, userId, { withSampleTransactions: false });

  res.status(201).json({
    ok: true,
    user: {
      id: userId,
      email: cleanEmail,
      displayName: cleanName,
      isOwner: false,
      isDisabled: false,
      createdAt: now,
    },
  });
});

adminRouter.patch('/users/:id', (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const { isDisabled, newPassword, displayName } = req.body as {
    isDisabled?: boolean;
    newPassword?: string;
    displayName?: string;
  };

  const db = getDb();
  const target = db
    .prepare('SELECT id, is_owner FROM users WHERE id = ?')
    .get(targetId) as { id: string; is_owner: number } | undefined;

  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }

  if (typeof isDisabled === 'boolean') {
    if (target.is_owner && isDisabled) {
      res.status(400).json({ error: 'Không thể tự khóa tài khoản chủ app.' });
      return;
    }
    db.prepare('UPDATE users SET is_disabled = ? WHERE id = ?').run(isDisabled ? 1 : 0, targetId);
  }

  if (typeof newPassword === 'string' && newPassword.trim().length > 0) {
    if (newPassword.trim().length < 6) {
      res.status(400).json({ error: 'Mật khẩu mới cần ít nhất 6 ký tự.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(newPassword.trim()),
      targetId
    );
  }

  if (typeof displayName === 'string' && displayName.trim()) {
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName.trim(), targetId);
  }

  res.json({ ok: true });
});

adminRouter.get('/users/:id/summary', (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const db = getDb();

  const target = db
    .prepare('SELECT id, email, display_name, is_owner, is_disabled, created_at FROM users WHERE id = ?')
    .get(targetId) as
    | {
        id: string;
        email: string;
        display_name: string;
        is_owner: number;
        is_disabled: number;
        created_at: string;
      }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }

  const workspaces = db
    .prepare('SELECT id, name, type FROM workspaces WHERE user_id = ? ORDER BY is_default DESC')
    .all(targetId);

  const accounts = db
    .prepare(
      'SELECT id, workspace_id, name, kind, balance_vnd, account_number_hint FROM accounts WHERE user_id = ? ORDER BY created_at ASC'
    )
    .all(targetId);

  const debts = db
    .prepare('SELECT id, kind, person_or_title, remaining_amount_vnd, status FROM debts WHERE user_id = ? AND status = \'OPEN\'')
    .all(targetId);

  const rawTxs = db
    .prepare(
      `SELECT
         t.id, t.account_id, t.type, t.amount_vnd, t.net_amount_vnd, t.note, t.counterparty,
         t.occurred_at, t.balance_after_vnd,
         a.name as account_name,
         c.name as category_name
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = ? AND t.review_status != 'IGNORED'
       ORDER BY t.occurred_at DESC, t.created_at DESC
       LIMIT 25`
    )
    .all(targetId) as Array<Record<string, unknown>>;

  const recentTransactions = attachHistoricalBalances(db, targetId, rawTxs);

  res.json({
    user: {
      id: target.id,
      email: target.email,
      displayName: target.display_name,
      isOwner: Boolean(target.is_owner),
      isDisabled: Boolean(target.is_disabled),
      createdAt: target.created_at,
    },
    workspaces,
    accounts,
    debts,
    recentTransactions,
  });
});

adminRouter.get('/users/:id/backup', (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const db = getDb();

  const target = db
    .prepare('SELECT id, email, display_name FROM users WHERE id = ?')
    .get(targetId) as { id: string; email: string; display_name: string } | undefined;

  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }

  const payload = {
    app: 'so-thu-chi',
    exportedByOwner: true,
    exportedAt: new Date().toISOString(),
    member: {
      id: target.id,
      email: target.email,
      displayName: target.display_name,
    },
    workspaces: db.prepare('SELECT * FROM workspaces WHERE user_id = ?').all(targetId),
    accounts: db.prepare('SELECT * FROM accounts WHERE user_id = ?').all(targetId),
    categories: db.prepare('SELECT * FROM categories WHERE user_id = ?').all(targetId),
    commitments: db.prepare('SELECT * FROM commitments WHERE user_id = ?').all(targetId),
    autoRules: db.prepare('SELECT * FROM auto_rules WHERE user_id = ?').all(targetId),
    debts: db.prepare('SELECT * FROM debts WHERE user_id = ?').all(targetId),
    transactions: db
      .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY occurred_at DESC')
      .all(targetId),
    reimbursementLinks: db
      .prepare('SELECT * FROM reimbursement_links WHERE user_id = ?')
      .all(targetId),
  };

  const safeSlug = target.email.replace(/[^a-z0-9]/gi, '-').slice(0, 30);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="so-thu-chi-${safeSlug}-${new Date().toISOString().slice(0, 10)}.json"`
  );
  res.send(JSON.stringify(payload, null, 2));
});

adminRouter.post('/users/:id/clear-data', (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const db = getDb();
  const target = db.prepare('SELECT id, is_owner FROM users WHERE id = ?').get(targetId) as
    | { id: string; is_owner: number }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }
  if (target.is_owner) {
    res.status(400).json({ error: 'Không thể xóa sạch dữ liệu tài khoản chủ app từ bảng quản trị.' });
    return;
  }

  db.transaction(() => {
    db.prepare('DELETE FROM reimbursement_links WHERE user_id = ?').run(targetId);
    db.prepare('DELETE FROM transactions WHERE user_id = ?').run(targetId);
    db.prepare('DELETE FROM debt_payments WHERE user_id = ?').run(targetId);
    db.prepare('DELETE FROM debts WHERE user_id = ?').run(targetId);
    db.prepare('DELETE FROM cash_reconciliations WHERE user_id = ?').run(targetId);
    db.prepare('UPDATE accounts SET balance_vnd = 0 WHERE user_id = ?').run(targetId);
  })();

  res.json({ ok: true });
});

adminRouter.delete('/users/:id', (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const db = getDb();
  const target = db.prepare('SELECT id, is_owner FROM users WHERE id = ?').get(targetId) as
    | { id: string; is_owner: number }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return;
  }
  if (target.is_owner) {
    res.status(400).json({ error: 'Không thể xóa tài khoản chủ app.' });
    return;
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  res.json({ ok: true });
});
