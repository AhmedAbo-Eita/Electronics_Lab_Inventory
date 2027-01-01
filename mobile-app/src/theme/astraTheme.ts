import { Easing, Platform } from 'react-native';

export const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export interface AstraPalette {
  mode: 'dark' | 'light';
  bgSurface: string;
  bgContainerLow: string;
  bgContainer: string;
  bgSolidSurface: string;
  bgContainerHigh: string;
  bgContainerHighest: string;
  modalSurface: string;
  modalSubsurface: string;
  inputBg: string;
  tableHeaderBg: string;
  navTrackBg: string;
  pillIndicatorBorder: string;
  borderSubtle: string;
  borderMedium: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryHover: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  accentBlue: string;
  accentPurple: string;
  okBg: string;
  okText: string;
  okBorder: string;
  okSolid: string;
  warnBg: string;
  warnText: string;
  warnBorder: string;
  errBg: string;
  errText: string;
  errBorder: string;
  errSolid: string;
  tealBg: string;
  tealText: string;
  tealBorder: string;
  tealSolid: string;
  tableRowAlt: string;
  tableRowHover: string;
  tableRowSelected: string;
  starWhite: string;
  starBlue: string;
  starAmber: string;
}

export const ASTRA_DARK: AstraPalette = {
  mode: 'dark',
  bgSurface: '#000000',
  bgContainerLow: '#0F0F12',
  bgContainer: 'rgba(15, 15, 18, 0.90)',
  bgSolidSurface: '#121214',
  bgContainerHigh: 'rgba(255, 255, 255, 0.07)',
  bgContainerHighest: 'rgba(255, 255, 255, 0.14)',
  modalSurface: '#141416',
  modalSubsurface: '#0D0D0F',
  inputBg: 'rgba(255, 255, 255, 0.045)',
  tableHeaderBg: '#0E0E11',
  navTrackBg: 'rgba(12, 12, 14, 0.88)',
  pillIndicatorBorder: 'rgba(255, 255, 255, 0.14)',
  borderSubtle: 'rgba(255, 255, 255, 0.12)',
  borderMedium: 'rgba(255, 255, 255, 0.20)',
  borderStrong: 'rgba(255, 255, 255, 0.44)',
  textPrimary: '#FFFFFF',
  textSecondary: '#999999',
  textMuted: '#6E6E73',
  primary: '#FFFFFF',
  primaryHover: '#E5E5E5',
  onPrimary: '#000000',
  primaryContainer: 'rgba(255, 255, 255, 0.13)',
  onPrimaryContainer: '#FFFFFF',
  accentBlue: '#539AF8',
  accentPurple: '#A67DF2',
  okBg: 'rgba(83, 181, 89, 0.14)',
  okText: '#83D197',
  okBorder: 'rgba(83, 181, 89, 0.34)',
  okSolid: '#53B559',
  warnBg: 'rgba(246, 197, 67, 0.14)',
  warnText: '#F6C543',
  warnBorder: 'rgba(246, 197, 67, 0.34)',
  errBg: 'rgba(248, 113, 113, 0.14)',
  errText: '#F87171',
  errBorder: 'rgba(248, 113, 113, 0.34)',
  errSolid: '#EF4444',
  tealBg: 'rgba(83, 154, 248, 0.14)',
  tealText: '#A4CDFB',
  tealBorder: 'rgba(83, 154, 248, 0.34)',
  tealSolid: '#539AF8',
  tableRowAlt: 'rgba(255, 255, 255, 0.018)',
  tableRowHover: 'rgba(255, 255, 255, 0.045)',
  tableRowSelected: 'rgba(255, 255, 255, 0.08)',
  starWhite: 'rgba(255, 255, 255, 0.85)',
  starBlue: 'rgba(164, 205, 251, 0.88)',
  starAmber: 'rgba(246, 197, 67, 0.85)',
};

export const ASTRA_LIGHT: AstraPalette = {
  mode: 'light',
  bgSurface: '#F7F7F5',
  bgContainerLow: '#EFEFED',
  bgContainer: 'rgba(255, 255, 255, 0.92)',
  bgSolidSurface: '#FFFFFF',
  bgContainerHigh: 'rgba(0, 0, 0, 0.045)',
  bgContainerHighest: 'rgba(0, 0, 0, 0.09)',
  modalSurface: '#FFFFFF',
  modalSubsurface: '#F5F5F3',
  inputBg: 'rgba(255, 255, 255, 0.85)',
  tableHeaderBg: '#F3F3F1',
  navTrackBg: 'rgba(0, 0, 0, 0.05)',
  pillIndicatorBorder: 'rgba(0, 0, 0, 0.08)',
  borderSubtle: 'rgba(0, 0, 0, 0.09)',
  borderMedium: 'rgba(0, 0, 0, 0.15)',
  borderStrong: 'rgba(0, 0, 0, 0.36)',
  textPrimary: '#0D0D0D',
  textSecondary: '#5D5D5D',
  textMuted: '#8E8E93',
  primary: '#0D0D0D',
  primaryHover: '#262626',
  onPrimary: '#FFFFFF',
  primaryContainer: '#FFFFFF',
  onPrimaryContainer: '#0D0D0D',
  accentBlue: '#2C67C5',
  accentPurple: '#7849D1',
  okBg: 'rgba(44, 103, 50, 0.10)',
  okText: '#2C6732',
  okBorder: 'rgba(44, 103, 50, 0.24)',
  okSolid: '#2C6732',
  warnBg: 'rgba(184, 128, 43, 0.11)',
  warnText: '#95611F',
  warnBorder: 'rgba(184, 128, 43, 0.26)',
  errBg: 'rgba(197, 34, 31, 0.09)',
  errText: '#B91C1C',
  errBorder: 'rgba(197, 34, 31, 0.24)',
  errSolid: '#DC2626',
  tealBg: 'rgba(44, 103, 197, 0.10)',
  tealText: '#1F4E94',
  tealBorder: 'rgba(44, 103, 197, 0.25)',
  tealSolid: '#2C67C5',
  tableRowAlt: 'rgba(0, 0, 0, 0.015)',
  tableRowHover: 'rgba(0, 0, 0, 0.035)',
  tableRowSelected: 'rgba(0, 0, 0, 0.06)',
  starWhite: 'rgba(13, 13, 13, 0.16)',
  starBlue: 'rgba(44, 103, 197, 0.24)',
  starAmber: 'rgba(184, 128, 43, 0.22)',
};

export const ASTRA_MOTION = {
  easeAstra: Easing.bezier(0.17, 0.17, 0.3, 1),
  easeAstraFade: Easing.bezier(0.23, 1, 0.32, 1),
  easeAstraPop: Easing.bezier(0.2, 0, 0.13, 1.5),
  springConfig: {
    damping: 20,
    stiffness: 240,
    mass: 0.85,
  },
};

export const COMPONENT_TYPES = [
  'IC',
  'MOSFET',
  'Transistor',
  'Connector',
  'Resistor',
  'Capacitor',
  'Inductor',
  'Diode',
  'Other',
];

export const SUPPLIER_OPTIONS = ['', 'DigiKey', 'Mouser', 'LCSC'];

export const FOOTPRINT_SUGGESTIONS = [
  '0402',
  '0603',
  '0805',
  '1206',
  'SOT-23',
  'SOT-223',
  'SOT-89',
  'SOD-123',
  'SMA',
  'SMB',
  'SOP-8',
  'SOP-16',
  'TSSOP-8',
  'LQFP-48',
  'QFN-32',
  'SMD-38',
  'TO-220',
  'TH-2P',
];
