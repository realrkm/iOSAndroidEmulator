import type { DevicePreset } from '@kmp-emu/shared';

export interface RedroidDisplayProfile {
  id: string;
  name: string;
  diagonal: string;
  diagonalInches: number;
  aspectRatio: number;
}

export const REDROID_DISPLAY_PROFILES: RedroidDisplayProfile[] = [
  { id: 'compact', name: 'Compact phone', diagonal: '5.4″', diagonalInches: 5.4, aspectRatio: 9 / 19.5 },
  { id: 'standard', name: 'Standard phone', diagonal: '6.1″', diagonalInches: 6.1, aspectRatio: 9 / 20 },
  { id: 'large', name: 'Large phone', diagonal: '6.7″', diagonalInches: 6.7, aspectRatio: 9 / 19.5 },
  { id: 'tablet', name: 'Tablet', diagonal: '10.1″', diagonalInches: 10.1, aspectRatio: 10 / 16 },
];

export const REDROID_RESOLUTION_PRESETS = [
  { id: 'low', name: 'Low', longEdge: 800 },
  { id: 'hd', name: 'HD', longEdge: 1600 },
  { id: 'fhd', name: 'Full HD', longEdge: 2400 },
  { id: 'qhd', name: 'QHD', longEdge: 3200 },
  { id: '4k', name: '4K', longEdge: 3840 },
  { id: '8k', name: '8K (7680 px long edge)', longEdge: 7680 },
] as const;

export function getRedroidProfileDimensions(profile: RedroidDisplayProfile, longEdge: number) {
  const width = Math.round((longEdge * profile.aspectRatio) / 2) * 2;
  const dpi = Math.round(Math.sqrt(width ** 2 + longEdge ** 2) / profile.diagonalInches);
  return { width, height: longEdge, dpi };
}

export function findRedroidDisplayPreset(width: number, height: number, dpi: number) {
  for (const profile of REDROID_DISPLAY_PROFILES) {
    for (const resolution of REDROID_RESOLUTION_PRESETS) {
      const dimensions = getRedroidProfileDimensions(profile, resolution.longEdge);
      if (dimensions.width === width && dimensions.height === height && dimensions.dpi === dpi) {
        return { profileId: profile.id, resolutionId: resolution.id };
      }
    }
  }
  return null;
}

export const ANDROID_PRESETS: DevicePreset[] = [
  {
    id: 'pixel-8',
    platform: 'android',
    name: 'Pixel 8',
    width: 412,
    height: 915,
    notch: 'punch-hole',
    cornerRadius: 36,
    safeAreaTop: 28,
    safeAreaBottom: 18,
  },
  {
    id: 'pixel-compact',
    platform: 'android',
    name: 'Compact Phone',
    width: 360,
    height: 800,
    notch: 'punch-hole',
    cornerRadius: 28,
    safeAreaTop: 24,
    safeAreaBottom: 16,
  },
  {
    id: 'pixel-tablet',
    platform: 'android',
    name: 'Android Tablet',
    width: 720,
    height: 1080,
    notch: 'none',
    cornerRadius: 22,
    safeAreaTop: 20,
    safeAreaBottom: 16,
  },
];

export const IOS_PRESETS: DevicePreset[] = [
  {
    id: 'iphone-16-pro',
    platform: 'ios',
    name: 'iPhone 16 Pro',
    width: 393,
    height: 852,
    notch: 'dynamic-island',
    cornerRadius: 44,
    safeAreaTop: 54,
    safeAreaBottom: 34,
  },
  {
    id: 'iphone-se',
    platform: 'ios',
    name: 'iPhone SE',
    width: 375,
    height: 667,
    notch: 'none',
    cornerRadius: 24,
    safeAreaTop: 20,
    safeAreaBottom: 0,
  },
  {
    id: 'ipad-air',
    platform: 'ios',
    name: 'iPad Air',
    width: 680,
    height: 980,
    notch: 'none',
    cornerRadius: 24,
    safeAreaTop: 24,
    safeAreaBottom: 20,
  },
];
