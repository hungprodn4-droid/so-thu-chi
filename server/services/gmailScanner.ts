import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import type { DbInstance } from '../db/schema.ts';
import { ingestAndCleanTransaction } from '../engine/antiDoubleCount.ts';
import {
  parseBankEmailReceipt,
  type ParsedEmailReceipt,
} from '../engine/emailReceiptParser.ts';

const BANK_SENDER_KEYWORDS = [
  'mbbank',
  'vietcombank',
  'vcb',
  'techcombank',
  'bidv',
  'tpb',
  'tpbank',
  'vpbank',
  'acb',
  'vib',
  'sacombank',
  'ocb',
  'msb',
  'momo',
  'zalopay',
  'shopeepay',
  'shopee',
  'grab',
  'timo',
  'cake',
  'vietinbank',
  'agribank',
  'eximbank',
  'hdbank',
  'shb',
  'seabank',
  'lio',
  'lpbank',
  'namabank',
  'abbank',
];

const BANK_SUBJECT_KEYWORDS = [
  'giao dich',
  'giao dịch',
  'bien dong',
  'biến động',
  'thong bao',
  'thông báo',
  'chuyen tien',
  'chuyển tiền',
  'thanh toan',
  'thanh toán',
  'receipt',
  'biên lai',
  'hóa đơn',
];

export interface GmailScanItem {
  bankLabel: string;
  institutionId: string;
  accountHint?: string;
  direction: 'EXPENSE' | 'INCOME';
  amountVnd: number;
  note: string;
  counterparty?: string;
  occurredAt: string;
  alreadyExists: boolean;
  imported?: boolean;
  pairedAsTransfer?: boolean;
}

export interface GmailScanSummary {
  mode: 'preview' | 'import';
  fromDate: string;
  scannedEmails: number;
  matchedReceipts: number;
  newCount: number;
  duplicateCount: number;
  importedCount: number;
  items: GmailScanItem[];
}

