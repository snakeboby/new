import { supabase } from './supabase'
import { inviteCode, nowIso, uid } from './utils'
import type { Household, Member } from '../types'

export type AuthMode = 'anonymous' | 'magic-link'

export interface AuthResult {
  ok: boolean
  error?: string
}

export async function currentUserId(): Promise<string | null> {
  if (!supabase) return null
  const { data } = await supabase.auth.getUser()
  return data.user?.id ?? null
}

/** Анонимный вход: Supabase должен разрешить "Anonymous Sign-Ins" в настройках Auth */
export async function signInAnonymously(): Promise<AuthResult> {
  if (!supabase) return { ok: false, error: 'Supabase не настроен' }
  const { error } = await supabase.auth.signInAnonymously()
  if (error) return { ok: false, error: translateAuthError(error.message) }
  return { ok: true }
}

/** Magic link на email. В Supabase отправка писем на free tier бесплатна. */
export async function sendMagicLink(email: string): Promise<AuthResult> {
  if (!supabase) return { ok: false, error: 'Supabase не настроен' }
  const redirectTo = `${window.location.origin}${window.location.pathname}`
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: redirectTo, shouldCreateUser: true },
  })
  if (error) return { ok: false, error: translateAuthError(error.message) }
  return { ok: true }
}

export async function signOut(): Promise<void> {
  if (!supabase) return
  await supabase.auth.signOut()
}

function translateAuthError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('anonymous') && (m.includes('disabled') || m.includes('not enabled')))
    return 'Анонимный вход выключен в Supabase: включите Auth → Providers → Anonymous Sign-Ins'
  if (m.includes('email')) return 'Ошибка email: проверьте адрес и настройки SMTP в Supabase'
  if (m.includes('rate')) return 'Слишком много попыток, подождите минуту'
  return message
}

/* ---------- household ---------- */

export async function createHousehold(name: string, displayName: string): Promise<Household | null> {
  if (!supabase) return null
  const userId = await currentUserId()
  if (!userId) throw new Error('Нет авторизации')

  const code = inviteCode()
  const id = uid()
  const now = nowIso()

  const { error } = await supabase.from('households').insert({
    id,
    name: name.trim(),
    invite_code: code,
    created_by: userId,
    created_at: now,
  })
  if (error) throw new Error(`Не удалось создать семью: ${error.message}`)

  const { error: mErr } = await supabase.from('members').insert({
    id: uid(),
    household_id: id,
    user_id: userId,
    display_name: displayName.trim() || 'Я',
    role: 'owner',
    created_at: now,
  })
  if (mErr) throw new Error(`Семья создана, но не удалось добавить вас в участники: ${mErr.message}`)

  return { id, name: name.trim(), invite_code: code, created_by: userId, created_at: now }
}

/** Присоединение по коду через RPC (см. schema.sql) — безопаснее при RLS */
export async function joinByCode(code: string, displayName: string): Promise<string | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('join_household_by_code', {
    p_code: code.trim().toUpperCase(),
    p_display_name: displayName.trim() || 'Я',
  })
  if (error) throw new Error(`Не удалось присоединиться: ${translateJoinError(error.message)}`)
  return (data as string | null) ?? null
}

function translateJoinError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('not found') || m.includes('no rows')) return 'Код не найден. Проверьте код семьи'
  if (m.includes('already')) return 'Вы уже участник этой семьи'
  return message
}

export async function fetchHousehold(householdId: string): Promise<Household | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('households').select('*').eq('id', householdId).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as Household | null) ?? null
}

export async function fetchMembers(householdId: string): Promise<Member[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('members')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return (data as Member[]) ?? []
}

export async function updateMemberName(memberId: string, displayName: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('members').update({ display_name: displayName }).eq('id', memberId)
  if (error) throw new Error(error.message)
}

/** Сменить роль участника (владелец может назначать «ребёнок»/«участник») */
export async function updateMemberRole(memberId: string, role: 'member' | 'child' | 'owner'): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('members').update({ role }).eq('id', memberId)
  if (error) throw new Error(error.message)
}

/** Присоединение по гостевому коду (доступ на 24 часа, ограниченные права) */
export async function joinAsGuest(code: string, displayName: string): Promise<string | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('join_as_guest', {
    p_code: code.trim().toUpperCase(),
    p_display_name: displayName.trim() || 'Гость',
  })
  if (error) {
    const m = error.message.toLowerCase()
    if (m.includes('not found') || m.includes('expired'))
      throw new Error('Гостевой код не найден или срок действия истёк')
    throw new Error(`Не удалось войти как гость: ${error.message}`)
  }
  return (data as string | null) ?? null
}

export async function leaveHousehold(householdId: string): Promise<void> {
  if (!supabase) return
  const userId = await currentUserId()
  if (!userId) return
  const { error } = await supabase.from('members').delete().eq('household_id', householdId).eq('user_id', userId)
  if (error) throw new Error(error.message)
}