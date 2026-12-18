/**
 * Тактильная отдача (Vibration API). Работает на Android и в большинстве
 * мобильных браузеров; на iOS Safari Vibration API нет — вызовы просто игнорируются.
 * Отключается в настройках (localStorage).
 */

export type HapticKind = 'light' | 'medium' | 'success' | 'warning' | 'error' | 'selection'

const STORAGE_KEY = 'hh.haptics'

const PATTERNS: Record<HapticKind, number | number[]> = {
  selection: 6,
  light: 10,
  medium: 18,
  success: [12, 40, 18],
  warning: [20, 60, 20],
  error: [40, 40, 40],
}

export function hapticsEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setHapticsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off')
  } catch {
    /* приватный режим — не критично */
  }
}

export function haptic(kind: HapticKind = 'light'): void {
  if (!hapticsEnabled()) return
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  try {
    navigator.vibrate(PATTERNS[kind])
  } catch {
    /* не поддерживается */
  }
}