function createImapClient(email: string, appPassword: string): ImapFlow {
  return new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: {
      user: email.trim(),
      pass: appPassword.replace(/\s+/g, ''),
    },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

export async function verifyGmailConnection(
  email: string,
  appPassword: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = createImapClient(email, appPassword);
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    lock.release();
    await client.logout();
    return { ok: true };
  } catch (err) {
    try {
      client.close();
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : String(err);
    const imapErr = err as { authenticationFailed?: boolean; serverResponseCode?: string };
    if (
      imapErr?.authenticationFailed ||
      imapErr?.serverResponseCode === 'AUTHENTICATIONFAILED' ||
      /AUTHENTICATIONFAILED|Invalid credentials|Application-specific password/i.test(msg)
    ) {
      return {
        ok: false,
        error:
          'Sai Email hoặc Mật khẩu ứng dụng (16 ký tự). Lưu ý: phải dùng đúng Gmail đã tạo Mật khẩu ứng dụng tại myaccount.google.com/apppasswords!',
      };
    }
    return {
      ok: false,
      error: `Không thể kết nối Gmail IMAP: ${msg}`,
    };
  }
}

function isAlreadyRecorded(
  db: DbInstance,
  userId: string,
  receipt: ParsedEmailReceipt
): boolean {
  // 1. Exact dedup_hash match (same email / same bank ref number)
  const exact = db
    .prepare('SELECT id FROM transactions WHERE user_id = ? AND dedup_hash = ? LIMIT 1')
    .get(userId, receipt.dedupHash);
  if (exact) return true;

  // 2. Fuzzy anti-duplicate against NotifyHook / Automate / manual entry (±90 seconds, exact same amount).
  // Note: If another row already exists from a DIFFERENT Gmail email (different exact occurred_at > 15s apart
  // and tagged with '[GMAIL]'), do NOT falsely drop a 2nd distinct card swipe of the same price!
  const ms = Date.parse(receipt.occurredAt);
  if (!Number.isFinite(ms)) return false;
  const minIso = new Date(ms - 90 * 1000).toISOString();
  const maxIso = new Date(ms + 90 * 1000).toISOString();

  const nearRows = db
    .prepare(
      `SELECT id, occurred_at, raw_source_text FROM transactions
       WHERE user_id = ?
         AND amount_vnd = ?
         AND review_status != 'IGNORED'
         AND (type = ? OR type = 'TRANSFER')
         AND occurred_at >= ?
         AND occurred_at <= ?
       LIMIT 5`
    )
    .all(userId, receipt.amountVnd, receipt.direction, minIso, maxIso) as Array<{
    id: string;
    occurred_at: string;
    raw_source_text: string | null;
  }>;

  for (const row of nearRows) {
    const isOtherGmail = (row.raw_source_text ?? '').startsWith('[GMAIL]');
    const diffSec = Math.abs(Date.parse(row.occurred_at) - ms) / 1000;
    if (isOtherGmail && diffSec > 10) {
      // Two distinct bank receipt emails with different timestamps -> both are real transactions!
      continue;
    }
    return true;
  }

  return false;
}

function looksLikeBankEmailEnvelope(fromText: string, subjectText: string): boolean {
  const f = fromText.toLowerCase();
  const s = subjectText.toLowerCase();
  if (BANK_SENDER_KEYWORDS.some((kw) => f.includes(kw))) return true;
  if (
    BANK_SUBJECT_KEYWORDS.some((kw) => s.includes(kw)) &&
    /bank|mb|vcb|tcb|momo|shopee|grab|the|thẻ|visa|master|jcb|credit|card/i.test(`${f} ${s}`)
  ) {
    return true;
  }
  return false;
}

export async function scanGmailReceipts(params: {
  db: DbInstance;
  userId: string;
  email: string;
  appPassword: string;
  fromDate: string; // YYYY-MM-DD (Vietnam date)
  mode: 'preview' | 'import';
  keepCurrentBalance: boolean;
  workspaceId?: string;
}): Promise<GmailScanSummary> {
  const sinceDate = new Date(`${params.fromDate}T00:00:00.000Z`);
  // Subtract 1 day buffer for IMAP SINCE timezone variance, then filter precisely by occurredAt!
  const imapSince = new Date(sinceDate.getTime() - 24 * 60 * 60 * 1000);
  const minOccurredMs = Date.parse(`${params.fromDate}T00:00:00+07:00`);

  const client = createImapClient(params.email, params.appPassword);
  const parsedReceipts: ParsedEmailReceipt[] = [];
  let scannedEmails = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const uids = await client.search({ since: imapSince }, { uid: true });
      const targetUids = Array.isArray(uids) ? uids.slice(-1000) : [];

      if (targetUids.length > 0) {
        // Phase 1: Lightweight envelope scan to filter only bank/receipt emails (fast!)
        const candidateUids: number[] = [];
        for await (const msg of client.fetch(targetUids, { envelope: true, uid: true }, { uid: true })) {
          scannedEmails += 1;
          const fromAddr =
            msg.envelope?.from
              ?.map((f) => `${f.name ?? ''} ${f.address ?? ''}`)
              .join(' ') ?? '';
          const subject = msg.envelope?.subject ?? '';
          if (looksLikeBankEmailEnvelope(fromAddr, subject)) {
            candidateUids.push(msg.uid);
          }
        }

        // Phase 2: Download and parse only matching bank/receipt emails (cap at 350 newest)
        const toParseUids = candidateUids.slice(-350);
        if (toParseUids.length > 0) {
          let parsedCounter = 0;
          for await (const msg of client.fetch(toParseUids, { source: true, uid: true }, { uid: true })) {
            if (!msg.source) continue;
            // Yield event loop every 4 emails so /api/health never times out on Render's shared CPU
            parsedCounter += 1;
            if (parsedCounter % 4 === 0) {
              await new Promise<void>((resolve) => setImmediate(resolve));
            }
            const parsed = await simpleParser(msg.source);
            const fromText = parsed.from?.text ?? '';
            const subject = parsed.subject ?? '';
            const textBody = parsed.text ?? undefined;
            const htmlBody = typeof parsed.html === 'string' ? parsed.html : undefined;
            const emailDateIso = parsed.date ? parsed.date.toISOString() : undefined;

            const receipt = parseBankEmailReceipt({
              from: fromText,
              subject,
              textBody,
              htmlBody,
              emailDateIso,
              messageId: parsed.messageId ?? `uid-${msg.uid}`,
              userId: params.userId,
            });

            if (receipt) {
              const occMs = Date.parse(receipt.occurredAt);
              if (!Number.isFinite(minOccurredMs) || !Number.isFinite(occMs) || occMs >= minOccurredMs) {
                parsedReceipts.push(receipt);
              }
            }
          }
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (err) {
    try {
      client.close();
    } catch {
      // ignore
    }
    throw err;
  }

  // Sort chronologically oldest -> newest so transfer pairing & historical sequence are exact
  parsedReceipts.sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));

  const items: GmailScanItem[] = [];
  let newCount = 0;
  let duplicateCount = 0;
  let importedCount = 0;

  for (const r of parsedReceipts) {
    const exists = isAlreadyRecorded(params.db, params.userId, r);
    if (exists) {
      duplicateCount += 1;
      items.push({
        bankLabel: r.bankLabel,
        institutionId: r.institutionId,
        accountHint: r.accountHint,
        direction: r.direction,
        amountVnd: r.amountVnd,
        note: r.note,
        counterparty: r.counterparty,
        occurredAt: r.occurredAt,
        alreadyExists: true,
        imported: false,
      });
      continue;
    }

    newCount += 1;
    let imported = false;
    let pairedAsTransfer = false;

    if (params.mode === 'import') {
      const ingestRes = ingestAndCleanTransaction(params.db, {
        userId: params.userId,
        workspaceId: params.workspaceId,
        institutionId: r.institutionId,
        accountHint: r.accountHint,
        direction: r.direction,
        amountVnd: r.amountVnd,
        balanceAfterVnd: r.balanceAfterVnd,
        counterparty: r.counterparty,
        counterpartyAccount: r.counterpartyAccount,
        note: r.note,
        rawSourceText: `[GMAIL] ${r.rawSnippet}`,
        source: 'WEBHOOK',
        occurredAt: r.occurredAt,
        dedupHash: r.dedupHash,
        skipBalanceUpdate: params.keepCurrentBalance,
      });

      if (!ingestRes.duplicate) {
        imported = true;
        importedCount += 1;
        pairedAsTransfer = ingestRes.pairedAsTransfer;
      } else {
        duplicateCount += 1;
        newCount -= 1;
      }
    }

    items.push({
      bankLabel: r.bankLabel,
      institutionId: r.institutionId,
      accountHint: r.accountHint,
      direction: r.direction,
      amountVnd: r.amountVnd,
      note: r.note,
      counterparty: r.counterparty,
      occurredAt: r.occurredAt,
      alreadyExists: false,
      imported,
      pairedAsTransfer,
    });
  }

  // Return newest first for convenient UI display
  items.reverse();

  return {
    mode: params.mode,
    fromDate: params.fromDate,
    scannedEmails,
    matchedReceipts: parsedReceipts.length,
    newCount,
    duplicateCount,
    importedCount,
    items,
  };
}
