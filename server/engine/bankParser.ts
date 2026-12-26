import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/schema.ts';
import { sha256Hex } from '../utils/crypto.ts';

export interface ParserPatternConfig {
  name: string;
  regex: string;
  flags?: string;
  defaultDirection?: 'EXPENSE' | 'INCOME';
}

export interface InstitutionParserConfig {
  id: string;
  name: string;
  kind: 'BANK' | 'EWALLET' | 'CREDIT';
  packageNames: string[];
  senderAliases: string[];
  patterns: ParserPatternConfig[];
}

export interface BankParserConfigFile {
  version: string;
  updatedAt: string;
  description?: string;
  institutions: InstitutionParserConfig[];
}

export interface RawNotificationInput {
  text: string;
  title?: string;
  sender?: string;
  packageName?: string;
  receivedAt?: string;
  userId?: string;
}

export interface ParsedBankTransaction {
  matched: boolean;
  institutionId: string;
  institutionName: string;
  patternName: string;
  direction: 'EXPENSE' | 'INCOME';
  amountVnd: number;
  balanceAfterVnd: number | null;
  accountHint: string | null;
  counterparty: string | null;
  counterpartyAccount: string | null;
  note: string;
  dedupHash: string;
}

let cachedConfig: BankParserConfigFile | null = null;

const DEFAULT_CONFIG_PATH = path.resolve(process.cwd(), 'config', 'bank-parsers.json');

export function loadDefaultConfigFromDisk(): BankParserConfigFile {
  const raw = fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf8');
  return JSON.parse(raw) as BankParserConfigFile;
}

export function getActiveParserConfig(): BankParserConfigFile {
  if (cachedConfig) return cachedConfig;

  try {
    const db = getDb();
    const row = db
      .prepare("SELECT value FROM system_settings WHERE key = 'remote_parser_config'")
      .get() as { value: string } | undefined;
    if (row?.value) {
      cachedConfig = JSON.parse(row.value) as BankParserConfigFile;
      return cachedConfig;
    }
  } catch {
    // Fall back to disk config if DB not yet initialized
  }

  cachedConfig = loadDefaultConfigFromDisk();
  return cachedConfig;
}

