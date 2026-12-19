import type { DbInstance } from '../db/schema.ts';
import { generateId } from '../utils/crypto.ts';

export function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

interface KeywordCategoryRule {
  slug: string;
  confidence: number;
  keywords: string[];
}

const VIETNAMESE_MERCHANT_DICTIONARY: KeywordCategoryRule[] = [
  {
    slug: 'coffee',
    confidence: 0.94,
    keywords: [
      'highlands',
      'phuc long',
      'katinat',
      'the coffee house',
      'starbucks',
      'cong ca phe',
      'trung nguyen',
      'ca phe',
      'cafe',
      'coffee',
      'tra sua',
      'gong cha',
      'koi the',
      'mixue',
      'phe la',
      'tra da',
      'matcha',
    ],
  },
  {
    slug: 'food',
    confidence: 0.92,
    keywords: [
      'pho ',
      'pho bo',
      'pho ga',
      'pho tai',
      'bun bo',
      'bun cha',
      'bun rieu',
      'bun dau',
      'com tam',
      'com trua',
      'com van phong',
      'banh mi',
      'hu tieu',
      'mi quang',
      'chao ',
      'xoi ',
      'grabfood',
      'shopeefood',
      'befood',
      'haidilao',
      'gogi',
      'kichi',
      'manwah',
      'pizza',
      'kfc',
      'jollibee',
      'lotteria',
      'mcdonald',
      'an sang',
      'an trua',
      'an toi',
      'an vat',
      'nhau',
      'lau ',
      'nuong ',
    ],
  },
  {
    slug: 'transport',
    confidence: 0.93,
    keywords: [
      'petrolimex',
      'pvoil',
      'do xang',
      'tien xang',
      'xanh sm',
      'gsm ',
      'grabbike',
      'grabcar',
      'grab ',
      'bebike',
      'becar',
      'gui xe',
      'giu xe',
      've xe',
      'metro',
      ' parking',
      'thu phi',
      'vetc',
      'epass',
      'sua xe',
      'rua xe',
      'thay nhot',
    ],
  },
  {
    slug: 'housing',
    confidence: 0.94,
    keywords: [
      'tien tro',
      'tien nha',
      'thue nha',
      'chu tro',
      'tien dien',
      'evn',
      'tien nuoc',
      'sawaco',
      'viettel',
      'vnpt',
      'fpt telecom',
      'wifi',
      'internet',
      'phi chung cu',
      'phi quan ly',
    ],
  },
  {
    slug: 'groceries',
    confidence: 0.92,
    keywords: [
      'winmart',
      'vinmart',
      'bach hoa xanh',
      'coopmart',
      'co.op',
      'aeon',
      'lotte mart',
      'big c',
      'tops market',
      'go!',
      'emart',
      'familymart',
      'circle k',
      'gs25',
      '7-eleven',
      'di cho',
      'sieu thi',
      'mua rau',
      'mua thit',
      'tap hoa',
    ],
  },
  {
    slug: 'shopping',
    confidence: 0.9,
    keywords: [
      'shopee',
      'lazada',
      'tiki',
      'tiktok shop',
      'uniqlo',
      'zara',
      'muji',
      'decathlon',
      'cellphones',
      'the gioi di dong',
      'fpt shop',
      'quan ao',
      'giay dep',
      'my pham',
    ],
  },
  {
    slug: 'health',
    confidence: 0.93,
    keywords: [
      'long chau',
      'pharmacity',
      'an khang',
      'nha thuoc',
      'mua thuoc',
      'benh vien',
      'phong kham',
      'nha khoa',
      'kham benh',
      'xet nghiem',
      'gym',
      'yoga',
    ],
  },
  {
    slug: 'subscriptions',
    confidence: 0.95,
    keywords: [
      'netflix',
      'spotify',
      'youtube premium',
      'icloud',
      'apple.com/bill',
      'google one',
      'chatgpt',
      'claude',
      'canva',
      'vieon',
      'fpt play',
    ],
  },
  {
    slug: 'social',
    confidence: 0.9,
    keywords: [
      'mung cuoi',
      'dam cuoi',
      'phong bi',
      'sinh nhat',
      'qua tang',
      'bieu bo me',
      'tu thien',
      'ung ho',
    ],
  },
  {
    slug: 'salary',
    confidence: 0.96,
    keywords: ['nhan luong', 'luong thang', 'luong ve', 'tien thuong', 'payroll', 'salary'],
  },
  {
    slug: 'side_income',
    confidence: 0.9,
    keywords: ['freelance', 'thu nhap phu', 'hoa hong', 'ban do', 'co tuc', 'lai tiet kiem'],
  },
];

