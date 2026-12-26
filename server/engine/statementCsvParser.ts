import crypto from 'node:crypto';
import type { DbInstance } from '../db/schema.ts';
import { generateId } from '../utils/crypto.ts';
import { ensureCreditRepayCategory } from './antiDoubleCount.ts';
import { categorizeTransaction } from './categorizer.ts';

export interface ParsedStatementRow {
  txDateRaw: string;
  occurredAtIso: string;
  txNo: string;
  debitVnd: number;
  creditVnd: number;
  balanceAfterVnd: number | null;
  details: string;
  counterparty: string;
  counterpartyAccount: string;
  remitterBank: string;
  amountVnd: number;
  direction: 'EXPENSE' | 'INCOME';
}

export interface StatementImportResult {
  totalParsed: number;
  importedCount: number;
  skippedDuplicateCount: number;
  expenseCount: number;
  incomeCount: number;
  transferCount: number;
  creditCardPaymentCount: number;
  selfTransferCount: number;
  instantRefundPairCount: number;
  closingBalanceVnd: number | null;
  accountId: string;
  accountName: string;
}

/**
 * RFC-4180 compliant CSV line/document parser handling quoted commas and CRLF/LF.
 */
function parseCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseVndCell(raw: string | undefined): number {
  if (!raw) return 0;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const val = Number.parseInt(digits, 10);
  return Number.isFinite(val) ? val : 0;
}

function parseVnDateTimeToIso(raw: string): string | null {
  const m = raw.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh, mi, ss = '00'] = m;
  // MB Bank statement timestamps are Vietnam local time (+07:00)
  const iso = `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+07:00`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function extractCustomerName(rows: string[][]): string | null {
  for (const r of rows.slice(0, 20)) {
    for (const cell of r) {
      const m = cell.match(/(?:Tên khách hàng|Customer name)\s*:\s*([A-ZÀ-Ỹ\s]{3,60})/i);
      if (m) return m[1].trim().replace(/\s+/g, ' ');
    }
  }
  return null;
}

export function parseMbBankStatementCsv(csvText: string): {
  customerName: string | null;
  rows: ParsedStatementRow[];
  closingBalanceVnd: number | null;
} {
  const matrix = parseCsvRows(csvText);
  const customerName = extractCustomerName(matrix);
  const parsed: ParsedStatementRow[] = [];

  for (const r of matrix) {
    if (r.length < 7) continue;
    const rawDate = (r[0] ?? '').trim();
    const iso = parseVnDateTimeToIso(rawDate);
    if (!iso) continue;

    const txNo = (r[2] ?? '').trim();
    const debitVnd = parseVndCell(r[3]);
    const creditVnd = parseVndCell(r[4]);
    const balRaw = (r[5] ?? '').trim();
    const balanceAfterVnd = balRaw ? parseVndCell(balRaw) : null;
    const details = (r[6] ?? '').trim().replace(/\s+/g, ' ');
    const counterparty = (r[7] ?? '').trim().replace(/\s+/g, ' ');
    const counterpartyAccount = (r[8] ?? '').trim();
    const remitterBank = (r[9] ?? '').trim();

    if (debitVnd <= 0 && creditVnd <= 0) continue;

    parsed.push({
      txDateRaw: rawDate,
      occurredAtIso: iso,
      txNo,
      debitVnd,
      creditVnd,
      balanceAfterVnd,
      details,
      counterparty,
      counterpartyAccount,
      remitterBank,
      amountVnd: debitVnd > 0 ? debitVnd : creditVnd,
      direction: debitVnd > 0 ? 'EXPENSE' : 'INCOME',
    });
  }

  const closingBalanceVnd =
    parsed.length > 0 ? parsed[parsed.length - 1].balanceAfterVnd : null;

  return { customerName, rows: parsed, closingBalanceVnd };
}

