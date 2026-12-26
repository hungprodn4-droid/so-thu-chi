export type ThemeMode = 'light' | 'dark';
export type UiStyle = 'crisp' | 'minimal' | 'obsidian_card' | 'bento';
export type BrandColor =
  | 'gold'
  | 'emerald'
  | 'cobalt'
  | 'vermilion'
  | 'teal'
  | 'orange'
  | 'coral'
  | 'slate';

export interface UiStyleOption {
  id: UiStyle;
  label: string;
  desc: string;
}

export interface BrandColorOption {
  id: BrandColor;
  label: string;
  tagline: string;
  swatch: string;
  swatchBorder: string;
}

export const UI_STYLE_OPTIONS: UiStyleOption[] = [
  {
    id: 'crisp',
    label: 'Viền Sắc (Kiểu E)',
    desc: 'Viền đậm sắc nét, bóng nổi rõ từng khối',
  },
  {
    id: 'minimal',
    label: 'Tối Giản (Apple)',
    desc: 'Thẻ bo tròn mềm mại, không viền gắt',
  },
  {
    id: 'obsidian_card',
    label: 'Thẻ Đen Sang (Kiểu A)',
    desc: 'Nền sáng sạch + Thẻ tổng số dư đen kim loại',
  },
  {
    id: 'bento',
    label: 'Khối Màu (Kiểu B)',
    desc: 'Các ô khối màu nhẹ nhàng, bo tròn dịu mắt',
  },
];

export const BRAND_COLOR_OPTIONS: BrandColorOption[] = [
  {
    id: 'gold',
    label: 'Vàng Tài Lộc',
    tagline: 'Tương phản cao, nổi bật ngoài trời',
    swatch: '#FACC15',
    swatchBorder: '#0F172A',
  },
  {
    id: 'emerald',
    label: 'Xanh Lục Bảo',
    tagline: 'Tài chính & tiết kiệm, dịu mắt',
    swatch: '#059669',
    swatchBorder: '#064E3B',
  },
  {
    id: 'cobalt',
    label: 'Xanh Cobalt',
    tagline: 'Ngân hàng số quốc tế, sắc nét',
    swatch: '#1D4ED8',
    swatchBorder: '#1E3A8A',
  },
  {
    id: 'vermilion',
    label: 'Đỏ Son',
    tagline: 'Phát tài Á Đông, cá tính mạnh',
    swatch: '#DC2626',
    swatchBorder: '#7F1D1D',
  },
  {
    id: 'teal',
    label: 'Xanh Ngọc',
    tagline: 'Trẻ trung, hiện đại, cân bằng',
    swatch: '#0D9488',
    swatchBorder: '#115E59',
  },
  {
    id: 'orange',
    label: 'Cam Năng Động',
    tagline: 'Ấm áp, dễ nhận diện nút bấm',
    swatch: '#EA580C',
    swatchBorder: '#7C2D12',
  },
  {
    id: 'coral',
    label: 'Hồng San Hô',
    tagline: 'Tươi tắn, nổi bật, thân thiện',
    swatch: '#DB2777',
    swatchBorder: '#831843',
  },
  {
    id: 'slate',
    label: 'Đen Tối Giản',
    tagline: 'Trắng đen cổ điển, tối đa rõ nét',
    swatch: '#0F172A',
    swatchBorder: '#0F172A',
  },
];

export const UI_ZOOM_STEPS = [90, 100, 110, 120, 130, 140] as const;
export type UiZoomPercent = (typeof UI_ZOOM_STEPS)[number];

const THEME_STORAGE_KEY = 'stc_theme_mode';
const STYLE_STORAGE_KEY = 'stc_ui_style';
const BRAND_STORAGE_KEY = 'stc_brand_color';
const ZOOM_STORAGE_KEY = 'stc_ui_zoom';

const LIGHT_CANVAS_BY_BRAND: Record<BrandColor, string> = {
  gold: '#FFFDF7',
  emerald: '#F5FBF7',
  cobalt: '#F5F8FF',
  vermilion: '#FFFBF7',
  teal: '#F3FBFA',
  orange: '#FFF9F4',
  coral: '#FFF6FA',
  slate: '#F6F7F9',
};

export function getStoredTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
}

export function getStoredUiStyle(): UiStyle {
  try {
    const saved = localStorage.getItem(STYLE_STORAGE_KEY) as UiStyle | null;
    if (
      saved === 'crisp' ||
      saved === 'minimal' ||
      saved === 'obsidian_card' ||
      saved === 'bento'
    ) {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'crisp';
}

export function getStoredBrandColor(): BrandColor {
  try {
    const saved = localStorage.getItem(BRAND_STORAGE_KEY) as BrandColor | null;
    if (saved && saved in LIGHT_CANVAS_BY_BRAND) return saved;
  } catch {
    // ignore
  }
  return 'gold';
}

export function getStoredUiZoom(): UiZoomPercent {
  try {
    const raw = Number(localStorage.getItem(ZOOM_STORAGE_KEY));
    if (UI_ZOOM_STEPS.includes(raw as UiZoomPercent)) {
      return raw as UiZoomPercent;
    }
  } catch {
    // ignore
  }
  // Default 110% (Chữ Siêu To)
  return 110;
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
    // ignore
  }
}

export function applyUiStyle(style: UiStyle): void {
  document.documentElement.setAttribute('data-style', style);
  try {
    localStorage.setItem(STYLE_STORAGE_KEY, style);
  } catch {
    // ignore
  }
}

export function applyBrandColor(brand: BrandColor): void {
  document.documentElement.setAttribute('data-brand', brand);
  syncMetaThemeColor(getStoredTheme(), brand);
  try {
    localStorage.setItem(BRAND_STORAGE_KEY, brand);
  } catch {
    // ignore
  }
}

export function applyUiZoom(zoomPercent: UiZoomPercent): void {
  const factor = (zoomPercent / 100).toFixed(2);
  document.documentElement.setAttribute('data-zoom', String(zoomPercent));
  document.documentElement.style.setProperty('--zoom-factor', factor);
  try {
    localStorage.setItem(ZOOM_STORAGE_KEY, String(zoomPercent));
  } catch {
    // ignore
  }
}

export function initTheme(): {
  theme: ThemeMode;
  uiStyle: UiStyle;
  brand: BrandColor;
  uiZoom: UiZoomPercent;
} {
  const theme = getStoredTheme();
  const uiStyle = getStoredUiStyle();
  const brand = getStoredBrandColor();
  const uiZoom = getStoredUiZoom();
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-style', uiStyle);
  document.documentElement.setAttribute('data-brand', brand);
  document.documentElement.setAttribute('data-zoom', String(uiZoom));
  document.documentElement.style.setProperty('--zoom-factor', (uiZoom / 100).toFixed(2));
  syncMetaThemeColor(theme, brand);
  return { theme, uiStyle, brand, uiZoom };
}
