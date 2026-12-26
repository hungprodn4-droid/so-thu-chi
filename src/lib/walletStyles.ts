import type { TransactionItem } from '../types.ts';

export interface WalletColorPreset {
  id: string;
  label: string;
  accent: string;
  bgLight: string;
  inkLight: string;
  bgDark: string;
  inkDark: string;
}

export const WALLET_COLOR_PRESETS: WalletColorPreset[] = [
  {
    id: 'cobalt',
    label: 'Xanh dương',
    accent: '#1D4ED8',
    bgLight: '#DBEAFE',
    inkLight: '#1E3A8A',
    bgDark: 'rgba(59, 130, 246, 0.24)',
    inkDark: '#93C5FD',
  },
  {
    id: 'crimson',
    label: 'Đỏ rượu',
    accent: '#BE123C',
    bgLight: '#FFE4E6',
    inkLight: '#881337',
    bgDark: 'rgba(244, 63, 94, 0.24)',
    inkDark: '#FDA4AF',
  },
  {
    id: 'emerald',
    label: 'Xanh lá',
    accent: '#15803D',
    bgLight: '#DCFCE7',
    inkLight: '#14532D',
    bgDark: 'rgba(16, 185, 129, 0.24)',
    inkDark: '#6EE7B7',
  },
  {
    id: 'pink',
    label: 'Hồng đậm',
    accent: '#BE185D',
    bgLight: '#FCE7F3',
    inkLight: '#831843',
    bgDark: 'rgba(219, 39, 119, 0.24)',
    inkDark: '#F9A8D4',
  },
  {
    id: 'teal',
    label: 'Xanh ngọc',
    accent: '#0F766E',
    bgLight: '#CCFBF1',
    inkLight: '#134E4A',
    bgDark: 'rgba(20, 184, 166, 0.24)',
    inkDark: '#5EEAD4',
  },
  {
    id: 'orange',
    label: 'Cam đất',
    accent: '#C2410C',
    bgLight: '#FFEDD5',
    inkLight: '#7C2D12',
    bgDark: 'rgba(249, 115, 22, 0.24)',
    inkDark: '#FDBA74',
  },
  {
    id: 'amber',
    label: 'Vàng hổ phách',
    accent: '#B45309',
    bgLight: '#FEF3C7',
    inkLight: '#78350F',
    bgDark: 'rgba(245, 158, 11, 0.24)',
    inkDark: '#FCD34D',
  },
  {
    id: 'indigo',
    label: 'Tím chàm',
    accent: '#4338CA',
    bgLight: '#E0E7FF',
    inkLight: '#312E81',
    bgDark: 'rgba(99, 102, 241, 0.24)',
    inkDark: '#A5B4FC',
  },
  {
    id: 'sky',
    label: 'Xanh biển',
    accent: '#0369A1',
    bgLight: '#E0F2FE',
    inkLight: '#0C4A6E',
    bgDark: 'rgba(14, 165, 233, 0.24)',
    inkDark: '#7DD3FC',
  },
  {
    id: 'slate',
    label: 'Đen than',
    accent: '#334155',
    bgLight: '#E2E8F0',
    inkLight: '#0F172A',
    bgDark: 'rgba(148, 163, 184, 0.22)',
    inkDark: '#E2E8F0',
  },
];

const PRESET_BY_ID = new Map(WALLET_COLOR_PRESETS.map((p) => [p.id, p]));

export interface WalletVisual {
  presetId: string;
  icon: string;
  accent: string;
  bgLight: string;
  inkLight: string;
  bgDark: string;
  inkDark: string;
  kindLabel: string;
}

const AUTO_BANK_PRESETS = ['cobalt', 'teal', 'amber', 'sky', 'indigo'] as const;

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function getWalletVisual(
  kind: string | undefined,
  name: string | undefined,
  accountId?: string,
  customColor?: string | null
): WalletVisual {
  const k = (kind || '').toUpperCase();
  const normName = (name || '').toLowerCase();

  const icon =
    k === 'CREDIT' ? '💳' : k === 'CASH' ? '💵' : k === 'EWALLET' ? '📱' : '🏦';
  const kindLabel =
    k === 'CREDIT'
      ? 'Thẻ tín dụng'
      : k === 'CASH'
        ? 'Tiền mặt'
        : k === 'EWALLET'
          ? 'Ví điện tử'
          : 'Ngân hàng';

  // 1. User-customized wallet color preset (cloud-synced!)
  if (customColor) {
    const customPreset = PRESET_BY_ID.get(customColor.toLowerCase());
    if (customPreset) {
      return {
        presetId: customPreset.id,
        icon,
        accent: customPreset.accent,
        bgLight: customPreset.bgLight,
        inkLight: customPreset.inkLight,
        bgDark: customPreset.bgDark,
        inkDark: customPreset.inkDark,
        kindLabel,
      };
    }
  }

  // 2. Smart defaults by wallet kind & Vietnamese bank name
  let defaultId = 'cobalt';
  if (k === 'CREDIT') {
    defaultId = 'crimson';
  } else if (k === 'CASH') {
    defaultId = 'emerald';
  } else if (k === 'EWALLET') {
    defaultId = normName.includes('zalo') ? 'sky' : 'pink';
  } else if (normName.includes('vietcombank') || normName.includes('vcb')) {
    defaultId = 'teal';
  } else if (normName.includes('techcombank') || normName.includes('tcb')) {
    defaultId = 'amber';
  } else if (normName.includes('tpbank') || normName.includes('acb')) {
    defaultId = 'indigo';
  } else if (normName.includes('bidv') || normName.includes('vietin')) {
    defaultId = 'sky';
  } else if (normName.includes('mb')) {
    defaultId = 'cobalt';
  } else {
    defaultId = AUTO_BANK_PRESETS[hashString(normName || accountId || 'bank') % AUTO_BANK_PRESETS.length];
  }

  const preset = PRESET_BY_ID.get(defaultId) ?? WALLET_COLOR_PRESETS[0];
  return {
    presetId: preset.id,
    icon,
    accent: preset.accent,
    bgLight: preset.bgLight,
    inkLight: preset.inkLight,
    bgDark: preset.bgDark,
    inkDark: preset.inkDark,
    kindLabel,
  };
}

export function isCreditLimitRestoreTx(tx: Pick<TransactionItem, 'type' | 'account_kind' | 'note'>): boolean {
  if (tx.type !== 'TRANSFER') return false;
  if (tx.account_kind === 'CREDIT') return true;
  return Boolean(
    tx.note && /^(?:Cộng hạn mức|Hoàn hạn mức|Đã thanh toán dư nợ)/i.test(tx.note)
  );
}

export function isCreditCardOutflowTransfer(
  tx: Pick<TransactionItem, 'type' | 'account_kind' | 'note'>
): boolean {
  if (tx.type !== 'TRANSFER') return false;
  if (tx.account_kind === 'CREDIT') return false;
  return Boolean(tx.note && /^(?:Trả\/Nạp thẻ|Trả sao kê)/i.test(tx.note));
}
