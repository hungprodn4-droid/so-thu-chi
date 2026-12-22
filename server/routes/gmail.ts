import { Router } from 'express';
import { getDb } from '../db/schema.ts';
import { getCurrentVietnamMonthKey } from '../engine/analytics.ts';
import { requireAuth } from '../middleware/auth.ts';
import type { AuthedRequest } from '../middleware/auth.ts';
import {
  scanGmailReceipts,
  verifyGmailConnection,
} from '../services/gmailScanner.ts';
import { decryptSecret, encryptSecret } from '../utils/crypto.ts';

export const gmailRouter = Router();

gmailRouter.use(requireAuth);

gmailRouter.get('/status', (req: AuthedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT gmail_email, gmail_app_password_enc, gmail_last_sync_at FROM users WHERE id = ?'
    )
    .get(req.user!.id) as
    | {
        gmail_email: string | null;
        gmail_app_password_enc: string | null;
        gmail_last_sync_at: string | null;
      }
    | undefined;

  res.json({
    connected: Boolean(row?.gmail_email && row?.gmail_app_password_enc),
    email: row?.gmail_email ?? null,
    lastSyncAt: row?.gmail_last_sync_at ?? null,
  });
});

gmailRouter.post('/connect', async (req: AuthedRequest, res) => {
  const { email, appPassword } = req.body as {
    email?: string;
    appPassword?: string;
  };

  const cleanEmail = (email ?? '').trim().toLowerCase();
  const cleanPass = (appPassword ?? '').replace(/\s+/g, '');

  if (!cleanEmail || !cleanEmail.includes('@')) {
    res.status(400).json({ error: 'Vui lòng nhập địa chỉ Gmail hợp lệ.' });
    return;
  }
  if (cleanPass.length < 12) {
    res.status(400).json({
      error: 'Mật khẩu ứng dụng Google gồm 16 ký tự (tạo tại myaccount.google.com/apppasswords).',
    });
    return;
  }

  const check = await verifyGmailConnection(cleanEmail, cleanPass);
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }

  const db = getDb();
  db.prepare(
    'UPDATE users SET gmail_email = ?, gmail_app_password_enc = ? WHERE id = ?'
  ).run(cleanEmail, encryptSecret(cleanPass), req.user!.id);

  res.json({
    ok: true,
    connected: true,
    email: cleanEmail,
  });
});

gmailRouter.delete('/disconnect', (req: AuthedRequest, res) => {
  const db = getDb();
  db.prepare(
    'UPDATE users SET gmail_email = NULL, gmail_app_password_enc = NULL, gmail_last_sync_at = NULL WHERE id = ?'
  ).run(req.user!.id);
  res.json({ ok: true, connected: false });
});

gmailRouter.post('/scan', async (req: AuthedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT gmail_email, gmail_app_password_enc FROM users WHERE id = ?')
    .get(req.user!.id) as
    | { gmail_email: string | null; gmail_app_password_enc: string | null }
    | undefined;

  if (!row?.gmail_email || !row?.gmail_app_password_enc) {
    res.status(400).json({ error: 'Bạn chưa kết nối Gmail.' });
    return;
  }

  const appPassword = decryptSecret(row.gmail_app_password_enc);
  if (!appPassword) {
    res.status(400).json({ error: 'Khóa giải mã Gmail hết hạn, vui lòng kết nối lại Gmail.' });
    return;
  }

  const { fromDate, mode, keepCurrentBalance, workspaceId } = req.body as {
    fromDate?: string;
    mode?: 'preview' | 'import';
    keepCurrentBalance?: boolean;
    workspaceId?: string;
  };

  const defaultStartOfMonth = `${getCurrentVietnamMonthKey()}-01`;
  const resolvedFromDate =
    fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : defaultStartOfMonth;
  const resolvedMode: 'preview' | 'import' = mode === 'import' ? 'import' : 'preview';
  const keepBalance = keepCurrentBalance !== false;

  try {
    const summary = await scanGmailReceipts({
      db,
      userId: req.user!.id,
      email: row.gmail_email,
      appPassword,
      fromDate: resolvedFromDate,
      mode: resolvedMode,
      keepCurrentBalance: keepBalance,
      workspaceId,
    });

    if (resolvedMode === 'import') {
      db.prepare('UPDATE users SET gmail_last_sync_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        req.user!.id
      );
    }

    res.json({ ok: true, summary });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Lỗi khi quét Gmail.',
    });
  }
});