export function updateActiveParserConfig(newConfig: BankParserConfigFile): BankParserConfigFile {
  if (!newConfig || !Array.isArray(newConfig.institutions)) {
    throw new Error('Cấu hình parser không hợp lệ: thiếu danh sách institutions.');
  }

  // Validate every regex compiles before accepting hot-reload
  for (const inst of newConfig.institutions) {
    if (!inst.id || !Array.isArray(inst.patterns)) {
      throw new Error(`Cấu hình ngân hàng '${inst.id || 'unknown'}' không hợp lệ.`);
    }
    for (const pat of inst.patterns) {
      new RegExp(pat.regex, pat.flags ?? 'is');
    }
  }

  const stamped: BankParserConfigFile = {
    ...newConfig,
    updatedAt: new Date().toISOString(),
  };

  const db = getDb();
  db.prepare(
    `INSERT INTO system_settings (key, value) VALUES ('remote_parser_config', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(JSON.stringify(stamped, null, 2));

  cachedConfig = stamped;
  return stamped;
}

export function resetParserConfigToDiskDefault(): BankParserConfigFile {
  const diskConfig = loadDefaultConfigFromDisk();
  try {
    const db = getDb();
    db.prepare("DELETE FROM system_settings WHERE key = 'remote_parser_config'").run();
  } catch {
    // ignore
  }
  cachedConfig = diskConfig;
  return diskConfig;
}

export async function syncParserConfigFromRemoteUrl(url: string): Promise<BankParserConfigFile> {
  const resp = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!resp.ok) {
    throw new Error(`Không thể tải cấu hình từ URL (${resp.status}).`);
  }
  const json = (await resp.json()) as BankParserConfigFile;
  return updateActiveParserConfig(json);
}

export function parseVndInteger(rawAmount: string | undefined | null): number | null {
  if (!rawAmount) return null;
  const cleaned = rawAmount.trim().replace(/[^\d]/g, '');
  if (!cleaned) return null;
  const val = Number.parseInt(cleaned, 10);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function normalizeDirection(
  sign: string | undefined,
  verb: string | undefined,
  defaultDir?: 'EXPENSE' | 'INCOME'
): 'EXPENSE' | 'INCOME' {
  if (sign === '+') return 'INCOME';
  if (sign === '-') return 'EXPENSE';
  if (verb) {
    const v = verb.toLowerCase();
    if (v.includes('nhận') || v.includes('tăng') || v.includes('cộng') || v.includes('nạp')) {
      return 'INCOME';
    }
    if (v.includes('giảm') || v.includes('trừ') || v.includes('thanh toán') || v.includes('chuyển')) {
      return 'EXPENSE';
    }
  }
  return defaultDir ?? 'EXPENSE';
}

function extractLast4AccountHint(rawAcc: string | undefined): string | null {
  if (!rawAcc) return null;
  const digits = rawAcc.replace(/[^\d]/g, '');
  if (digits.length >= 4) {
    return digits.slice(-4);
  }
  return rawAcc.trim() || null;
}

function extractCounterpartyFromBankNote(note: string): {
  counterparty: string | null;
  counterpartyAccount: string | null;
} {
  if (!note) return { counterparty: null, counterpartyAccount: null };
  const clean = note.replace(/\s+/g, ' ').trim();

  // Check IBFT / MBVCB / NAPAS transfer note patterns
  const ibftMatch = clean.match(
    /(?:IBFT|MBVCB\.\d+\.|CT DEN:?|CHUYEN TIEN DEN\s*)([A-Z\s]{4,35}?)(?:\s+(?:chuyen|ck|thanh toan|tra tien)|\.|$)/i
  );
  if (ibftMatch?.[1]) {
    return {
      counterparty: ibftMatch[1].trim(),
      counterpartyAccount: null,
    };
  }

  const stkMatch = clean.match(/(?:STK|TK)[:\s]*(\d{6,16})/i);
  return {
    counterparty: null,
    counterpartyAccount: stkMatch?.[1] ?? null,
  };
}

function computeNotificationDedupHash(params: {
  userId?: string;
  institutionId: string;
  direction: 'EXPENSE' | 'INCOME';
  amountVnd: number;
  balanceAfterVnd: number | null;
  note: string;
  receivedAt?: string;
}): string {
  const ts = params.receivedAt ? new Date(params.receivedAt).getTime() : Date.now();
  const tenMinBucket = Math.floor((Number.isFinite(ts) ? ts : Date.now()) / (10 * 60 * 1000));
  const normNote = params.note.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 60);
  const anchor =
    params.balanceAfterVnd !== null
      ? `bal:${params.balanceAfterVnd}`
      : `note:${normNote}|bkt:${tenMinBucket}`;
  return sha256Hex(
    `${params.userId ?? 'anon'}|${params.institutionId}|${params.direction}|${params.amountVnd}|${anchor}`
  );
}

export function parseBankNotification(
  input: RawNotificationInput
): ParsedBankTransaction | null {
  const rawText = (input.text ?? '').trim();
  if (!rawText) return null;

  const mergedText =
    input.title && !rawText.toLowerCase().includes(input.title.toLowerCase())
      ? `${input.title.trim()}: ${rawText}`
      : rawText;
  const combinedText = mergedText.length > 2500 ? mergedText.slice(0, 2500) : mergedText;

  const config = getActiveParserConfig();
  const pkgLower = (input.packageName ?? '').trim().toLowerCase();
  const senderLower = `${input.sender ?? ''} ${input.title ?? ''}`.trim().toLowerCase();

  const combinedLower = combinedText.toLowerCase();
  const hasCardCue =
    /(?:thẻ\s*(?:tín dụng|visa|master|jcb|mb|quốc tế)?|the\s*(?:tin dung|visa|master|jcb|mb)|hạn mức|han muc|số thẻ|so the|thông tin thẻ|thong tin the|giao dịch thẻ|giao dich the|credit\s*card|\bvisa\b|\bmastercard\b|\bjcb\b)/i.test(
      combinedLower
    ) && !/^\s*(?:sd\s*)?tk\s*[:\d*x]/i.test(combinedLower);

  // Rank candidate institutions so credit card cues win over bank debit accounts when text is clearly a card swipe
  const ranked = [...config.institutions].sort((a, b) => {
    const score = (inst: InstitutionParserConfig) => {
      let pts = 0;
      if (hasCardCue && inst.kind === 'CREDIT') pts += 150;
      if (pkgLower && inst.packageNames.some((p) => p.toLowerCase() === pkgLower)) pts += 100;
      if (
        senderLower &&
        inst.senderAliases.some((s) => senderLower.includes(s.toLowerCase()))
      ) {
        pts += 60;
      }
      if (inst.senderAliases.some((s) => combinedLower.includes(s.toLowerCase()))) {
        pts += 30;
      }
      return pts;
    };
    return score(b) - score(a);
  });

  for (const inst of ranked) {
    for (const pat of inst.patterns) {
      const re = new RegExp(pat.regex, pat.flags ?? 'is');
      const match = re.exec(rawText) ?? re.exec(combinedText);
      if (!match) continue;

      const groups = (match.groups ?? {}) as Record<string, string | undefined>;
      const amountVnd = parseVndInteger(groups.amount);
      if (!amountVnd) continue;

      const direction = normalizeDirection(groups.sign, groups.verb, pat.defaultDirection);
      const fallbackBalanceMatch = /(?:(?<!^)\bSD|Số dư(?:\s*hiện tại|\s*khả dụng|\s*ví)?)\s*[:\s]\s*(?<bal>\d{1,3}(?:[.,]\d{3})+|\d{4,12})\s*(?:VND|VNĐ|đ)?/i.exec(
        rawText
      );
      const balanceAfterVnd =
        parseVndInteger(groups.balance) ??
        parseVndInteger(fallbackBalanceMatch?.groups?.bal);

      const accountHint = extractLast4AccountHint(groups.account ?? groups.accountAlt);

      const fallbackNoteMatch =
        /(?:Nội dung(?:\s*GD|\s*giao dịch)?|Noi dung(?:\s*GD|\s*giao dich)?|ND|Ref|Lời nhắn|Diễn giải|Đơn vị chấp nhận thẻ|Merchant|MSG)\s*[:]\s*(?<nt>[^|\n;]{2,140})/i.exec(
          rawText
        ) ??
        /(?:Ref|ND|Nội dung|Lời nhắn|MSG)\s+(?<nt>[^|\n;]{2,140})$/i.exec(rawText);
      const atMerchantMatch =
        /(?:\btại\b|\btai\b|\bat\b)\s+(?<mer>[^|\n;.,]{2,80})/i.exec(rawText);

      const rawNote = (
        groups.note ??
        fallbackNoteMatch?.groups?.nt ??
        groups.counterparty ??
        (atMerchantMatch?.groups?.mer ? `Chi tiêu tại ${atMerchantMatch.groups.mer.trim()}` : '')
      )
        .replace(/\.\s*(?:Số dư|Hạn mức|HM\s*còn\s*lại).*$/i, '')
        .replace(/\|\s*(?:SD|Số dư|HM|Hạn mức).*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();

      const extracted = extractCounterpartyFromBankNote(rawNote);
      const counterparty =
        groups.counterparty?.trim() ||
        atMerchantMatch?.groups?.mer?.trim() ||
        extracted.counterparty ||
        null;
      const cleanedSmsNote = rawNote
        .replace(/\b[A-Z]{2,}(?:\s+[A-Z]{2,}){1,4}\s+chuyen\s*(?:tien(?:\s*nhanh)?|khoan)\b/gi, ' ')
        .replace(/^[\s\-:._,|/]+|[\s\-:._,|/]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      // For credit card notifications, if structured note wasn't captured, keep a clean snippet of the text so user always knows what they bought!
      let fallbackCardSnippet = '';
      if (!cleanedSmsNote && inst.kind === 'CREDIT') {
        fallbackCardSnippet = rawText
          .replace(/(?:Hạn mức|HM)[^|\n]*/gi, ' ')
          .replace(/(?:Số thẻ|Thẻ|The)\s*[\d*xX.]{4,24}/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
      }

      const note =
        cleanedSmsNote ||
        (counterparty
          ? `${direction === 'EXPENSE' ? 'Chi tiêu tại' : 'Nhận từ'} ${counterparty}`
          : fallbackCardSnippet || `${inst.name} ${direction === 'EXPENSE' ? 'chi' : 'thu'}`);

      const dedupHash = computeNotificationDedupHash({
        userId: input.userId,
        institutionId: inst.id,
        direction,
        amountVnd,
        balanceAfterVnd,
        note,
        receivedAt: input.receivedAt,
      });

      return {
        matched: true,
        institutionId: inst.id,
        institutionName: inst.name,
        patternName: pat.name,
        direction,
        amountVnd,
        balanceAfterVnd,
        accountHint,
        counterparty,
        counterpartyAccount: extracted.counterpartyAccount,
        note,
        dedupHash,
      };
    }
  }

  // Generic Vietnamese balance-change fallback when bank slightly alters wording
  const genericRegex =
    /(?:TK|Tài khoản|Số dư|GD|Ví|Thanh toán)[^+-]*?(?<sign>[+-])\s*(?<amount>\d{1,3}(?:[.,]\d{3})+)\s*(?:VND|VNĐ|đ)(?:.*?(?:SD|Số dư)[:\s]*(?<balance>\d{1,3}(?:[.,]\d{3})+)\s*(?:VND|VNĐ|đ))?(?:.*?(?:ND|Nội dung|Ref|Lời nhắn)[:\s]*(?<note>.+))?$/is;

  const genMatch = genericRegex.exec(combinedText);
  if (genMatch?.groups) {
    const amountVnd = parseVndInteger(genMatch.groups.amount);
    if (amountVnd) {
      const direction = genMatch.groups.sign === '+' ? 'INCOME' : 'EXPENSE';
      const balanceAfterVnd = parseVndInteger(genMatch.groups.balance);
      const note = (genMatch.groups.note ?? combinedText).replace(/\s+/g, ' ').trim();
      const matchedAliasInst = config.institutions.find(
        (i) =>
          (pkgLower && i.packageNames.some((p) => p.toLowerCase() === pkgLower)) ||
          i.senderAliases.some((s) => combinedText.toLowerCase().includes(s.toLowerCase()))
      );
      const instId = matchedAliasInst?.id ?? 'generic_bank';
      const instName = matchedAliasInst?.name ?? 'Ngân hàng / Ví';

      return {
        matched: true,
        institutionId: instId,
        institutionName: instName,
        patternName: 'Generic VN Balance Fallback',
        direction,
        amountVnd,
        balanceAfterVnd,
        accountHint: null,
        counterparty: null,
        counterpartyAccount: null,
        note,
        dedupHash: computeNotificationDedupHash({
          userId: input.userId,
          institutionId: instId,
          direction,
          amountVnd,
          balanceAfterVnd,
          note,
          receivedAt: input.receivedAt,
        }),
      };
    }
  }

  return null;
}
