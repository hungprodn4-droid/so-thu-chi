export type ThemeMode = 'light' | 'dark';
export type BrandColor = 'gold' | 'emerald' | 'cobalt' | 'vermilion' | 'teal';
export type FontScaleMode = 'xl' | 'std';

export interface BrandColorOption {
  id: BrandColor;
  label: string;
  tagline: string;
  swatch: string;
  swatchBorder: string;
}

export const BRAND_COLOR_OPTIONS: BrandColorOption[] = [
  {
    id: 'gold',
    label: 'Vàng Tài Lộc',
    tagline: 'Nổi bật nhất • Chữ đen trên nền vàng đọc rõ ngoài trời',
    swatch: '#FACC15',
    swatchBorder: '#0F172A',
  },
  {
    id: 'emerald',
    label: 'Xanh Lục Bảo',
    tagline: 'Tài chính & tiết kiệm • Dịu mắt, có sức sống',
    swatch: '#059669',
    swatchBorder: '#064E3B',
  },
  {
    id: 'cobalt',
    label: 'Xanh Cobalt',
    tagline: 'Ngân hàng số quốc tế • Sắc nét, tin cậy',
    swatch: '#1D4ED8',
    swatchBorder: '#1E3A8A',
  },
  {
    id: 'vermilion',
    label: 'Đỏ Son Phát Tài',
    tagline: 'Đỏ son Á Đông • Cá tính, sang hơn cam cũ',
    swatch: '#DC2626',
    swatchBorder: '#7F1D1D',
  },
  {
    id: 'teal',
    label: 'Xanh Ngọc Hiện Đại',
    tagline: 'Trẻ trung, sạch sẽ • Cân bằng Thu & Chi',
    swatch: '#0D9488',
    swatchBorder: '#115E59',
  },
];

const THEME_STORAGE_KEY = 'stc_theme_mode';
const BRAND_STORAGE_KEY = 'stc_brand_color';
const FONT_SCALE_STORAGE_KEY = 'stc_font_scale';

const LIGHT_CANVAS_BY_BRAND: Record<BrandColor, string> = {
  gold: '#FFFDF7',
  emerald: '#F5FBF7',
  cobalt: '#F5F8FF',
  vermilion: '#FFFBF7',
  teal: '#F3FBFA',
};

export function getStoredTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

export function getStoredBrandColor(): BrandColor {
  try {
    const saved = localStorage.getItem(BRAND_STORAGE_KEY) as BrandColor | null;
    if (saved && saved in LIGHT_CANVAS_BY_BRAND) return saved;
  } catch {
    // ignore storage errors
  }
  return 'gold';
}

export function getStoredFontScale(): FontScaleMode {
  try {
    const saved = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
    if (saved === 'std' || saved === 'xl') return saved;
  } catch {
    // ignore storage errors
  }
  return 'xl';
}

function syncMetaThemeColor(mode: ThemeMode, brand: BrandColor): void {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', mode === 'dark' ? '#0B0F17' : LIGHT_CANVAS_BY_BRAND[brand]);
  }
}

export function applyTheme(mode: ThemeMode): void {
  document.documentElement.setAttribute('data-theme', mode);
  syncMetaThemeColor(mode, getStoredBrandColor());
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function applyBrandColor(brand: BrandColor): void {
  document.documentElement.setAttribute('data-brand', brand);
  syncMetaThemeColor(getStoredTheme(), brand);
  try {
    localStorage.setItem(BRAND_STORAGE_KEY, brand);
  } catch {
    // ignore storage errors
  }
}

export function applyFontScale(scale: FontScaleMode): void {
  document.documentElement.setAttribute('data-text-size', scale);
  try {
    localStorage.setItem(FONT_SCALE_STORAGE_KEY, scale);
  } catch {
    // ignore storage errors
  }
}

export function initTheme(): {
  theme: ThemeMode;
  brand: BrandColor;
  fontScale: FontScaleMode;
} {
  const theme = getStoredTheme();
  const brand = getStoredBrandColor();
  const fontScale = getStoredFontScale();
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-brand', brand);
  document.documentElement.setAttribute('data-text-size', fontScale);
  syncMetaThemeColor(theme, brand);
  return { theme, brand, fontScale };
}
