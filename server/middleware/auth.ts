import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/schema.ts';
import { verifyAuthToken } from '../utils/crypto.ts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  display_name: string;
  is_owner: number;
  is_disabled: number;
  webhook_key: string;
  telegram_chat_id: string | null;
  gemini_api_key: string | null;
}

export interface AuthedRequest extends Request {
  user?: AuthenticatedUser;
}

export function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const bearerHeader = req.headers.authorization;
  const bearerToken =
    bearerHeader && bearerHeader.startsWith('Bearer ')
      ? bearerHeader.slice(7).trim()
      : undefined;

  const cookieToken = (req.cookies as Record<string, string | undefined> | undefined)?.sg_token;
  const token = bearerToken || cookieToken;

  if (!token) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }

  const payload = verifyAuthToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' });
    return;
  }

  const db = getDb();
  const user = db
    .prepare(
      `SELECT id, email, display_name, is_owner, is_disabled, webhook_key, telegram_chat_id, gemini_api_key
       FROM users WHERE id = ?`
    )
    .get(payload.sub) as AuthenticatedUser | undefined;

  if (!user) {
    res.status(401).json({ error: 'Tài khoản không tồn tại.' });
    return;
  }

  if (user.is_disabled) {
    res.status(403).json({ error: 'Tài khoản của bạn đang bị tạm khóa bởi quản trị viên.' });
    return;
  }

  req.user = user;
  next();
}

export function requireOwner(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user || !req.user.is_owner) {
    res.status(403).json({ error: 'Chỉ tài khoản chủ app mới có quyền quản trị.' });
    return;
  }
  next();
}
