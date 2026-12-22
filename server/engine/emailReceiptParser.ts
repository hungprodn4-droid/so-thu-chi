import { sha256Hex } from '../utils/crypto.ts';
import { parseBankNotification } from './bankParser.ts';

export interface ParsedEmailReceipt {
  institutionId: string;
  bankLabel: string;
  accountHint?: string;
  direction: 'EXPENSE' | 'INCOME';
  amountVnd: number;
  balanceAfterVnd?: number;
  counterparty?: string;
  counterpartyAccount?: string;
  note: string;
  occurredAt: string;
  referenceId?: string;
  dedupHash: string;
  rawSnippet: string;
}

/**
 * Converts HTML email markup into clean line-structured plain text
 * preserving table cell separation (`Label\tValue` or `Label: Value`).
 */
export function htmlToCleanText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(tr|p|div|li|h[1-6]|br)\s*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, '  |  ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parses VND strings including decimals like `(VND) 17,000.00`, `-75,000 VND`, `1.250.000 đ`.
 */
export function parseEmailVndAmount(raw: string): number | null {
  const cleaned = raw.trim();
  // Match optional decimal `.00` at the end (e.g. `17,000.00` or `1,250,000.00`)
  const m = cleaned.match(/([0-9][0-9.,\s]*)(?:\.\d{1,2})?(?!\d)/);
  if (!m) return null;

  let numStr = m[0].trim();
  // Strip trailing `.00` or `,00` cents when the separator before last 2 digits is followed by exactly 2 digits
  if (/[.,]\d{2}$/.test(numStr) && numStr.length > 3) {
    const beforeSep = numStr.slice(0, -3);
    if (/[0-9][.,][0-9]{3}/.test(beforeSep) || /^\d{1,3}$/.test(beforeSep)) {
      // Check if `.00` is decimal cents vs Vietnamese thousand separator (thousand separator always has 3 digits!)
      numStr = beforeSep;
    }
  }

  const digits = numStr.replace(/[^\d]/g, '');
  if (!digits) return null;
  const val = Number.parseInt(digits, 10);
  return Number.isFinite(val) && val > 0 ? val : null;
}

/**
 * Parses Vietnam local timestamps like:
 * - `22-12-2026 11:10:55` (DD-MM-YYYY HH:mm:ss)
 * - `2026-12-18 12:35:29` (YYYY-MM-DD HH:mm:ss)
 * - `22/12/2026 11:10` (DD/MM/YYYY HH:mm)
 * Converts UTC+7 into ISO UTC string.
 */
export function parseVietnamDateTimeToIso(raw: string, fallbackIso?: string): string {
  const s = raw.trim();

  // YYYY-MM-DD HH:mm(:ss)?
  let m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const hh = Number(m[4] ?? 12);
    const mm = Number(m[5] ?? 0);
    const ss = Number(m[6] ?? 0);
    const utcMs = Date.UTC(y, mo - 1, d, hh - 7, mm, ss);
    if (Number.isFinite(utcMs)) return new Date(utcMs).toISOString();
  }

  // DD-MM-YYYY HH:mm(:ss)? or DD/MM/YYYY HH:mm(:ss)?
  m = s.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    const hh = Number(m[4] ?? 12);
    const mm = Number(m[5] ?? 0);
    const ss = Number(m[6] ?? 0);
    const utcMs = Date.UTC(y, mo - 1, d, hh - 7, mm, ss);
    if (Number.isFinite(utcMs)) return new Date(utcMs).toISOString();
  }

  return fallbackIso ?? new Date().toISOString();
}

function extractFieldValue(text: string, labelPatterns: string[]): string | undefined {
  for (const label of labelPatterns) {
    const re = new RegExp(
      `(?:^|\\n)\\s*${label}\\s*(?:[:|]+|\\s{2,}|\\t|\\s*\\|\\s*)\\s*([^\\n|]+)`,
      'i'
    );
    const m = text.match(re);
    if (m?.[1]?.trim()) {
      return m[1].trim();
    }
    // Also handle 2-line table layout where label is on one line and value is on the next non-empty line
    const reMultiline = new RegExp(`(?:^|\\n)\\s*${label}\\s*:?\\s*\\n\\s*([^\\n|]+)`, 'i');
    const m2 = text.match(reMultiline);
    if (m2?.[1]?.trim()) {
      return m2[1].trim();
    }
  }
  return undefined;
}

function extractLast4Digits(raw?: string): string | undefined {
  if (!raw) return undefined;
  const m = raw.match(/(\d{4})(?!.*\d)/);
  return m?.[1];
}

