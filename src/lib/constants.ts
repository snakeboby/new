import type { DeviceType, Recurrence } from '../types'

export const SHOP_CATEGORIES = [
  'продукты',
  'овощи и фрукты',
  'мясо и рыба',
  'молочное',
  'напитки',
  'бытовая химия',
  'гигиена',
  'для дома',
  'другое',
] as const

export const DEVICE_TYPES: Array<{ value: DeviceType; label: string }> = [
  { value: 'router', label: 'Роутер' },
  { value: 'tv', label: 'Телевизор' },
  { value: 'laptop', label: 'Ноутбук / ПК' },
  { value: 'camera', label: 'Камера' },
  { value: 'phone', label: 'Телефон / планшет' },
  { value: 'console', label: 'Приставка' },
  { value: 'other', label: 'Другое' },
]

export const RECURRENCE_LABELS: Record<Recurrence, string> = {
  none: 'Один раз',
  daily: 'Ежедневно',
  weekly: 'Еженедельно',
  monthly: 'Ежемесячно',
}

export const DEVICE_STATUS_LABELS: Record<string, string> = {
  online: 'Онлайн',
  offline: 'Офлайн',
  unknown: 'Неизвестно',
}