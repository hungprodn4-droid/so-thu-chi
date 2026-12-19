import crypto from 'node:crypto';

const TOKEN_SECRET =
  process.env.AUTH_SECRET ??
  'spendguard-local-hmac-secret-change-in-prod-2026';

export function generateId(prefix = 'id'): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function generateWebhookKey(): string {
  return `whk_${crypto.randomBytes(18).toString('hex')}`;
}

export function generatePairingCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return String(num);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface AuthTokenPayload {
  sub: string;
  email: string;
  exp: number;
}

export function signAuthToken(userId: string, email: string, ttlDays = 30): string {
  const payload: AuthTokenPayload = {
    sub: userId,
    email,
    exp: Math.floor(Date.now() / 1000) + ttlDays * 86400,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(body)
    .digest('base64url');

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as AuthTokenPayload;
    if (!parsed.sub || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}
