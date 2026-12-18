import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()

/** Конфиг Supabase задан через .env */
export const isSupabaseConfigured = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        // localStorage в Supabase JS хранит сессию; данные приложения — в IndexedDB
      },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null

/** Базовый URL опциональной Edge Function для ping (может быть пустым) */
export const pingFunctionUrl = (import.meta.env.VITE_PING_FUNCTION_URL as string | undefined)?.trim() || ''

export const pingEnabled = Boolean(pingFunctionUrl)