export function parseBankEmailReceipt(input: {
  from: string;
  subject: string;
  textBody?: string;
  htmlBody?: string;
  emailDateIso?: string;
  messageId?: string;
  userId: string;
}): ParsedEmailReceipt | null {
  const fromLower = (input.from ?? '').toLowerCase();
  const subjectLower = (input.subject ?? '').toLowerCase();

  const combinedText = [
    input.textBody?.trim() || '',
    input.htmlBody ? htmlToCleanText(input.htmlBody) : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (!combinedText) return null;

  // Ignore failed / OTP / promotional emails immediately
  if (
    /giao dịch không thành công|giao dịch thất bại|mã otp|xác thực otp|khuyến mãi|ưu đãi/i.test(
      `${input.subject}\n${combinedText}`
    ) &&
    !/giao dịch thành công|giao dịch gần nhất/i.test(combinedText)
  ) {
    return null;
  }

  const isMbEmail =
    fromLower.includes('mbbank') ||
    /mb ebanking|ngân hàng tmcp quân đội \(mb\)|ngan hang tmcp quan doi/i.test(combinedText);

  // =========================================================================
  // 1. MB BANK CREDIT CARD EMAIL RECEIPT
  // Example:
  //   Thông tin thẻ: 356433.....1815
  //   Hạn mức tín dụng còn lại: 22,840,437 VND
  //   Giao dịch gần nhất: -75,000 VND
  //   Ngày, giờ giao dịch: 2026-12-18 12:35:29
  //   Nội dung: Giao dịch chi tiêu tại SHOPEEPAY1
  // =========================================================================
  if (isMbEmail && /thông tin thẻ|thong tin the|giao dịch gần nhất|giao dich gan nhat/i.test(combinedText)) {
    const cardInfo = extractFieldValue(combinedText, ['Thông tin thẻ', 'Thong tin the']);
    const latestTxRaw = extractFieldValue(combinedText, ['Giao dịch gần nhất', 'Giao dich gan nhat']);
    const dateRaw = extractFieldValue(combinedText, ['Ngày,\\s*giờ giao dịch', 'Ngay,\\s*gio giao dich', 'Thời gian']);
    const noteRaw = extractFieldValue(combinedText, ['Nội dung', 'Noi dung']);

    if (latestTxRaw) {
      const amountVnd = parseEmailVndAmount(latestTxRaw);
      if (amountVnd && amountVnd > 0) {
        const isIncome = /^\s*\+/.test(latestTxRaw) || /hoàn tiền|hoan tien|thanh toán dư nợ/i.test(noteRaw ?? '');
        const direction: 'EXPENSE' | 'INCOME' = isIncome ? 'INCOME' : 'EXPENSE';
        const accountHint = extractLast4Digits(cardInfo);
        const occurredAt = dateRaw
          ? parseVietnamDateTimeToIso(dateRaw, input.emailDateIso)
          : input.emailDateIso ?? new Date().toISOString();

        const merchantMatch = noteRaw?.match(/(?:tại|tai)\s+(.+)$/i);
        const counterparty = merchantMatch?.[1]?.trim() || undefined;
        const cleanNote = noteRaw?.trim() || `Quẹt thẻ MB *${accountHint ?? ''}`;

        const dedupHash = sha256Hex(
          `${input.userId}|gmail|mb_card|${accountHint ?? ''}|${direction}|${amountVnd}|${occurredAt.slice(0, 16)}|${cleanNote.slice(0, 40)}`
        );

        return {
          institutionId: 'credit_card',
          bankLabel: accountHint ? `Thẻ tín dụng MB *${accountHint}` : 'Thẻ tín dụng MB',
          accountHint,
          direction,
          amountVnd,
          counterparty,
          note: cleanNote,
          occurredAt,
          referenceId: input.messageId,
          dedupHash,
          rawSnippet: combinedText.slice(0, 280),
        };
      }
    }
  }

  // =========================================================================
  // 2. MB BANK eBANKING TRANSFER RECEIPT
  // Example:
  //   Ngày, giờ giao dịch: 22-12-2026 11:10:55
  //   Loại giao dịch: Chuyển tiền nhanh ngoài MB
  //   Số tham chiếu: 26122211100970741
  //   Tài khoản trích nợ: NGUYEN MANH HUNG - 0905569612 (VND)
  //   Người thụ hưởng: NANG MACRAME HANDMADE_NGUYEN THI THUY LINH - PMC253...0083
  //   Số tiền giao dịch: (VND) 17,000.00
  //   Nội dung chuyển tiền: NGUYEN MANH HUNG chuyen tien
  //   Tình trạng: Giao dịch thành công
  // =========================================================================
  if (
    isMbEmail &&
    (/số tiền giao dịch|so tien giao dich/i.test(combinedText) ||
      /tài khoản trích nợ|tai khoan trich no/i.test(combinedText))
  ) {
    const statusRaw = extractFieldValue(combinedText, ['Tình trạng', 'Tinh trang']);
    if (statusRaw && !/thành công|thanh cong|success/i.test(statusRaw)) {
      return null;
    }

    const amountRaw = extractFieldValue(combinedText, [
      'Số tiền giao dịch',
      'So tien giao dich',
      'Số tiền',
      'So tien',
    ]);
    const amountVnd = amountRaw ? parseEmailVndAmount(amountRaw) : null;

    if (amountVnd && amountVnd > 0) {
      const dateRaw = extractFieldValue(combinedText, [
        'Ngày,\\s*giờ giao dịch',
        'Ngay,\\s*gio giao dich',
        'Thời gian',
        'Thoi gian',
      ]);
      const txTypeRaw = extractFieldValue(combinedText, ['Loại giao dịch', 'Loai giao dich']);
      const refRaw = extractFieldValue(combinedText, ['Số tham chiếu', 'So tham chieu']);
      const debitAccRaw = extractFieldValue(combinedText, [
        'Tài khoản trích nợ',
        'Tai khoan trich no',
        'Tài khoản nguồn',
      ]);
      const beneficiaryRaw = extractFieldValue(combinedText, [
        'Người thụ hưởng',
        'Nguoi thu huong',
        'Tên người thụ hưởng',
      ]);
      const contentRaw = extractFieldValue(combinedText, [
        'Nội dung chuyển tiền',
        'Noi dung chuyen tien',
        'Nội dung giao dịch',
        'Nội dung',
      ]);

      const isIncoming =
        !debitAccRaw &&
        /nhận tiền|nhan tien|ghi có|ghi co/i.test(`${txTypeRaw ?? ''} ${subjectLower}`);
      const direction: 'EXPENSE' | 'INCOME' = isIncoming ? 'INCOME' : 'EXPENSE';

      const accountHint = extractLast4Digits(debitAccRaw);
      const occurredAt = dateRaw
        ? parseVietnamDateTimeToIso(dateRaw, input.emailDateIso)
        : input.emailDateIso ?? new Date().toISOString();

      let counterparty: string | undefined;
      let counterpartyAccount: string | undefined;
      if (beneficiaryRaw) {
        const parts = beneficiaryRaw.split(/\s+-\s+/);
        counterparty = parts[0]?.trim() || beneficiaryRaw.trim();
        if (parts[1]) counterpartyAccount = parts[1].trim();
      }

      // Build clean human-readable note (prefer recipient + content when content is generic "chuyen tien")
      let note = contentRaw?.trim() || txTypeRaw?.trim() || 'Chuyển khoản MB Bank';
      if (
        counterparty &&
        (/chuyen tien|chuyển tiền|ck$/i.test(note) || note.length < 4)
      ) {
        note = `CK ${counterparty}`;
      } else if (counterparty && !note.toLowerCase().includes(counterparty.toLowerCase().slice(0, 10))) {
        note = `${counterparty} - ${note}`;
      }

      const dedupHash = refRaw
        ? sha256Hex(`${input.userId}|gmail|mb_ref|${refRaw.trim()}`)
        : sha256Hex(
            `${input.userId}|gmail|mb_tx|${accountHint ?? ''}|${direction}|${amountVnd}|${occurredAt.slice(0, 16)}`
          );

      return {
        institutionId: 'mb',
        bankLabel: accountHint ? `MB Bank *${accountHint}` : 'MB Bank',
        accountHint,
        direction,
        amountVnd,
        counterparty,
        counterpartyAccount,
        note: note.slice(0, 160),
        occurredAt,
        referenceId: refRaw?.trim() || input.messageId,
        dedupHash,
        rawSnippet: combinedText.slice(0, 280),
      };
    }
  }

  // =========================================================================
  // 3. GENERIC VIETNAMESE BANK / E-WALLET EMAIL FALLBACK (VCB, TCB, BIDV, TPB, VPBank, ACB, MoMo, Grab, Shopee...)
  // =========================================================================
  const fallbackParsed = parseBankNotification({
    text: combinedText,
    title: input.subject,
    sender: input.from,
    receivedAt: input.emailDateIso,
    userId: input.userId,
  });

  if (fallbackParsed) {
    return {
      institutionId: fallbackParsed.institutionId,
      bankLabel: fallbackParsed.institutionName,
      accountHint: fallbackParsed.accountHint ?? undefined,
      direction: fallbackParsed.direction,
      amountVnd: fallbackParsed.amountVnd,
      balanceAfterVnd: fallbackParsed.balanceAfterVnd ?? undefined,
      counterparty: fallbackParsed.counterparty ?? undefined,
      counterpartyAccount: fallbackParsed.counterpartyAccount ?? undefined,
      note: fallbackParsed.note,
      occurredAt: input.emailDateIso ?? new Date().toISOString(),
      referenceId: input.messageId,
      dedupHash: fallbackParsed.dedupHash,
      rawSnippet: combinedText.slice(0, 280),
    };
  }

  return null;
}
