export interface ParsedNlpExpense {
  amountVnd: number;
  direction: 'EXPENSE' | 'INCOME';
  institutionId: string | null;
  accountKeyword: string | null;
  note: string;
  isReimbursable: boolean;
  isRefundHint: boolean;
  isTransferHint: boolean;
  parseConfidence: number;
}

interface WalletAlias {
  pattern: RegExp;
  institutionId: string;
  label: string;
}

// Use Unicode-aware boundaries (?<![\p{L}\p{N}]) ... (?![\p{L}\p{N}]) instead of ASCII \b for Vietnamese diacritics!
const WB_START = '(?<![\\p{L}\\p{N}])';
const WB_END = '(?![\\p{L}\\p{N}])';
const vnRe = (body: string, flags = 'iu') => new RegExp(`${WB_START}(?:${body})${WB_END}`, flags);

const WALLET_ALIASES: WalletAlias[] = [
  { pattern: vnRe('thẻ tín dụng|the tin dung|quẹt thẻ|quet the|thẻ visa|thẻ master|credit|visa|mastercard'), institutionId: 'credit_card', label: 'Thẻ tín dụng' },
  { pattern: vnRe('tiền mặt|tien mat|ví tiền mặt|tm|bóp'), institutionId: 'cash', label: 'Tiền mặt' },
  { pattern: vnRe('(?:ví\\s*)?momo'), institutionId: 'momo', label: 'MoMo' },
  { pattern: vnRe('(?:ví\\s*)?zalo(?:pay)?'), institutionId: 'zalopay', label: 'ZaloPay' },
  { pattern: vnRe('shopeepay'), institutionId: 'shopeepay', label: 'ShopeePay' },
  { pattern: vnRe('vietcombank|vcb'), institutionId: 'vcb', label: 'Vietcombank' },
  { pattern: vnRe('techcombank|tcb|tech'), institutionId: 'tcb', label: 'Techcombank' },
  { pattern: vnRe('mbbank|mb\\s*bank|mb'), institutionId: 'mbbank', label: 'MB Bank' },
  { pattern: vnRe('acb'), institutionId: 'acb', label: 'ACB' },
  { pattern: vnRe('bidv'), institutionId: 'bidv', label: 'BIDV' },
  { pattern: vnRe('vietinbank|ctg'), institutionId: 'vietinbank', label: 'VietinBank' },
  { pattern: vnRe('vpbank'), institutionId: 'vpbank', label: 'VPBank' },
  { pattern: vnRe('tpbank'), institutionId: 'tpbank', label: 'TPBank' },
  { pattern: vnRe('timo'), institutionId: 'timo', label: 'Timo' },
  { pattern: vnRe('cake'), institutionId: 'cake', label: 'Cake' },
];

const REIMBURSABLE_RE = vnRe(
  'chi hộ|chi ho|ứng trước|ung truoc|trả hộ|tra ho|trả trước nhóm|ăn nhóm ứng'
);

const REFUND_HINT_RE = vnRe(
  'hoàn tiền|hoan tien|trả tiền ăn|tra tien an|chuyển trả|chuyen tra|share bill|chia bill|trả lại tiền'
);

const TRANSFER_HINT_RE = vnRe(
  'nạp\\s*(?:ví|momo|zalopay|shopeepay)|rút tiền mặt|chuyển khoản nội bộ|chuyển sang ví|thanh toán\\s*(?:thẻ tín dụng|sao kê)'
);

const INCOME_RE = vnRe(
  'nhận lương|lương về|lương tháng|tiền thưởng|thưởng dự án|thu nhập|được cho|được tặng|bán đồ thu|khách chuyển'
);

const FILLER_WORDS_RE = vnRe('bằng|qua|ví|tài khoản|tk|hết|mất|giá', 'giu');

