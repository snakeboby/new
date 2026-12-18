import { useEffect, useRef, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Field, Segmented, Sheet } from '../components/ui'
import { useToast } from '../components/Toast'
import { Icon } from '../components/Icon'
import { QrImage } from '../components/QrImage'
import { haptic, hapticsEnabled, setHapticsEnabled } from '../lib/haptics'
import { loadTextSize, saveTextSize, TEXT_SIZE_LABELS, type TextSize } from '../lib/textSize'
import * as db from '../db/indexeddb'
import { downloadBackup, importBackup } from '../lib/backup'
import { permission, requestPermission } from '../lib/notifications'
import { canInstall, isStandalone, promptInstall } from '../lib/pwa'
import { isSupabaseConfigured, pingEnabled } from '../lib/supabase'
import { syncEngine } from '../sync/engine'
import { startReminders } from '../lib/reminders'
import {
  loadWeatherPlace,
  saveWeatherPlace,
  searchPlaces,
  type WeatherPlace,
} from '../lib/weather'

export function Settings() {
  const { theme, setTheme, sync, signOutUser, setHousehold, refresh, household } = useApp()
  const toast = useToast()
  const [notifOn, setNotifOn] = useState(false)
  const [reminderHours, setReminderHours] = useState(0)
  const [installable, setInstallable] = useState(canInstall())
  const [confirmWipe, setConfirmWipe] = useState(false)
  const [textSize, setTextSize] = useState<TextSize>(loadTextSize)
  const [hapticsOn, setHapticsOn] = useState(hapticsEnabled)
  const fileRef = useRef<HTMLInputElement>(null)

  // Погода: город
  const [place, setPlace] = useState<WeatherPlace | null>(null)
  const [placeQuery, setPlaceQuery] = useState('')
  const [placeResults, setPlaceResults] = useState<WeatherPlace[]>([])
  const [placeSearching, setPlaceSearching] = useState(false)

  // Гостевой Wi-Fi
  const [wifiOpen, setWifiOpen] = useState(false)
  const [wifiSsid, setWifiSsid] = useState('')
  const [wifiPass, setWifiPass] = useState('')
  const [wifiSecurity, setWifiSecurity] = useState<'WPA' | 'nopass'>('WPA')
  const [wifiQr, setWifiQr] = useState(false)

  useEffect(() => {
    void (async () => {
      setNotifOn(await db.metaGet<boolean>('notificationsEnabled', false))
      setReminderHours(await db.metaGet<number>('networkReminderHours', 0))
      setPlace(await loadWeatherPlace())
      const wifi = await db.metaGet<{ ssid: string; pass: string; security: 'WPA' | 'nopass' } | null>(
        'guestWifi',
        null,
      )
      if (wifi) {
        setWifiSsid(wifi.ssid)
        setWifiPass(wifi.pass)
        setWifiSecurity(wifi.security)
      }
    })()
    const onInstallable = () => setInstallable(true)
    window.addEventListener('pwa-installable', onInstallable)
    return () => window.removeEventListener('pwa-installable', onInstallable)
  }, [])

  const enableNotifications = async (value: boolean) => {
    if (value) {
      const perm = await requestPermission()
      if (perm !== 'granted') {
        toast({
          message:
            perm === 'unsupported'
              ? 'Браузер не поддерживает уведомления'
              : 'Разрешение на уведомления не выдано',
          kind: 'error',
        })
        return
      }
    }
    await db.metaSet('notificationsEnabled', value)
    setNotifOn(value)
    startReminders()
    toast({ message: value ? 'Уведомления включены' : 'Уведомления выключены', kind: 'success' })
  }

  const setReminder = async (hours: number) => {
    await db.metaSet('networkReminderHours', hours)
    setReminderHours(hours)
  }

  const onImportFile = async (file: File) => {
    if (!household) return
    try {
      const text = await file.text()
      const report = await importBackup(text, household.id, async (table, id, row, hhId) => {
        await syncEngine.enqueue(table, id, 'upsert', row, hhId)
      })
      await refresh()
      toast({
        message: report.imported
          ? `Импортировано записей: ${report.imported}`
          : 'Новых записей не найдено (возможно, всё уже есть)',
        kind: report.imported ? 'success' : 'info',
      })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Не удалось прочитать файл', kind: 'error' })
    }
  }

  const doPlaceSearch = async () => {
    setPlaceSearching(true)
    try {
      const res = await searchPlaces(placeQuery)
      setPlaceResults(res)
      if (!res.length) toast({ message: 'Город не найден', kind: 'info' })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Ошибка поиска', kind: 'error' })
    } finally {
      setPlaceSearching(false)
    }
  }

  const saveWifi = async () => {
    await db.metaSet('guestWifi', { ssid: wifiSsid.trim(), pass: wifiPass, security: wifiSecurity })
    setWifiOpen(false)
    setWifiQr(true)
    toast({ message: 'Гостевой Wi-Fi сохранён', kind: 'success' })
  }

  const wifiQrText = `WIFI:T:${wifiSecurity};S:${wifiSsid.replace(/([\\;,":])/g, '\\$1')};P:${wifiPass.replace(/([\\;,":])/g, '\\$1')};;`

  return (
    <div>
      <div className="section-title" style={{ marginTop: 4 }}>
        Внешний вид
      </div>
      <div className="card">
        <div className="field">
          <label>Тема</label>
          <select className="select" value={theme} onChange={(e) => void setTheme(e.target.value as typeof theme)}>
            <option value="system">Как в системе</option>
            <option value="light">Светлая</option>
            <option value="dark">Тёмная</option>
          </select>
        </div>
        <div className="field">
          <label>Размер текста</label>
          <Segmented
            value={textSize}
            onChange={(v) => {
              saveTextSize(v)
              setTextSize(v)
            }}
            options={[
              { value: 'normal', label: TEXT_SIZE_LABELS.normal },
              { value: 'large', label: TEXT_SIZE_LABELS.large },
              { value: 'xlarge', label: TEXT_SIZE_LABELS.xlarge },
            ]}
          />
          <div className="muted tiny" style={{ marginTop: 6 }}>
            «Обычный» следует системному размеру шрифта на iPhone (Dynamic Type). Крупный и очень
            крупный увеличивают все надписи в приложении.
          </div>
        </div>
        <label className="row-between" style={{ cursor: 'pointer' }}>
          <span className="grow">
            <div>Тактильная отдача</div>
            <div className="muted tiny">Короткая вибрация при отметках и свайпах (Android)</div>
          </span>
          <input
            type="checkbox"
            checked={hapticsOn}
            style={{ width: 22, height: 22 }}
            onChange={(e) => {
              setHapticsEnabled(e.target.checked)
              setHapticsOn(e.target.checked)
              if (e.target.checked) haptic('success')
            }}
          />
        </label>
      </div>

      <div className="section-title">Погода</div>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Город для прогноза в календаре и на экране «Сегодня». Данные — открытый сервис open-meteo,
          без регистрации.
        </p>
        {place ? (
          <div className="row-between">
            <span className="row" style={{ gap: 8 }}>
              <Icon name="mapPin" size={18} />
              <span className="bold">{place.name}</span>
            </span>
            <button
              className="btn btn-sm"
              onClick={() => {
                void saveWeatherPlace(null)
                setPlace(null)
              }}
            >
              Убрать
            </button>
          </div>
        ) : (
          <div className="row" style={{ gap: 8 }}>
            <input
              className="input grow"
              placeholder="Например: Казань"
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void doPlaceSearch()
              }}
            />
            <button
              className="btn btn-sm"
              disabled={placeSearching || placeQuery.trim().length < 2}
              onClick={() => void doPlaceSearch()}
            >
              Найти
            </button>
          </div>
        )}
        {placeResults.length > 0 && !place && (
          <div style={{ marginTop: 10 }}>
            {placeResults.map((p) => (
              <button
                key={`${p.lat},${p.lon}`}
                className="search-result"
                onClick={() => {
                  void saveWeatherPlace(p)
                  setPlace(p)
                  setPlaceResults([])
                  setPlaceQuery('')
                  toast({ message: `Город выбран: ${p.name.split(',')[0]}`, kind: 'success' })
                }}
              >
                <Icon name="mapPin" size={18} className="muted" />
                <span className="grow small">{p.name}</span>
                <Icon name="chevronRight" size={16} className="muted" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="section-title">Гостевой Wi-Fi</div>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          QR-код для гостей: наведите камеру телефона — подключение к Wi-Fi без ввода пароля. Можно
          распечатать и повесить на холодильник.
        </p>
        <div className="grid-2">
          <button className="btn" onClick={() => setWifiOpen(true)}>
            <Icon name="wifi" size={18} />
            {wifiSsid ? 'Изменить' : 'Настроить'}
          </button>
          <button className="btn" disabled={!wifiSsid} onClick={() => setWifiQr(true)}>
            <Icon name="qr" size={18} />
            Показать QR
          </button>
        </div>
      </div>

      <div className="section-title">Уведомления</div>
      <div className="card stack">
        <label className="row-between">
          <span className="grow">
            <div>Локальные уведомления</div>
            <div className="muted tiny">Напоминания о задачах и проверке сети</div>
          </span>
          <input
            type="checkbox"
            checked={notifOn}
            style={{ width: 22, height: 22 }}
            onChange={(e) => void enableNotifications(e.target.checked)}
          />
        </label>
        <div className="tiny muted">Разрешение браузера: {permission()}</div>
        <div className="field">
          <label>Напоминание «проверить сеть»</label>
          <select
            className="select"
            value={String(reminderHours)}
            onChange={(e) => void setReminder(Number(e.target.value))}
          >
            <option value="0">Выключено</option>
            <option value="12">Каждые 12 часов</option>
            <option value="24">Каждые сутки</option>
            <option value="72">Каждые 3 суток</option>
            <option value="168">Каждую неделю</option>
          </select>
        </div>
      </div>

      <div className="section-title">Установка приложения</div>
      <div className="card">
        {isStandalone() ? (
          <div className="muted small">Приложение установлено и работает как отдельное.</div>
        ) : installable ? (
          <button
            className="btn btn-primary btn-block"
            onClick={() =>
              void promptInstall().then((r) => {
                if (r === 'accepted') toast({ message: 'Приложение установлено', kind: 'success' })
                else if (r === 'unavailable') toast({ message: 'Установка недоступна в этом браузере' })
              })
            }
          >
            Установить на устройство
          </button>
        ) : (
          <div className="muted small">
            В Chrome/Edge: меню ⋮ → «Установить приложение». На iPhone Safari: «Поделиться» → «На экран
            „Домой“».
          </div>
        )}
      </div>

      <div className="section-title">Резервная копия</div>
      <div className="card stack">
        <button className="btn btn-block" onClick={() => downloadBackup(household?.id ?? null)}>
          <Icon name="download" size={18} />
          Экспорт JSON
        </button>
        <button className="btn btn-block" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={18} />
          Импорт JSON
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void onImportFile(file)
            e.target.value = ''
          }}
        />
        <div className="muted tiny">
          Экспорт содержит все списки, задачи, заметки и устройства. Импорт добавляет только записи,
          которых ещё нет, и отправляет их в Supabase. Бот также присылает еженедельную копию в
          Telegram.
        </div>
      </div>

      <div className="section-title">Синхронизация</div>
      <div className="card stack">
        <div className="row-between">
          <span className="muted">Состояние</span>
          <span className="bold">{sync.status}</span>
        </div>
        <div className="row-between">
          <span className="muted">В очереди</span>
          <span>{sync.pending}</span>
        </div>
        <button className="btn btn-block" onClick={() => void syncEngine.flush()}>
          <Icon name="refresh" size={18} />
          Синхронизировать сейчас
        </button>
        <button className="btn btn-danger btn-block" onClick={() => setConfirmWipe(true)}>
          Очистить локальный кэш
        </button>
        {isSupabaseConfigured && (
          <button
            className="btn btn-block"
            onClick={() =>
              void (async () => {
                await setHousehold(null)
                await signOutUser()
              })()
            }
          >
            <Icon name="logout" size={18} />
            Выйти из аккаунта
          </button>
        )}
      </div>

      <div className="section-title">О приложении</div>
      <div className="card small muted">
        <div>Supabase: {isSupabaseConfigured ? 'подключён' : 'не настроен (локальный режим)'}</div>
        <div>Автопроверка устройств: {pingEnabled ? 'Edge Function настроена' : 'только вручную'}</div>
        <div style={{ marginTop: 8 }}>
          Все данные хранятся в вашем проекте Supabase и локально в браузере (IndexedDB). Третьим лицам
          ничего не передаётся.
        </div>
      </div>

      <Sheet open={wifiOpen} title="Гостевой Wi-Fi" onClose={() => setWifiOpen(false)}>
        <Field label="Название сети (SSID)">
          <input
            className="input"
            autoFocus
            value={wifiSsid}
            placeholder="Например: Home-Guest"
            onChange={(e) => setWifiSsid(e.target.value)}
          />
        </Field>
        <Field label="Пароль">
          <input
            className="input"
            value={wifiPass}
            placeholder="Пароль от Wi-Fi"
            onChange={(e) => setWifiPass(e.target.value)}
          />
        </Field>
        <Field label="Защита">
          <select
            className="select"
            value={wifiSecurity}
            onChange={(e) => setWifiSecurity(e.target.value as 'WPA' | 'nopass')}
          >
            <option value="WPA">WPA/WPA2/WPA3 (с паролем)</option>
            <option value="nopass">Открытая сеть (без пароля)</option>
          </select>
        </Field>
        <button className="btn btn-primary btn-block" disabled={!wifiSsid.trim()} onClick={() => void saveWifi()}>
          Сохранить и показать QR
        </button>
      </Sheet>

      <Sheet open={wifiQr} title="Гостевой Wi-Fi" onClose={() => setWifiQr(false)}>
        {wifiSsid ? (
          <>
            <div className="qr-box">
              <QrImage text={wifiQrText} />
            </div>
            <div className="row-between" style={{ marginTop: 12 }}>
              <span className="bold">{wifiSsid}</span>
              <span className="muted small">{wifiSecurity === 'nopass' ? 'без пароля' : wifiPass}</span>
            </div>
            <p className="muted tiny" style={{ marginTop: 6 }}>
              Наведите камеру iPhone или Android — телефон предложит подключиться к сети.
            </p>
          </>
        ) : (
          <p className="muted small">Сначала настройте название сети и пароль.</p>
        )}
      </Sheet>

      <Confirm
        open={confirmWipe}
        title="Очистить локальный кэш?"
        message="Данные на этом устройстве будут удалены. Изменения, ещё не отправленные в Supabase, будут потеряны."
        confirmLabel="Очистить"
        onCancel={() => setConfirmWipe(false)}
        onConfirm={() =>
          void (async () => {
            await syncEngine.clearLocalData()
            await refresh()
            toast({ message: 'Локальный кэш очищен', kind: 'success' })
          })()
        }
      />
    </div>
  )
}