export interface CategorizeInput {
  userId: string;
  workspaceId: string;
  direction: 'EXPENSE' | 'INCOME';
  amountVnd: number;
  note: string;
  counterparty?: string | null;
  counterpartyAccount?: string | null;
  occurredAt?: string;
  source: 'WEBHOOK' | 'TELEGRAM' | 'NLP' | 'MANUAL' | 'RECONCILE' | 'DEMO';
  isTransferHint?: boolean;
  isRefundHint?: boolean;
}

export interface CategorizeResult {
  categoryId: string | null;
  categorySlug: string | null;
  confidence: number;
  reviewStatus: 'CONFIRMED' | 'NEEDS_REVIEW';
  matchedBy: 'PERSONAL_ACCOUNT_RULE' | 'PERSONAL_KEYWORD_RULE' | 'PERSONAL_TIME_RULE' | 'DICTIONARY' | 'TIME_HEURISTIC' | 'FALLBACK';
}

export function categorizeTransaction(
  db: DbInstance,
  input: CategorizeInput
): CategorizeResult {
  const categories = db
    .prepare(
      'SELECT id, slug, kind FROM categories WHERE user_id = ? AND workspace_id = ?'
    )
    .all(input.userId, input.workspaceId) as Array<{
    id: string;
    slug: string;
    kind: 'EXPENSE' | 'INCOME';
  }>;

  const findCatById = (id: string) => categories.find((c) => c.id === id);
  const findCatBySlug = (slug: string) =>
    categories.find((c) => c.slug === slug && c.kind === input.direction) ??
    categories.find((c) => c.slug === slug);

  const paddedSearchText = ` ${stripVietnameseDiacritics(
    `${input.counterparty ?? ''} ${input.note ?? ''}`
  )} `;

  // 1. Check Personal Auto-Rules (learned from user's past 1-tap confirmations)
  const rules = db
    .prepare(
      `SELECT id, pattern_keyword, counterparty_account, hour_start, hour_end,
              min_amount_vnd, max_amount_vnd, category_id
       FROM auto_rules
       WHERE user_id = ? AND workspace_id = ?
       ORDER BY hit_count DESC, created_at DESC`
    )
    .all(input.userId, input.workspaceId) as Array<{
    id: string;
    pattern_keyword: string | null;
    counterparty_account: string | null;
    hour_start: number | null;
    hour_end: number | null;
    min_amount_vnd: number | null;
    max_amount_vnd: number | null;
    category_id: string;
  }>;

  // 1a. Exact counterparty bank account match
  if (input.counterpartyAccount) {
    for (const r of rules) {
      if (r.counterparty_account && r.counterparty_account === input.counterpartyAccount) {
        const cat = findCatById(r.category_id);
        if (cat && cat.kind === input.direction) {
          db.prepare('UPDATE auto_rules SET hit_count = hit_count + 1 WHERE id = ?').run(r.id);
          return {
            categoryId: cat.id,
            categorySlug: cat.slug,
            confidence: 0.97,
            reviewStatus: 'CONFIRMED',
            matchedBy: 'PERSONAL_ACCOUNT_RULE',
          };
        }
      }
    }
  }

  // 1b. Personal keyword / counterparty name rule
  for (const r of rules) {
    if (r.pattern_keyword) {
      const kw = stripVietnameseDiacritics(r.pattern_keyword);
      if (kw.length >= 3 && paddedSearchText.includes(kw)) {
        const cat = findCatById(r.category_id);
        if (cat && cat.kind === input.direction) {
          db.prepare('UPDATE auto_rules SET hit_count = hit_count + 1 WHERE id = ?').run(r.id);
          return {
            categoryId: cat.id,
            categorySlug: cat.slug,
            confidence: 0.96,
            reviewStatus: input.isTransferHint || input.isRefundHint ? 'NEEDS_REVIEW' : 'CONFIRMED',
            matchedBy: 'PERSONAL_KEYWORD_RULE',
          };
        }
      }
    }
  }

  // 1c. Personal time + amount band rule
  const txDate = input.occurredAt ? new Date(input.occurredAt) : new Date();
  const txHour = txDate.getUTCHours();
  for (const r of rules) {
    if (
      !r.pattern_keyword &&
      !r.counterparty_account &&
      r.hour_start !== null &&
      r.hour_end !== null
    ) {
      const inHour = txHour >= r.hour_start && txHour <= r.hour_end;
      const inMin = r.min_amount_vnd === null || input.amountVnd >= r.min_amount_vnd;
      const inMax = r.max_amount_vnd === null || input.amountVnd <= r.max_amount_vnd;
      if (inHour && inMin && inMax) {
        const cat = findCatById(r.category_id);
        if (cat && cat.kind === input.direction) {
          return {
            categoryId: cat.id,
            categorySlug: cat.slug,
            confidence: 0.84,
            reviewStatus: 'NEEDS_REVIEW',
            matchedBy: 'PERSONAL_TIME_RULE',
          };
        }
      }
    }
  }

  // 2. Built-in Vietnamese Merchant & Daily Life Dictionary
  for (const dictRule of VIETNAMESE_MERCHANT_DICTIONARY) {
    for (const kw of dictRule.keywords) {
      if (paddedSearchText.includes(kw)) {
        const cat = findCatBySlug(dictRule.slug);
        if (cat && cat.kind === input.direction) {
          const needsReview = Boolean(input.isTransferHint || input.isRefundHint);
          return {
            categoryId: cat.id,
            categorySlug: cat.slug,
            confidence: needsReview ? 0.68 : dictRule.confidence,
            reviewStatus: needsReview ? 'NEEDS_REVIEW' : 'CONFIRMED',
            matchedBy: 'DICTIONARY',
          };
        }
      }
    }
  }

  // 3. Smart Time-of-Day + Amount Heuristic (e.g. Lunch 11h-13h30 25k-75k -> Ăn uống suggestion queued for 21h Swipe Review)
  const vnHour = (txDate.getUTCHours() + 7) % 24;
  if (
    input.direction === 'EXPENSE' &&
    ((vnHour >= 6 && vnHour <= 9 && input.amountVnd >= 15000 && input.amountVnd <= 65000) ||
      (vnHour >= 11 && vnHour <= 14 && input.amountVnd >= 25000 && input.amountVnd <= 80000))
  ) {
    const foodCat = findCatBySlug('food');
    if (foodCat) {
      return {
        categoryId: foodCat.id,
        categorySlug: foodCat.slug,
        confidence: 0.74,
        reviewStatus: input.source === 'MANUAL' || input.source === 'NLP' ? 'CONFIRMED' : 'NEEDS_REVIEW',
        matchedBy: 'TIME_HEURISTIC',
      };
    }
  }

  // 4. Fallback default category for the workspace
  const fallbackCat =
    (input.direction === 'EXPENSE'
      ? findCatBySlug('other_expense') ?? categories.find((c) => c.kind === 'EXPENSE')
      : findCatBySlug('side_income') ?? categories.find((c) => c.kind === 'INCOME')) ?? null;

  // Direct user NLP / Manual input is intentional -> confirm unless ambiguous refund/transfer;
  // Background Webhook / Bank transfer to an unknown individual -> queue for 21:00 60s Swipe Review!
  const isDirectUserEntry = input.source === 'MANUAL' || input.source === 'NLP' || input.source === 'TELEGRAM';
  const confidence = isDirectUserEntry ? 0.85 : 0.42;
  const reviewStatus =
    isDirectUserEntry && !input.isTransferHint && !input.isRefundHint
      ? 'CONFIRMED'
      : 'NEEDS_REVIEW';

  return {
    categoryId: fallbackCat?.id ?? null,
    categorySlug: fallbackCat?.slug ?? null,
    confidence,
    reviewStatus,
    matchedBy: 'FALLBACK',
  };
}