function extractVietnameseMoney(text: string): {
  amountVnd: number;
  matchedSubstring: string;
} | null {
  // 1. Compound millions: "3tr500k", "3tr5", "2m5", "3 củ 5", "1 triệu 250"
  const millionCompound = new RegExp(
    `(?:[+-]\\s*)?(\\d+)\\s*(?:tr|triệu|trieu|củ|cu|m)\\s*(\\d{1,3})\\s*(?:k|nghìn|nghin|ngàn|ngan)?${WB_END}`,
    'iu'
  ).exec(text);
  if (millionCompound) {
    const millions = Number.parseInt(millionCompound[1]!, 10);
    const tailStr = millionCompound[2]!;
    const tailScale =
      tailStr.length === 1 ? 100_000 : tailStr.length === 2 ? 10_000 : 1_000;
    const amountVnd = millions * 1_000_000 + Number.parseInt(tailStr, 10) * tailScale;
    return { amountVnd, matchedSubstring: millionCompound[0] };
  }

  // 2. Simple/decimal millions: "1.5tr", "25tr", "25 củ", "2,5 triệu", "1.2m"
  const millionSimple = new RegExp(
    `(?:[+-]\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(?:tr|triệu|trieu|củ|cu|m)${WB_END}`,
    'iu'
  ).exec(text);
  if (millionSimple) {
    const num = Number.parseFloat(millionSimple[1]!.replace(',', '.'));
    if (Number.isFinite(num) && num > 0) {
      return {
        amountVnd: Math.round(num * 1_000_000),
        matchedSubstring: millionSimple[0],
      };
    }
  }

  // 3. Slang hundreds of thousands: "5 xị" (500k), "2 lít" (200k)
  const hundredSlang = new RegExp(
    `(?:[+-]\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(?:xị|lít|lit)${WB_END}`,
    'iu'
  ).exec(text);
  if (hundredSlang) {
    const num = Number.parseFloat(hundredSlang[1]!.replace(',', '.'));
    if (Number.isFinite(num) && num > 0) {
      return {
        amountVnd: Math.round(num * 100_000),
        matchedSubstring: hundredSlang[0],
      };
    }
  }

  // 4. Thousands: "45k", "45.5k", "60 cành", "45 nghìn", "45 ngàn"
  const thousandMatch = new RegExp(
    `(?:[+-]\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(?:k|nghìn|nghin|ngàn|ngan|cành|canh)${WB_END}`,
    'iu'
  ).exec(text);
  if (thousandMatch) {
    const num = Number.parseFloat(thousandMatch[1]!.replace(',', '.'));
    if (Number.isFinite(num) && num > 0) {
      return {
        amountVnd: Math.round(num * 1_000),
        matchedSubstring: thousandMatch[0],
      };
    }
  }

  // 5. Formatted VND with separators or currency suffix: "45.000đ", "1,200,000 VND", "250000đ", "45000"
  const formattedVnd = new RegExp(
    `(?:[+-]\\s*)?(\\d{1,3}(?:[.,]\\d{3})+|\\d{4,10})\\s*(?:đ|vnd|vnđ|đồng)?${WB_END}`,
    'iu'
  ).exec(text);
  if (formattedVnd) {
    const digits = formattedVnd[1]!.replace(/[^\d]/g, '');
    const val = Number.parseInt(digits, 10);
    if (Number.isFinite(val) && val > 0) {
      return { amountVnd: val, matchedSubstring: formattedVnd[0] };
    }
  }

  // 6. Bare small number shorthand at end: "trà đá 10", "phở 45" -> 10,000 / 45,000
  const bareSmall = new RegExp(`${WB_START}(\\d{1,3})\\s*$`, 'iu').exec(text.trim());
  if (bareSmall) {
    const n = Number.parseInt(bareSmall[1]!, 10);
    if (n > 0) {
      return { amountVnd: n * 1_000, matchedSubstring: bareSmall[0] };
    }
  }

  return null;
}

export function parseVietnameseExpenseText(rawInput: string): ParsedNlpExpense | null {
  const trimmed = (rawInput ?? '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;

  const extractedMoney = extractVietnameseMoney(trimmed);
  if (!extractedMoney || extractedMoney.amountVnd <= 0) {
    return null;
  }

  let working = trimmed.replace(extractedMoney.matchedSubstring, ' ');
  let institutionId: string | null = null;
  let accountKeyword: string | null = null;

  for (const alias of WALLET_ALIASES) {
    if (alias.pattern.test(working)) {
      institutionId = alias.institutionId;
      accountKeyword = alias.label;
      working = working.replace(alias.pattern, ' ');
      break;
    }
  }

  const lowerAll = trimmed.toLowerCase();
  const isReimbursable = REIMBURSABLE_RE.test(lowerAll);
  const isRefundHint = REFUND_HINT_RE.test(lowerAll);
  const isTransferHint = TRANSFER_HINT_RE.test(lowerAll);
  const isExplicitIncome =
    /^\s*\+/.test(trimmed) || isRefundHint || INCOME_RE.test(lowerAll);

  const direction: 'EXPENSE' | 'INCOME' = isExplicitIncome ? 'INCOME' : 'EXPENSE';

  const cleanedNote = working
    .replace(FILLER_WORDS_RE, ' ')
    .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const finalNote = cleanedNote
    ? cleanedNote.charAt(0).toUpperCase() + cleanedNote.slice(1)
    : direction === 'INCOME'
      ? 'Khoản thu nhanh'
      : 'Chi tiêu nhanh';

  return {
    amountVnd: extractedMoney.amountVnd,
    direction,
    institutionId,
    accountKeyword,
    note: finalNote,
    isReimbursable,
    isRefundHint,
    isTransferHint,
    parseConfidence: cleanedNote.length >= 2 ? 0.92 : 0.7,
  };
}
