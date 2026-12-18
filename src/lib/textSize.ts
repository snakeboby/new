/**
 * Размер текста (аналог Dynamic Type в iOS).
 * Приложение масштабирует все шрифты через rem, поэтому достаточно менять
 * font-size у <html>. Системный Dynamic Type в iOS Safari подхватывается
 * автоматически (см. @supports в styles.css), если пользователь не выбрал
 * размер вручную.
 */

export type TextSize = 'normal' | 'large' | 'xlarge'

const STORAGE_KEY = 'hh.textSize'

export const TEXT_SIZE_LABELS: Record<TextSize, string> = {
  normal: 'Обычный',
  large: 'Крупный',
  xlarge: 'Очень крупный',
}

export function loadTextSize(): TextSize {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'large' || v === 'xlarge' || v === 'normal') return v
  } catch {
    /* ignore */
  }
  return 'normal'
}

export function applyTextSize(size: TextSize): void {
  const root = document.documentElement
  // «Обычный» — не выставляем атрибут, чтобы работал системный Dynamic Type iOS
  if (size === 'normal') root.removeAttribute('data-text-size')
  else root.setAttribute('data-text-size', size)
}

export function saveTextSize(size: TextSize): void {
  try {
    localStorage.setItem(STORAGE_KEY, size)
  } catch {
    /* ignore */
  }
  applyTextSize(size)
}