const GENERIC_NOISE_TOKENS = new Set([
  'ibft',
  'mbvcb',
  'napas',
  'chuyen',
  'tien',
  'khoan',
  'thanh',
  'toan',
  'gd',
  'nd',
  'ref',
  'ct',
  'den',
  'tu',
  'qua',
  'cho',
]);

export function extractLearnableKeyword(
  counterparty: string | null | undefined,
  note: string | null | undefined
): string | null {
  if (counterparty && counterparty.trim().length >= 3) {
    return counterparty.trim().toUpperCase();
  }
  if (!note) return null;

  const cleaned = note
    .replace(/MBVCB\.\d+\./gi, ' ')
    .replace(/\b\d{5,}\b/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const meaningfulTokens = cleaned
    .split(' ')
    .filter((tok) => tok.length >= 2 && !GENERIC_NOISE_TOKENS.has(stripVietnameseDiacritics(tok)));

  if (meaningfulTokens.length === 0) return null;
  const candidate = meaningfulTokens.slice(0, 4).join(' ').toUpperCase();
  return candidate.length >= 3 ? candidate : null;
}

export function learnPersonalAutoRule(
  db: DbInstance,
  params: {
    userId: string;
    workspaceId: string;
    categoryId: string;
    counterparty?: string | null;
    counterpartyAccount?: string | null;
    note?: string | null;
    explicitKeyword?: string | null;
  }
): { ruleId: string; keyword: string | null; counterpartyAccount: string | null } | null {
  const keyword =
    params.explicitKeyword?.trim().toUpperCase() ||
    extractLearnableKeyword(params.counterparty, params.note);
  const acc = params.counterpartyAccount?.trim() || null;

  if (!keyword && !acc) return null;

  if (acc) {
    const existingAcc = db
      .prepare(
        'SELECT id FROM auto_rules WHERE user_id = ? AND workspace_id = ? AND counterparty_account = ?'
      )
      .get(params.userId, params.workspaceId, acc) as { id: string } | undefined;

    if (existingAcc) {
      db.prepare(
        'UPDATE auto_rules SET category_id = ?, pattern_keyword = COALESCE(?, pattern_keyword), hit_count = hit_count + 1 WHERE id = ?'
      ).run(params.categoryId, keyword, existingAcc.id);
      return { ruleId: existingAcc.id, keyword, counterpartyAccount: acc };
    }
  }

  if (keyword) {
    const existingKw = db
      .prepare(
        'SELECT id FROM auto_rules WHERE user_id = ? AND workspace_id = ? AND pattern_keyword = ?'
      )
      .get(params.userId, params.workspaceId, keyword) as { id: string } | undefined;

    if (existingKw) {
      db.prepare(
        'UPDATE auto_rules SET category_id = ?, hit_count = hit_count + 1 WHERE id = ?'
      ).run(params.categoryId, existingKw.id);
      return { ruleId: existingKw.id, keyword, counterpartyAccount: acc };
    }
  }

  const ruleId = generateId('rule');
  db.prepare(
    `INSERT INTO auto_rules (
      id, user_id, workspace_id, pattern_keyword, counterparty_account,
      hour_start, hour_end, min_amount_vnd, max_amount_vnd, category_id, hit_count, created_at
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, 1, ?)`
  ).run(
    ruleId,
    params.userId,
    params.workspaceId,
    keyword,
    acc,
    params.categoryId,
    new Date().toISOString()
  );

  return { ruleId, keyword, counterpartyAccount: acc };
}