function normalizeAsciiUpper(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMbStatementNote(row: ParsedStatementRow, customerNameNorm: string | null): string {
  let d = row.details
    .replace(/^CUSTOMER\s+/i, '')
    .replace(/^MBCT\s+/i, '')
    .replace(/^MB\s+\d{6,14}\s+/i, '')
    .replace(/\bMa\s+(?:GD|giao\s+dich)\s*(?:\/\s*Trace)?\s*[:\s]*[A-Za-z0-9/\s-]+$/i, '')
    .replace(/\b(?:DLC|S2[A-Z0-9]|X2[A-Z0-9]|DL8)[A-Z0-9]{4,10}\s*\/\s*\d{4,8}\b/gi, '')
    .replace(/\bS\s+2[A-Z0-9]{5,8}\s*\/\s*\d{4,8}\b/gi, '')
    .replace(/\bX2[A-Z0-9]{4,8}\s+[A-Z0-9]{2,4}\s*\/\s*\d{4,8}\b/gi, '')
    .replace(/\b(?:QA[A-Z0-9]{6,10}|MBBMS\d+|APPMB\d+|VQRLOA\s*MB\d+|SEVQR\s+[A-Z0-9]+\s+\d+)\b/gi, '')
    .replace(/\bNGUYEN\s+MANH\s+HUNG\s+(?:chuyen\s+tien|thanh\s+toan)\b/gi, '')
    .replace(/\bNGUYEN\s+MANH\s+HUNG\b/gi, '')
    .replace(/^\s*1\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (customerNameNorm && customerNameNorm.length >= 5) {
    const escaped = customerNameNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    d = d
      .replace(new RegExp(`\\b${escaped}\\s*(?:chuyen\\s+tien|thanh\\s+toan)?\\b`, 'gi'), '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Strip meaningless short QR codes (e.g. "Z8EEQA", "1F1CBJ", "WDQUK9", "49SGU2")
  if (/^[A-Z0-9]{5,8}$/.test(d)) {
    d = '';
  }

  // Normalize verbose merchant names
  const cpClean = row.counterparty
    .replace(/\b(?:HO KINH DOANH|CONG TY CO PHAN|CONG TY CP|CONG TY TNHH|CTY CP THUONG MAI|CTY CP TM|CTCP TM|CTY TNHH|CN DA NANG)\s+/gi, '')
    .replace(/\bWINCOMMERCE GENERAL COMMERCIAL SERV\s*ICES JOINT STOCK COMPANY\b/gi, 'WinMart / WinCommerce')
    .replace(/\bBACH HOA\s+XANH\b/gi, 'Bách Hóa Xanh')
    .replace(/\bDIEN LUC DA NANG.*$/gi, 'Điện lực Đà Nẵng')
    .replace(/\bNGUYEN THI TH\s*UY LINH\b/gi, 'Nàng Macrame')
    .replace(/\bPHU PHE FOOD AN\s*D DRINK\b/gi, 'Phú Phê Food & Drink')
    .replace(/\s+/g, ' ')
    .trim();

  if (d && cpClean && !normalizeAsciiUpper(d).includes(normalizeAsciiUpper(cpClean).slice(0, 12))) {
    return `${d} — ${cpClean}`.slice(0, 140);
  }
  if (d) return d.slice(0, 140);
  if (cpClean) return cpClean.slice(0, 140);
  return row.details.slice(0, 140) || 'Giao dịch MB Bank';
}

function guessStatementCategorySlug(
  row: ParsedStatementRow,
  cleanNote: string
): { slug: string; confidence: number } | null {
  const hay = normalizeAsciiUpper(`${cleanNote} ${row.counterparty} ${row.details}`);

  if (row.direction === 'INCOME') {
    if (/LUONG|SALARY|THUONG|BONUS/.test(hay)) return { slug: 'salary', confidence: 0.92 };
    if (/LAI TIEN GUI|SHOPBACK|HOAN TIEN/.test(hay)) return { slug: 'side_income', confidence: 0.92 };
    return { slug: 'side_income', confidence: 0.85 };
  }

  // Specific Vietnamese merchant / expense patterns from real statements
  if (/DIEN LUC|TIEN DIEN|TIEN NUOC|CAN HO|TIEN NHA|TIEN TRO|WIFI|MOBIFONE|VIETTEL|VNPT/.test(hay)) {
    return { slug: 'housing', confidence: 0.94 };
  }
  if (/NHA THUOC|Y TE|BENH VIEN|PHONG KHAM|THUOC|TAI NAN|KHAM BENH/.test(hay)) {
    return { slug: 'health', confidence: 0.94 };
  }
  if (/COFFEE|CAFE|CA PHE|TRA SUA|PHU PHE|HIGHLANDS|KATINAT|PHUC LONG/.test(hay)) {
    return { slug: 'coffee', confidence: 0.93 };
  }
  if (/BACH HOA XANH|WINMART|WINCOMMERCE|WCM\d+|TAP HOA|SIEU THI|COOPMART|GO!|LOTTEMART/.test(hay)) {
    return { slug: 'groceries', confidence: 0.94 };
  }
  if (/COM |COM GA|PHO |HU TIEU|XUC XICH|AN TOI|AN TRUA|BEP |QUAN |CAKES|BANH|SAU RIENG|FOOD|DO AN|TRANG MIENG/.test(hay)) {
    return { slug: 'food', confidence: 0.92 };
  }
  if (/DEO CA|BAO DUONG|OTO |SON XE|XANG|GRAB|BE |XANH SM|GUI XE|HOC PHI LAI XE|LAI XE|GIAO THONG/.test(hay)) {
    return { slug: 'transport', confidence: 0.93 };
  }
  if (/PHOTOCOPY|BUT BI|SHOPEE|LAZADA|TIKTOK|MACRAME|CONG NGHE|HP ASIA/.test(hay)) {
    return { slug: 'shopping', confidence: 0.88 };
  }
  return null;
}

export function importMbBankStatementToAccount(
  db: DbInstance,
  params: {
    userId: string;
    accountId: string;
    csvText: string;
    treatSelfTransfersAsTransfer?: boolean;
    syncClosingBalance?: boolean;
  }
): StatementImportResult {
  const {
    userId,
    accountId,
    csvText,
    treatSelfTransfersAsTransfer = true,
    syncClosingBalance = true,
  } = params;

  const account = db
    .prepare('SELECT id, workspace_id, name, kind FROM accounts WHERE id = ? AND user_id = ?')
    .get(accountId, userId) as
    | { id: string; workspace_id: string; name: string; kind: string }
    | undefined;

  if (!account) {
    throw new Error('Không tìm thấy ví/tài khoản đích để nhập sao kê.');
  }

  const parsed = parseMbBankStatementCsv(csvText);
  if (parsed.rows.length === 0) {
    throw new Error('Không tìm thấy dòng giao dịch hợp lệ nào trong file CSV sao kê MB Bank.');
  }

  const customerNameNorm = parsed.customerName ? normalizeAsciiUpper(parsed.customerName) : null;

  // Detect instant double-debit + reversal refund pairs sharing the exact same Transaction No (e.g. Bach Hoa Xanh -25,522 / +25,522)
  const txNoMap = new Map<string, ParsedStatementRow[]>();
  for (const r of parsed.rows) {
    if (!r.txNo) continue;
    const arr = txNoMap.get(r.txNo) ?? [];
    arr.push(r);
    txNoMap.set(r.txNo, arr);
  }
  const instantReversalTxNos = new Set<string>();
  for (const [txNo, list] of txNoMap.entries()) {
    if (list.length === 2) {
      const hasDebit = list.some((x) => x.debitVnd > 0);
      const hasCredit = list.some((x) => x.creditVnd > 0);
      if (hasDebit && hasCredit && list[0].amountVnd === list[1].amountVnd) {
        instantReversalTxNos.add(txNo);
      }
    }
  }

  const wsCats = db
    .prepare('SELECT id, slug, kind FROM categories WHERE user_id = ? AND workspace_id = ?')
    .all(userId, account.workspace_id) as Array<{ id: string; slug: string; kind: string }>;
  const catBySlugKind = new Map(wsCats.map((c) => [`${c.kind}:${c.slug}`, c.id]));

  let importedCount = 0;
  let skippedDuplicateCount = 0;
  let expenseCount = 0;
  let incomeCount = 0;
  let transferCount = 0;
  let creditCardPaymentCount = 0;
  let selfTransferCount = 0;
  const seenInstantPairs = new Set<string>();

  const insertStmt = db.prepare(
    `INSERT INTO transactions (
      id, user_id, workspace_id, account_id, category_id, type,
      amount_vnd, net_amount_vnd, counterparty, counterparty_account, note,
      raw_source_text, source, confidence, review_status, transfer_pair_id,
      is_reimbursable, expected_self_share_vnd, balance_after_vnd,
      occurred_at, dedup_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, 'CONFIRMED', ?, 0, NULL, ?, ?, ?, ?)`
  );

  const checkDedupStmt = db.prepare(
    'SELECT id FROM transactions WHERE user_id = ? AND dedup_hash = ? LIMIT 1'
  );

  db.transaction(() => {
    for (let idx = 0; idx < parsed.rows.length; idx += 1) {
      const row = parsed.rows[idx];
      const dedupKey = `mbcsv|${account.id}|${row.txDateRaw}|${row.txNo}|${row.debitVnd}|${row.creditVnd}|${row.balanceAfterVnd ?? ''}`;
      const dedupHash = crypto.createHash('sha256').update(dedupKey).digest('hex');

      if (checkDedupStmt.get(userId, dedupHash)) {
        skippedDuplicateCount += 1;
        continue;
      }

      const cpNorm = normalizeAsciiUpper(row.counterparty);
      const isCreditCardPayment =
        row.direction === 'EXPENSE' &&
        /thanh\s*toan\s*(?:sao\s*ke\s*|du\s*no\s*)?the\s*tin\s*dung|tra\s*no\s*the\s*tin\s*dung|nap\s*the\s*tin\s*dung/i.test(
          normalizeAsciiUpper(row.details)
        );
      const isSelfTransfer =
        treatSelfTransfersAsTransfer &&
        Boolean(
          customerNameNorm &&
            cpNorm.length > 0 &&
            (cpNorm === customerNameNorm || cpNorm.includes(customerNameNorm))
        );
      const isInstantReversal = Boolean(row.txNo && instantReversalTxNos.has(row.txNo));

      let finalType: 'EXPENSE' | 'INCOME' | 'TRANSFER' = row.direction;
      let netAmountVnd = row.amountVnd;
      let categoryId: string | null = null;
      let confidence = 0.95;
      let transferPairId: string | null = null;
      let note = cleanMbStatementNote(row, customerNameNorm);

      if (isCreditCardPayment) {
        finalType = 'EXPENSE';
        netAmountVnd = row.amountVnd;
        categoryId = ensureCreditRepayCategory(db, userId, account.workspace_id);
        transferPairId = `ccstmt_${row.txNo || idx}`;
        note = 'Thanh toán sao kê thẻ tín dụng';
        creditCardPaymentCount += 1;
        expenseCount += 1;
      } else if (isInstantReversal) {
        finalType = 'TRANSFER';
        netAmountVnd = 0;
        transferPairId = `rev_${row.txNo}`;
        note =
          row.direction === 'EXPENSE'
            ? `Bị trừ trùng (đã hoàn ngay) — ${note}`
            : `Hoàn tiền trừ trùng — ${note}`;
        seenInstantPairs.add(row.txNo);
        transferCount += 1;
      } else if (isSelfTransfer) {
        finalType = 'TRANSFER';
        netAmountVnd = 0;
        transferPairId = `self_${row.txNo || idx}`;
        const bankTag = row.remitterBank
          .replace(/NH TMCP TIEN PHONG.*$/i, 'TPBank')
          .replace(/BIDV VN/i, 'BIDV')
          .trim();
        note =
          row.direction === 'EXPENSE'
            ? `Chuyển sang ${bankTag || 'TK cá nhân'} (nội bộ)`
            : `Nhận từ ${bankTag || 'TK cá nhân'} (nội bộ)`;
        selfTransferCount += 1;
        transferCount += 1;
      } else {
        // Categorize real Expense / Income using smart statement heuristics + user auto-rules
        const ruleGuess = categorizeTransaction(db, {
          userId,
          workspaceId: account.workspace_id,
          direction: row.direction,
          note: `${note} ${row.details}`.slice(0, 260),
          counterparty: row.counterparty || null,
          counterpartyAccount: row.counterpartyAccount || null,
          amountVnd: row.amountVnd,
          occurredAt: row.occurredAtIso,
          source: 'MANUAL',
        });

        const stmtGuess = guessStatementCategorySlug(row, note);
        const stmtCatId = stmtGuess
          ? catBySlugKind.get(`${row.direction}:${stmtGuess.slug}`) ?? null
          : null;

        // Priority: User's personal learned Auto-Rule > Specific Statement Heuristic > Default Categorizer
        const isPersonalRule =
          ruleGuess.matchedBy === 'PERSONAL_ACCOUNT_RULE' ||
          ruleGuess.matchedBy === 'PERSONAL_KEYWORD_RULE' ||
          ruleGuess.matchedBy === 'PERSONAL_TIME_RULE';
        if (isPersonalRule && ruleGuess.categoryId) {
          categoryId = ruleGuess.categoryId;
          confidence = ruleGuess.confidence;
        } else if (stmtCatId) {
          categoryId = stmtCatId;
          confidence = stmtGuess!.confidence;
        } else {
          categoryId = ruleGuess.categoryId;
          confidence = ruleGuess.confidence;
        }

        if (finalType === 'EXPENSE') expenseCount += 1;
        else incomeCount += 1;
      }

      insertStmt.run(
        generateId('tx'),
        userId,
        account.workspace_id,
        account.id,
        categoryId,
        finalType,
        row.amountVnd,
        netAmountVnd,
        row.counterparty || null,
        row.counterpartyAccount || null,
        note,
        `${row.txDateRaw} | ${row.txNo} | ${row.details} | ${row.counterparty}`.slice(0, 350),
        confidence,
        transferPairId,
        row.balanceAfterVnd,
        row.occurredAtIso,
        dedupHash,
        new Date().toISOString()
      );
      importedCount += 1;
    }

    if (syncClosingBalance && typeof parsed.closingBalanceVnd === 'number') {
      db.prepare('UPDATE accounts SET balance_vnd = ? WHERE id = ? AND user_id = ?').run(
        parsed.closingBalanceVnd,
        account.id,
        userId
      );
    }
  })();

  return {
    totalParsed: parsed.rows.length,
    importedCount,
    skippedDuplicateCount,
    expenseCount,
    incomeCount,
    transferCount,
    creditCardPaymentCount,
    selfTransferCount,
    instantRefundPairCount: seenInstantPairs.size,
    closingBalanceVnd: parsed.closingBalanceVnd,
    accountId: account.id,
    accountName: account.name,
  };
}
