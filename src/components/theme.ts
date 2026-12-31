import type { Site } from '../config/schema'

function luminance(hex: string) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)!
    .map((s) => {
      const c = parseInt(s, 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function foreground(background: string, preferred: string) {
  const bg = luminance(background)
  const fg = luminance(preferred)
  if ((Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) >= 4.5) return preferred
  return bg > 0.17913 ? '#000000' : '#ffffff'
}

export function themeVars({ theme }: Site) {
  return {
    '--primary': theme.primary,
    '--on-primary': foreground(theme.primary, '#FFFFFF'),
    '--config-text': foreground(theme.surface, theme.text),
    '--config-page-text': foreground(theme.background, theme.text),
    '--config-bg': theme.background,
    '--config-surface': theme.surface,
    '--config-border': theme.border,
    '--radius': theme.radius + 'px',
    '--config-error': theme.error,
    '--config-success': theme.success
  }
}
