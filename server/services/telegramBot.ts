import { getDb } from '../db/schema.ts';
import { ingestAndCleanTransaction } from '../engine/antiDoubleCount.ts';
import { parseBankNotification } from '../engine/bankParser.ts';
import { computeSafeToSpendDashboard } from '../engine/proactiveControl.ts';
import { parseVietnameseExpenseText } from '../engine/vietnameseNlp.ts';

interface TelegramUpdate {
  update_id: number;
  message?: {
    chat: { id: number };
    text?: string;
    caption?: string;
  };
}

let pollingActive = false;
let lastUpdateId = 0;

function getConfiguredBotToken(): string {
  try {
    const db = getDb();
    const row = db
      .prepare("SELECT value FROM system_settings WHERE key = 'telegram_bot_token'")
      .get() as { value: string } | undefined;
    if (row?.value?.trim()) return row.value.trim();
  } catch {
    // ignore
  }
  return (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
}

async function sendTelegramReply(token: string, chatId: string | number, text: string): Promise<void> {
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
      }),
    });
  } catch {
    // Ignore transient network errors
  }
}

export async function handleTelegramMessageText(
  chatId: string,
  rawText: string
): Promise<string> {
  const db = getDb();
  const text = rawText.trim();

  // 1. Account pairing command: /start 123456
  const startMatch = /^\/start(?:\s+(\d{6}))?$/i.exec(text);
  if (startMatch) {
    const code = startMatch[1];
    if (!code) {
      return 'Chào bạn! Mở app Sổ Thu Chi -> tab Tiện ích -> bấm "Lấy mã ghép đôi Telegram 6 số" rồi gõ: /start <mã_6_số>';
    }

    const nowIso = new Date().toISOString();
    const matchedUser = db
      .prepare(
        'SELECT id, display_name FROM users WHERE telegram_link_code = ? AND telegram_link_expires_at >= ?'
      )
      .get(code, nowIso) as { id: string; display_name: string } | undefined;

    if (!matchedUser) {
      return 'Mã ghép đôi không đúng hoặc đã hết hạn (15 phút). Vui lòng tạo mã mới trên app.';
    }

    db.prepare('UPDATE users SET telegram_chat_id = NULL WHERE telegram_chat_id = ?').run(chatId);
    db.prepare(
      'UPDATE users SET telegram_chat_id = ?, telegram_link_code = NULL, telegram_link_expires_at = NULL WHERE id = ?'
    ).run(chatId, matchedUser.id);

    return `Đã liên kết thành công với tài khoản của ${matchedUser.display_name}! Từ giờ bạn chỉ cần nhắn như "phở 45k tiền mặt" hoặc forward tin nhắn ngân hàng vào đây.`;
  }

  const user = db
    .prepare('SELECT id, display_name FROM users WHERE telegram_chat_id = ?')
    .get(chatId) as { id: string; display_name: string } | undefined;

  if (!user) {
    return 'Chat này chưa gắn với tài khoản nào. Hãy lấy mã 6 số trong app và gõ /start <mã_6_số>.';
  }

  // 2. Quick Safe-to-Spend status command
  if (/^\/(?:homnay|safe|sodu|status)/i.test(text)) {
    const dash = computeSafeToSpendDashboard(db, { userId: user.id });
    return [
      `Hôm nay còn được tiêu: ${dash.remainingTodayVnd.toLocaleString('vi-VN')}đ`,
      `• Đã tiêu hôm nay: ${dash.spentTodayVnd.toLocaleString('vi-VN')}đ / ${dash.dailyOpeningAllowanceVnd.toLocaleString('vi-VN')}đ`,
      `• Dự kiến hạn mức ngày mai: ${dash.tomorrowProjectedAllowanceVnd.toLocaleString('vi-VN')}đ`,
      `• Thẻ chờ chốt sổ 21h: ${dash.pendingReviewCount}`,
    ].join('\n');
  }

  // 3. Forwarded Bank SMS / Notification OR Natural Vietnamese Chat
  const bankParsed = parseBankNotification({ text, userId: user.id });
  if (bankParsed) {
    const res = ingestAndCleanTransaction(db, {
      userId: user.id,
      institutionId: bankParsed.institutionId,
      accountHint: bankParsed.accountHint,
      direction: bankParsed.direction,
      amountVnd: bankParsed.amountVnd,
      balanceAfterVnd: bankParsed.balanceAfterVnd,
      counterparty: bankParsed.counterparty,
      counterpartyAccount: bankParsed.counterpartyAccount,
      note: bankParsed.note,
      rawSourceText: text,
      source: 'TELEGRAM',
      dedupHash: bankParsed.dedupHash,
    });
    const dash = computeSafeToSpendDashboard(db, { userId: user.id });
    if (res.duplicate) return 'Giao dịch này đã được ghi nhận trước đó (Chống trùng).';
    if (res.pairedAsTransfer) {
      return `Đã khớp cặp Chuyển ví nội bộ ${bankParsed.amountVnd.toLocaleString('vi-VN')}đ (Không tính vào chi tiêu).`;
    }
    return `Đã ghi [${bankParsed.institutionName}]: ${bankParsed.direction === 'EXPENSE' ? '-' : '+'}${bankParsed.amountVnd.toLocaleString('vi-VN')}đ • ${String(res.transaction.category_name ?? 'Chờ duyệt')}\nCòn được tiêu hôm nay: ${dash.remainingTodayVnd.toLocaleString('vi-VN')}đ`;
  }

  const nlp = parseVietnameseExpenseText(text);
  if (!nlp) {
    return 'Chưa đọc được số tiền. Bạn thử gõ như: "phở 45k tiền mặt", "đổ xăng 60k momo", hoặc gõ /homnay để xem hạn mức.';
  }

  const res = ingestAndCleanTransaction(db, {
    userId: user.id,
    institutionId: nlp.institutionId,
    direction: nlp.direction,
    amountVnd: nlp.amountVnd,
    note: nlp.note,
    rawSourceText: text,
    source: 'TELEGRAM',
    isReimbursable: nlp.isReimbursable,
    isTransferHint: nlp.isTransferHint,
    isRefundHint: nlp.isRefundHint,
    forceConfirmed: !nlp.isTransferHint && !nlp.isRefundHint,
  });

  const dash = computeSafeToSpendDashboard(db, { userId: user.id });
  return `Đã ghi: ${nlp.direction === 'EXPENSE' ? '-' : '+'}${nlp.amountVnd.toLocaleString('vi-VN')}đ • ${nlp.note} (${String(res.transaction.category_name ?? 'Mặc định')})\nCòn được tiêu hôm nay: ${dash.remainingTodayVnd.toLocaleString('vi-VN')}đ`;
}

export function startTelegramBotLoop(): void {
  if (pollingActive || process.env.NODE_ENV === 'test') return;
  pollingActive = true;

  const poll = async () => {
    while (pollingActive) {
      const token = getConfiguredBotToken();
      if (!token) {
        await new Promise((r) => setTimeout(r, 10000));
        continue;
      }

      try {
        const resp = await fetch(
          `https://api.telegram.org/bot${token}/getUpdates?timeout=20&offset=${lastUpdateId + 1}`
        );
        if (resp.ok) {
          const payload = (await resp.json()) as { ok: boolean; result?: TelegramUpdate[] };
          for (const upd of payload.result ?? []) {
            lastUpdateId = Math.max(lastUpdateId, upd.update_id);
            const msgText = upd.message?.text ?? upd.message?.caption;
            if (upd.message && msgText) {
              const reply = await handleTelegramMessageText(
                String(upd.message.chat.id),
                msgText
              );
              await sendTelegramReply(token, upd.message.chat.id, reply);
            }
          }
        } else {
          await new Promise((r) => setTimeout(r, 10000));
        }
      } catch {
        await new Promise((r) => setTimeout(r, 8000));
      }
    }
  };

  void poll();
}
