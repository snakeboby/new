import { useState } from 'react'
import { useApp } from '../store/AppContext'
import { createHousehold, fetchHousehold, joinAsGuest, joinByCode, sendMagicLink } from '../lib/api'
import { isSupabaseConfigured } from '../lib/supabase'
import { useToast } from '../components/Toast'
import { Field } from '../components/ui'
import { Icon } from '../components/Icon'
import { nowIso } from '../lib/utils'
import type { Household } from '../types'

type Step = 'auth' | 'household'
type Mode = 'create' | 'join' | 'guest'

/** ?join=CODE — обычное приглашение, ?guest=CODE — гостевой доступ на 24 часа */
function readInvite(): { mode: Mode; code: string } {
  const p = new URLSearchParams(window.location.search)
  const guest = p.get('guest')
  if (guest) return { mode: 'guest', code: guest.toUpperCase().slice(0, 6) }
  const join = p.get('join')
  if (join) return { mode: 'join', code: join.toUpperCase().slice(0, 6) }
  return { mode: 'create', code: '' }
}

export function Onboarding() {
  const { userId, signIn, setHousehold, refresh } = useApp()
  const toast = useToast()
  const invite = readInvite()
  const [step, setStep] = useState<Step>(userId ? 'household' : 'auth')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>(invite.mode)
  const [householdName, setHouseholdName] = useState('Наш дом')
  const [displayName, setDisplayName] = useState('')
  const [code, setCode] = useState(invite.code)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  const continueLocal = () =>
    run(async () => {
      const local: Household = {
        id: 'local-only',
        name: 'Локальный режим',
        invite_code: '—',
        created_by: 'local',
        created_at: nowIso(),
      }
      await setHousehold(local)
      toast({ message: 'Работаем без синхронизации. Данные хранятся только на этом устройстве' })
    })

  return (
    <div className="app">
      <main className="app-main" style={{ paddingTop: 28, maxWidth: 480, margin: '0 auto', width: '100%' }}>
        <div style={{ textAlign: 'center', marginBottom: 22 }}>
          <div className="icon-circle" style={{ margin: '0 auto', width: 64, height: 64, borderRadius: 20 }}>
            <Icon name="home" size={32} />
          </div>
          <h1 style={{ fontSize: '1.5rem', marginTop: 10 }}>Astra Home</h1>
          <p className="muted small" style={{ marginTop: 6 }}>
            Домашний помощник для всей семьи: покупки, задачи, календарь, заметки, запасы и домашняя
            сеть — с офлайн-режимом
          </p>
        </div>

        {!isSupabaseConfigured && (
          <div className="banner" style={{ marginBottom: 14 }}>
            <b>Supabase не настроен.</b>
            <div className="small" style={{ marginTop: 6 }}>
              Создайте бесплатный проект на supabase.com, скопируйте <span className="mono">VITE_SUPABASE_URL</span> и{' '}
              <span className="mono">VITE_SUPABASE_ANON_KEY</span> в файл <span className="mono">.env</span> (см. README),
              затем пересоберите приложение. Можно продолжить и без синхронизации — данные останутся на устройстве.
            </div>
            <button className="btn btn-sm btn-block" style={{ marginTop: 10 }} onClick={continueLocal} disabled={busy}>
              Продолжить без синхронизации
            </button>
          </div>
        )}

        {step === 'auth' && isSupabaseConfigured && (
          <div className="card">
            <h2 style={{ fontSize: '1.0625rem' }}>Вход</h2>
            <p className="muted small">
              Анонимный вход не требует почты и подходит для быстрой работы. Magic link пришлёт письмо со ссылкой.
            </p>
            <button
              className="btn btn-primary btn-block"
              style={{ marginTop: 8 }}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await signIn()
                  setStep('household')
                })
              }
            >
              Войти анонимно
            </button>
            <hr className="hr" />
            <Field label="Или по email (magic link)">
              <input
                className="input"
                type="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <button
              className="btn btn-block"
              disabled={busy || !email.includes('@')}
              onClick={() =>
                run(async () => {
                  const res = await sendMagicLink(email)
                  if (res.ok) setInfo('Ссылка для входа отправлена на почту. Откройте её на этом устройстве.')
                  else setInfo(res.error ?? 'Ошибка отправки')
                })
              }
            >
              Отправить ссылку
            </button>
            {info && <div className="banner" style={{ marginTop: 12 }}>{info}</div>}
          </div>
        )}

        {step === 'household' && (
          <div className="card">
            {!userId && isSupabaseConfigured ? (
              <button className="btn btn-primary btn-block" onClick={() => setStep('auth')}>
                Назад ко входу
              </button>
            ) : (
              <>
                <div className="tabs">
                  <button
                    className={`chip ${mode === 'create' ? 'active' : ''}`}
                    onClick={() => setMode('create')}
                  >
                    Создать семью
                  </button>
                  <button className={`chip ${mode === 'join' ? 'active' : ''}`} onClick={() => setMode('join')}>
                    Присоединиться
                  </button>
                  <button className={`chip ${mode === 'guest' ? 'active' : ''}`} onClick={() => setMode('guest')}>
                    Я гость
                  </button>
                </div>

                {mode === 'guest' && (
                  <div className="banner" style={{ marginBottom: 12 }}>
                    Гостевой доступ действует 24 часа: можно смотреть списки и задачи и отмечать
                    выполненные, но нельзя удалять чужое и управлять семьёй.
                  </div>
                )}

                <Field label="Ваше имя (видно другим участникам)">
                  <input
                    className="input"
                    value={displayName}
                    placeholder="Например: Анна"
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </Field>

                {mode === 'create' ? (
                  <Field label="Название семьи">
                    <input
                      className="input"
                      value={householdName}
                      onChange={(e) => setHouseholdName(e.target.value)}
                    />
                  </Field>
                ) : (
                  <Field label={mode === 'guest' ? 'Гостевой код (6 символов)' : 'Код семьи (6 символов)'}>
                    <input
                      className="input mono"
                      style={{ textTransform: 'uppercase', letterSpacing: 4 }}
                      value={code}
                      maxLength={6}
                      placeholder="ABC123"
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                    />
                  </Field>
                )}

                <button
                  className="btn btn-primary btn-block"
                  disabled={busy || !displayName.trim() || (mode !== 'create' && code.trim().length < 6)}
                  onClick={() =>
                    run(async () => {
                      if (mode === 'create') {
                        const hh = await createHousehold(householdName, displayName)
                        if (hh) await setHousehold(hh)
                        toast({ message: 'Семья создана. Код для участников — на экране «Семья»', kind: 'success' })
                      } else {
                        const hhId =
                          mode === 'guest'
                            ? await joinAsGuest(code, displayName)
                            : await joinByCode(code, displayName)
                        if (!hhId) throw new Error('Не удалось присоединиться')
                        await refresh()
                        const hh = await fetchHousehold(hhId)
                        if (hh) await setHousehold(hh)
                        toast({
                          message: mode === 'guest' ? 'Вы вошли как гость на 24 часа' : 'Вы присоединились к семье',
                          kind: 'success',
                        })
                      }
                    })
                  }
                >
                  {mode === 'create' ? 'Создать семью' : mode === 'guest' ? 'Войти как гость' : 'Присоединиться'}
                </button>
              </>
            )}
          </div>
        )}

        <p className="muted tiny" style={{ textAlign: 'center', marginTop: 18 }}>
          Данные хранятся в вашем Supabase-проекте и локально в браузере. Третьим лицам не передаются.
        </p>
      </main>
    </div>
  )
}