export const LEGACY_SLUG_EMOJI: Record<string, string> = {
  food: '🍜',
  coffee: '☕',
  transport: '⛽',
  housing: '🏠',
  groceries: '🛒',
  shopping: '🛍️',
  health: '💊',
  subscriptions: '📺',
  social: '🎁',
  petty_cash: '🪙',
  other_expense: '🧾',
  salary: '💰',
  side_income: '📈',
  biz_ops: '📦',
  biz_ads: '📣',
  biz_revenue: '💵',
  custodial_out: '📤',
  custodial_in: '📥',
};

export const CATEGORY_EMOJI_OPTIONS = [
  '🍜',
  '☕',
  '🧋',
  '⛽',
  '🏠',
  '🛒',
  '🛍️',
  '💊',
  '🎮',
  '🎬',
  '✈️',
  '👶',
  '🐶',
  '🏋️',
  '🎁',
  '📚',
  '📱',
  '💄',
  '🔧',
  '📺',
  '💰',
  '📈',
  '🧧',
  '🧾',
];

export const CATEGORY_COLOR_OPTIONS = [
  '#EE4D2D',
  '#00A88F',
  '#0284C7',
  '#7C3AED',
  '#D97706',
  '#DC2626',
  '#16A34A',
  '#DB2777',
  '#475569',
];

/**
 * Resolves a category's visual emoji:
 * - If `icon` is a real emoji / Unicode symbol (e.g. "🧋", "🐶"), returns it directly.
 * - If `icon` is a legacy ASCII Lucide icon name (e.g. "utensils", "coffee"), maps via `slug`.
 */
export function resolveCategoryEmoji(
  icon?: string | null,
  slug?: string | null,
  fallback = '🧾'
): string {
  const trimmed = (icon ?? '').trim();
  if (trimmed && !/^[a-z0-9_-]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (slug && LEGACY_SLUG_EMOJI[slug]) {
    return LEGACY_SLUG_EMOJI[slug];
  }
  return fallback;
}
