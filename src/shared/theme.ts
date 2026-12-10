import type { LightSkin, Theme } from './ipc/contracts'

export type ResolvedTheme = 'light' | 'dark'

export interface LightSkinOption {
  id: LightSkin
  name: string
  description: string
}

export const LIGHT_SKIN_OPTIONS: readonly LightSkinOption[] = [
  {
    id: 'prism',
    name: 'Prism',
    description: 'Porcelain canvas, cool light washes, pastel colour coding.',
  },
  {
    id: 'ember',
    name: 'Ember',
    description: 'Warm ivory, espresso ink, saturated editorial accents.',
  },
  {
    id: 'citrus',
    name: 'Citrus',
    description: 'Lemon canvas, lime actions, leaf-green rails.',
  },
  {
    id: 'velvet',
    name: 'Velvet',
    description: 'Paper canvas with bold, flat colour blocks.',
  },
]

/** Canvas colours are also used as the BrowserWindow boot background. */
export const LIGHT_SKIN_CANVAS: Record<LightSkin, string> = {
  prism: '#f6f7fc',
  ember: '#fbf5ec',
  citrus: '#fffdf4',
  velvet: '#f5f3ef',
}

export const DARK_CANVAS = '#070405'

export function resolveTheme(theme: Theme, prefersDark: boolean): ResolvedTheme {
  if (theme !== 'system') return theme
  return prefersDark ? 'dark' : 'light'
}

export function resolveLightSkin(skin: LightSkin | undefined): LightSkin {
  return skin ?? 'prism'
}

export function lightSkinLabel(skin: LightSkin): string {
  return LIGHT_SKIN_OPTIONS.find((option) => option.id === skin)?.name ?? 'Prism'
}

export function appearanceBackground(
  theme: Theme,
  skin: LightSkin | undefined,
  prefersDark: boolean,
): string {
  if (resolveTheme(theme, prefersDark) === 'dark') return DARK_CANVAS
  return LIGHT_SKIN_CANVAS[resolveLightSkin(skin)]
}
