import type { TransactionItem } from '../types.ts';

export interface WalletVisual {
  icon: string;
  accent: string;
  bgLight: string;
  inkLight: string;
  bgDark: string;
  inkDark: string;
  kindLabel: string;
}

const BANK_PALETTES: Array<Omit<WalletVisual, 'icon' | 'kindLabel'>> = [
  {
    accent: '#1D4ED8',
    bgLight: '#DBEAFE',
    inkLight: '#1E3A8A',
    bgDark: 'rgba(59, 130, 246, 0.22)',
    inkDark: '#93C5FD',
  },
  {
    accent: '#0F766E',
    bgLight: '#CCFBF1',
    inkLight: '#134E4A',
    bgDark: 'rgba(20, 184, 166, 0.22)',
    inkDark: '#5EEAD4',
  },
  {
    accent: '#B45309',
    bgLight: '#FEF3C7',
    inkLight: '#78350F',
    bgDark: 'rgba(245, 158, 11, 0.22)',
    inkDark: '#FCD34D',
  },
  {
    accent: '#0369A1',
    bgLight: '#E0F2FE',
    inkLight: '#0C4A6E',
    bgDark: 'rgba(14, 165, 233, 0.22)',
    inkDark: '#7DD3FC',
  },
  {
    accent: '#4338CA',
    bgLight: '#E0E7FF',
    inkLight: '#312E81',
    bgDark: 'rgba(99, 102, 241, 0.22)',
    inkDark: '#A5B4FC',
  },
];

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
  accountId?: string
): WalletVisual {
  const k = (kind || '').toUpperCase();
  const normName = (name || '').toLowerCase();

  if (k === 'CREDIT') {
    return {
      icon: '💳',
      accent: '#BE123C',
      bgLight: '#FFE4E6',
      inkLight: '#881337',
      bgDark: 'rgba(244, 63, 94, 0.22)',
      inkDark: '#FDA4AF',
      kindLabel: 'Thẻ tín dụng',
    };
  }

  if (k === 'CASH') {
    return {
      icon: '💵',
      accent: '#15803D',
      bgLight: '#DCFCE7',
      inkLight: '#14532D',
      bgDark: 'rgba(16, 185, 129, 0.22)',
      inkDark: '#6EE7B7',
      kindLabel: 'Tiền mặt',
    };
  }

  if (k === 'EWALLET') {
    if (normName.includes('zalo')) {
      return {
        icon: '📱',
        accent: '#0284C7',
        bgLight: '#E0F2FE',
        inkLight: '#075985',
        bgDark: 'rgba(14, 165, 233, 0.22)',
        inkDark: '#7DD3FC',
        kindLabel: 'Ví điện tử',
      };
    }
    return {
      icon: '📱',
      accent: '#BE185D',
      bgLight: '#FCE7F3',
      inkLight: '#831843',
      bgDark: 'rgba(219, 39, 119, 0.22)',
      inkDark: '#F9A8D4',
      kindLabel: 'Ví điện tử',
    };
  }

  // BANK accounts — assign signature colors for popular VN banks, or deterministic hash so multiple banks stay visually distinct
  let paletteIdx = 0;
  if (normName.includes('vietcombank') || normName.includes('vcb')) {
    paletteIdx = 1; // Teal-Green
  } else if (normName.includes('techcombank') || normName.includes('tcb')) {
    paletteIdx = 2; // Amber-Gold
  } else if (normName.includes('tpbank') || normName.includes('acb')) {
    paletteIdx = 4; // Indigo
  } else if (normName.includes('bidv') || normName.includes('vietin')) {
    paletteIdx = 3; // Sky Blue
  } else if (normName.includes('mb')) {
    paletteIdx = 0; // Royal Cobalt
  } else {
    paletteIdx = hashString(normName || accountId || 'bank') % BANK_PALETTES.length;
  }

  return {
    icon: '🏦',
    ...BANK_PALETTES[paletteIdx],
    kindLabel: 'Ngân hàng',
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
