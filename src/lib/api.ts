const TOKEN_KEY = 'so_chat_auth_token';
const OFFLINE_QUEUE_KEY = 'so_chat_offline_quick_queue';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers ?? {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const resp = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!resp.ok) {
    let errMsg = `Lỗi kết nối (${resp.status})`;
    try {
      const data = (await resp.json()) as { error?: string };
      if (data.error) errMsg = data.error;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }

  return (await resp.json()) as T;
}

export interface QueuedQuickEntry {
  id: string;
  text: string;
  workspaceId: string;
  occurredAt: string;
}

export function getOfflineQueue(): QueuedQuickEntry[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedQuickEntry[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineQuickAdd(entry: Omit<QueuedQuickEntry, 'id'>): QueuedQuickEntry[] {
  const current = getOfflineQueue();
  const next: QueuedQuickEntry[] = [
    ...current,
    { ...entry, id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` },
  ];
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  return next;
}

export async function flushOfflineQuickQueue(): Promise<number> {
  const queue = getOfflineQueue();
  if (queue.length === 0 || !navigator.onLine) return 0;

  const remaining: QueuedQuickEntry[] = [];
  let synced = 0;

  for (const item of queue) {
    try {
      await apiFetch('/api/finance/quick-add', {
        method: 'POST',
        body: JSON.stringify({
          text: item.text,
          workspaceId: item.workspaceId,
          occurredAt: item.occurredAt,
        }),
      });
      synced += 1;
    } catch {
      remaining.push(item);
    }
  }

  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
  return synced;
}

export function formatVnd(amount: number, showPlus = false): string {
  const sign = amount < 0 ? '-' : showPlus && amount > 0 ? '+' : '';
  return `${sign}${Math.abs(Math.round(amount)).toLocaleString('vi-VN')}đ`;
}

export function formatShortDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
