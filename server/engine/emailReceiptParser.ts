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

export function stripVietnameseDiacritics(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function stripTagsInline(fragment: string): string {
  return decodeHtmlEntities(
    fragment
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Converts HTML email markup into clean line-structured text.
 * Handles MB Bank & VN bank HTML tables with empty spacer <td></td> cells,
 * nested <p>/<div>/<span> inside <td>, and numeric HTML entities (&#7889;).
 */
export function htmlToCleanText(html: string): string {
  const safeHtml = html.length > 120_000 ? html.slice(0, 120_000) : html;
  let working = safeHtml
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ');

  // Convert leaf <tr>...</tr> rows (containing no nested <tr) into single clean `cell1 | cell2` lines
  let prev = '';
  let guard = 0;
  while (working !== prev && guard < 6) {
    prev = working;
    guard += 1;
    working = working.replace(/<tr\b[^>]*>((?:(?!<tr\b)[\s\S])*?)<\/tr>/gi, (_row, inner: string) => {
      const cells: string[] = [];
      const cellRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let m: RegExpExecArray | null;
      while ((m = cellRe.exec(inner)) !== null) {
        const cleanCell = stripTagsInline(m[1]);
        if (cleanCell) cells.push(cleanCell);
      }
      if (cells.length === 0) return '\n';
      return `\n${cells.join('  |  ')}\n`;
    });
  }

  return decodeHtmlEntities(
    working
      .replace(/<\/(p|div|li|h[1-6]|table|section)\s*>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(td|th)\s*>/gi, '  |  ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Strips default bank boilerplate such as "NGUYEN MANH HUNG chuyen tien"
 * while keeping the user's real transfer note as-is (including without diacritics).
 */
export function cleanTransferContent(rawNote: string, senderNameHint?: string): string {
  let text = rawNote.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  // 1. If we know the sender's account holder name (e.g. "NGUYEN MANH HUNG"), strip "<NAME> chuyen tien/khoan"
  if (senderNameHint) {
    const cleanSender = stripVietnameseDiacritics(senderNameHint)
      .replace(/[^a-zA-Z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanSender.length >= 4) {
      const escaped = cleanSender
        .split(' ')
        .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s+');
      const reExact = new RegExp(
        `${escaped}\\s*(?:chuyen\\s*tien(?:\\s*nhanh)?|chuyen\\s*khoan|ck)?`,
        'gi'
      );
      text = text.replace(reExact, ' ');
    }
  }

  // 2. Strip generic Vietnamese bank boilerplate "<FULL UPPERCASE NAME> chuyen tien/khoan"
  text = text.replace(
    /\b[A-Z]{2,}(?:\s+[A-Z]{2,}){1,4}\s+chuyen\s*(?:tien(?:\s*nhanh)?|khoan)\b/gi,
    ' '
  );

  // Also strip standalone leading/trailing "chuyen tien" if something else remains or it's all that's left
  text = text
    .replace(/^[\s\-:._,|/]+|[\s\-:._,|/]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (/^(?:chuyen\s*tien(?:\s*nhanh)?|chuyen\s*khoan|ck)$/i.test(stripVietnameseDiacritics(text))) {
    return '';
  }

  return text;
}

/**
 * Parses VND strings including decimals like `(VND) 17,000.00`, `-75,000 VND`, `1.250.000 đ`,
 * and foreign-currency card strings like `-5.00 USD (128,500 VND)` (always prioritizing the VND figure!).
 */
export function parseEmailVndAmount(raw: string): number | null {
  const cleaned = raw.trim();

  // 1. Prioritize an explicit VND/VNĐ/đ figure (avoids grabbing "5.00" from "-5.00 USD (128,500 VND)")
  const vndBefore = cleaned.match(/\(?VND|VNĐ\)?[:\s+-]*([0-9][0-9.,\s]*(?:\.\d{1,2})?)/i);
  const vndAfter = cleaned.match(/([0-9][0-9.,\s]*(?:\.\d{1,2})?)\s*(?:VND|VNĐ|đ\b)/i);
  const candidate = vndAfter?.[1] ?? vndBefore?.[1] ?? cleaned.match(/([0-9][0-9.,\s]*)(?:\.\d{1,2})?(?!\d)/)?.[0];
  if (!candidate) return null;

  let numStr = candidate.trim();
  // Strip trailing `.00` or `,00` cents when followed by exactly 2 digits
  if (/[.,]\d{2}$/.test(numStr) && numStr.length > 3) {
    const beforeSep = numStr.slice(0, -3);
    if (/[0-9][.,][0-9]{3}/.test(beforeSep) || /^\d{1,3}$/.test(beforeSep)) {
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

/**
 * Diacritic-insensitive field extractor supporting:
 * - Same-line table rows: `Label | Value`, `Label | | Value`, `Label: Value`
 * - Multi-line div/p layouts: `Label\nValue` (ignoring stray `|` or empty lines)
 */
function extractFieldValue(text: string, labelPatternsNoAccent: string[]): string | undefined {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== '|');

  for (const label of labelPatternsNoAccent) {
    const labelRe = new RegExp(`^${label}\\s*:?$`, 'i');
    const inlineRe = new RegExp(`^${label}\\s*(?:[:|]+|\\s{2,}|\\t)\\s*(.+)$`, 'i');

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      // Split by pipe cells first if present
      if (rawLine.includes('|')) {
        const cells = rawLine
          .split('|')
          .map((c) => c.trim())
          .filter(Boolean);
        for (let cIdx = 0; cIdx < cells.length; cIdx++) {
          const cellNoAcc = stripVietnameseDiacritics(cells[cIdx]);
          if (labelRe.test(cellNoAcc) && cells[cIdx + 1]) {
            return cells.slice(cIdx + 1).join(' ').trim();
          }
          const inlineCell = cellNoAcc.match(inlineRe);
          if (inlineCell?.[1]) {
            const offset = cells[cIdx].length - inlineCell[1].length;
            const origVal = offset >= 0 ? cells[cIdx].slice(offset).trim() : inlineCell[1].trim();
            if (origVal) return origVal;
          }
        }
      }

      const lineNoAcc = stripVietnameseDiacritics(rawLine);
      const inlineMatch = lineNoAcc.match(inlineRe);
      if (inlineMatch?.[1]) {
        const cleanedVal = inlineMatch[1].replace(/^[\s|:]+/, '').trim();
        if (cleanedVal) {
          // Recover original Vietnamese characters from rawLine using matching suffix length
          const rawVal = rawLine.slice(Math.max(0, rawLine.length - inlineMatch[1].length)).replace(/^[\s|:]+/, '').trim();
          return rawVal || cleanedVal;
        }
      }

      if (labelRe.test(lineNoAcc) && i + 1 < lines.length) {
        const nextLine = lines[i + 1].replace(/^[\s|:]+/, '').trim();
        if (nextLine) return nextLine;
      }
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
  const subjectNoAcc = stripVietnameseDiacritics(input.subject ?? '').toLowerCase();

  // Prefer clean HTML table extraction first (since bank emails often have broken plain-text fallbacks)
  const htmlClean = input.htmlBody ? htmlToCleanText(input.htmlBody) : '';
  const textClean = input.textBody?.trim() || '';
  const combinedText = [htmlClean, textClean].filter(Boolean).join('\n');

  if (!combinedText) return null;

  const combinedNoAcc = stripVietnameseDiacritics(combinedText).toLowerCase();

  // Ignore failed / OTP / pure promotional emails immediately (never drop real card/transfer receipts that happen to have a promo footer!)
  const hasRealTxSignal =
    /giao dich thanh cong|giao dich gan nhat|so tien giao dich|gia tri giao dich|so tien thanh toan|thong tin the|so the|han muc tin dung/i.test(
      combinedNoAcc
    );
  if (
    /giao dich khong thanh cong|giao dich that bai|ma otp|xac thuc otp/i.test(
      `${subjectNoAcc}\n${combinedNoAcc}`
    ) ||
    (/khuyen mai|uu dai|mo the ngay|san deal/i.test(subjectNoAcc) && !hasRealTxSignal)
  ) {
    return null;
  }

  const isMbEmail =
    fromLower.includes('mbbank') ||
    /mb ebanking|ngan hang tmcp quan doi|dich vu the cua mb/i.test(combinedNoAcc);

  // =========================================================================
  // 1. UNIVERSAL VIETNAMESE CREDIT CARD EMAIL RECEIPT (MB Bank + VCB/TCB/VIB/VPBank/ACB/TPBank/HSBC...)
  // =========================================================================
  const isCardEmail =
    /thong tin the|giao dich gan nhat|giao dich the|the tin dung|han muc tin dung|han muc kha dung|don vi chap nhan the|so the/i.test(
      `${subjectNoAcc}\n${combinedNoAcc}`
    ) && !/tai khoan trich no/i.test(combinedNoAcc);

  if (isCardEmail) {
    const cardInfo = extractFieldValue(combinedText, [
      'thong tin the',
      'so the',
      'ma the',
      'the tin dung',
      'the',
    ]);
    const latestTxRaw = extractFieldValue(combinedText, [
      'giao dich gan nhat(?:\\s*\\(vnd\\))?',
      'so tien giao dich(?:\\s*\\(vnd\\))?',
      'so tien quy doi',
      'gia tri giao dich',
      'so tien thanh toan',
      'so tien chi tieu',
      'so tien',
    ]);
    const dateRaw = extractFieldValue(combinedText, [
      'ngay,\\s*gio giao dich',
      'ngay gio giao dich',
      'thoi gian giao dich',
      'ngay giao dich',
      'thoi gian',
    ]);
    const merchantRaw = extractFieldValue(combinedText, [
      'ten don vi chap nhan the',
      'don vi chap nhan the',
      'dia diem giao dich',
      'dia diem',
      'merchant',
      'tai',
    ]);
    const noteRaw = extractFieldValue(combinedText, [
      'noi dung giao dich',
      'noi dung',
      'chi tiet giao dich',
      'thong tin giao dich',
      'dien giai',
      'mo ta',
    ]);

    // Fallback: inline signed/unsigned VND amount in card email if table label varied
    const fallbackAmountRaw =
      latestTxRaw ??
      combinedText.match(/(?:giao dịch gần nhất|số tiền|chi tiêu|thanh toán)[^0-9+-]{0,20}([+-]?\s*[0-9][0-9.,]+\s*(?:VND|VNĐ|đ))/i)?.[1] ??
      combinedText.match(/-\s*[0-9][0-9.,]+\s*(?:VND|VNĐ|đ)/i)?.[0];

    if (fallbackAmountRaw) {
      const amountVnd = parseEmailVndAmount(fallbackAmountRaw);
      if (amountVnd && amountVnd > 0) {
        const noteNoAcc = stripVietnameseDiacritics(`${noteRaw ?? ''} ${subjectNoAcc}`).toLowerCase();
        const isIncome =
          /^\s*\+/.test(fallbackAmountRaw) ||
          /hoan tien|thanh toan du no|nop tien vao the|tra no the|cashback|hoan tra/i.test(noteNoAcc);
        const direction: 'EXPENSE' | 'INCOME' = isIncome ? 'INCOME' : 'EXPENSE';
        const accountHint =
          extractLast4Digits(cardInfo) ??
          extractLast4Digits(
            combinedText.match(/(?:thẻ|the|card)\s*(?:[a-z\s]{0,16})?([\d*xX.]{4,24})/i)?.[1]
          );
        const occurredAt = dateRaw
          ? parseVietnamDateTimeToIso(dateRaw, input.emailDateIso)
          : input.emailDateIso ?? new Date().toISOString();

        const inlineMerchantMatch =
          (noteRaw ?? combinedText).match(/(?:\btại\b|\btai\b|\bat\b)\s+([^\n|.;]{2,80})/i);
        const counterparty = merchantRaw?.trim() || inlineMerchantMatch?.[1]?.trim() || undefined;
        const cardBankPrefix = isMbEmail ? 'Thẻ tín dụng MB' : 'Thẻ tín dụng';

        let cleanNote = noteRaw?.trim() || '';
        if (cleanNote && counterparty && !cleanNote.toLowerCase().includes(counterparty.toLowerCase())) {
          cleanNote = `${cleanNote} (${counterparty})`;
        }
        if (!cleanNote) {
          cleanNote = counterparty
            ? isIncome
              ? `Hoàn/Nạp thẻ từ ${counterparty}`
              : `Chi tiêu tại ${counterparty}`
            : `${cardBankPrefix}${accountHint ? ` *${accountHint}` : ''}`;
        }

        const dedupAnchor = input.messageId
          ? `msg:${input.messageId}`
          : `${accountHint ?? ''}|${direction}|${amountVnd}|${occurredAt.slice(0, 19)}|${cleanNote.slice(0, 40)}`;
        const dedupHash = sha256Hex(`${input.userId}|gmail|card|${dedupAnchor}`);

        return {
          institutionId: 'credit_card',
          bankLabel: accountHint ? `${cardBankPrefix} *${accountHint}` : cardBankPrefix,
          accountHint,
          direction,
          amountVnd,
          counterparty,
          note: cleanNote.slice(0, 160),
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
  // =========================================================================
  if (
    isMbEmail &&
    (/so tien giao dich|tai khoan trich no|nguoi thu huong|so tham chieu/i.test(combinedNoAcc) ||
      subjectNoAcc.includes('thong bao giao dich thanh cong'))
  ) {
    const statusRaw = extractFieldValue(combinedText, ['tinh trang', 'trang thai']);
    if (statusRaw) {
      const stNoAcc = stripVietnameseDiacritics(statusRaw).toLowerCase();
      if (/that bai|khong thanh cong|fail|huy/i.test(stNoAcc)) {
        return null;
      }
    }

    const amountRaw =
      extractFieldValue(combinedText, ['so tien giao dich', 'so tien chuyen', 'so tien']) ??
      combinedText.match(/\(VND\)\s*([0-9][0-9.,]+(?:\.\d{2})?)/i)?.[0];
    const amountVnd = amountRaw ? parseEmailVndAmount(amountRaw) : null;

    if (amountVnd && amountVnd > 0) {
      const dateRaw = extractFieldValue(combinedText, [
        'ngay,\\s*gio giao dich',
        'ngay gio giao dich',
        'thoi gian',
        'ngay nhap lenh',
      ]);
      const txTypeRaw = extractFieldValue(combinedText, ['loai giao dich']);
      const refRaw = extractFieldValue(combinedText, ['so tham chieu', 'ma giao dich']);
      const debitAccRaw = extractFieldValue(combinedText, [
        'tai khoan trich no',
        'tai khoan nguon',
        'tai khoan chuyen',
      ]);
      const beneficiaryRaw = extractFieldValue(combinedText, [
        'nguoi thu huong',
        'ten nguoi thu huong',
        'tai khoan thu huong',
      ]);
      const contentRaw = extractFieldValue(combinedText, [
        'noi dung chuyen tien',
        'noi dung giao dich',
        'noi dung',
      ]);

      const isIncoming =
        !debitAccRaw &&
        /nhan tien|ghi co/i.test(`${stripVietnameseDiacritics(txTypeRaw ?? '')} ${subjectNoAcc}`);
      const direction: 'EXPENSE' | 'INCOME' = isIncoming ? 'INCOME' : 'EXPENSE';

      const accountHint = extractLast4Digits(debitAccRaw);
      const senderHolderName = debitAccRaw?.split(/\s+-\s+/)[0]?.trim();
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

      // Direction 1 requested by user: keep transfer note as-is (even without diacritics),
      // simply strip boilerplate like "NGUYEN MANH HUNG chuyen tien"!
      const cleanedContent = contentRaw
        ? cleanTransferContent(contentRaw, senderHolderName)
        : '';

      const note =
        cleanedContent ||
        (counterparty ? `CK ${counterparty}` : txTypeRaw?.trim() || 'Chuyển khoản MB Bank');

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
  // 3. GENERIC VIETNAMESE BANK / E-WALLET EMAIL FALLBACK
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
