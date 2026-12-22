import { describe, expect, it } from 'vitest'
import {
  DARK_CANVAS,
  LIGHT_SKIN_CANVAS,
  LIGHT_SKIN_OPTIONS,
  appearanceBackground,
  lightSkinLabel,
  resolveLightSkin,
  resolveTheme,
} from '@shared/theme'

describe('theme resolution', () => {
  it('resolves explicit themes directly', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
  })

  it('follows the operating system for the system theme', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })

  it('defaults unknown light skins to Prism', () => {
    expect(resolveLightSkin(undefined)).toBe('prism')
    expect(resolveLightSkin('ember')).toBe('ember')
  })

  it('uses the skin canvas for light mode and the dark canvas otherwise', () => {
    expect(appearanceBackground('light', 'ember', false)).toBe(LIGHT_SKIN_CANVAS.ember)
    expect(appearanceBackground('light', 'velvet', true)).toBe(LIGHT_SKIN_CANVAS.velvet)
    expect(appearanceBackground('dark', 'ember', false)).toBe(DARK_CANVAS)
    expect(appearanceBackground('system', 'citrus', true)).toBe(DARK_CANVAS)
  })

  it('exposes one labelled option per light skin', () => {
    expect(LIGHT_SKIN_OPTIONS.map((option) => option.id)).toEqual([
      'prism',
      'ember',
      'citrus',
      'velvet',
    ])
    expect(lightSkinLabel('velvet')).toBe('Velvet')
  })
})
