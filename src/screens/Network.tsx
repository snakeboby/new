import { useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Empty, Field, Segmented, Sheet } from '../components/ui'
import { useToast } from '../components/Toast'
import { Icon, deviceIcon } from '../components/Icon'
import {
  createDevice,
  deleteCheck,
  deleteDevice,
  setDeviceStatus,
  updateDevice,
} from '../store/actions'
import { DEVICE_STATUS_LABELS, DEVICE_TYPES } from '../lib/constants'
import { fmtDateTime, fmtRelative } from '../lib/utils'
import { isStale, staleLabel } from '../lib/reminders'
import { pingDevice, pingEnabled } from '../lib/ping'
import type { DeviceType, NetworkCheck, NetworkDevice } from '../types'

type Filter = 'all' | 'online' | 'offline' | 'stale'

export function Network() {
  const { data, ctx, isRestricted } = useApp()
  const toast = useToast()
  const [filter, setFilter] = useState<Filter>('all')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<NetworkDevice | null>(null)
  const [checking, setChecking] = useState<NetworkDevice | null>(null)
  const [confirm, setConfirm] = useState<NetworkDevice | null>(null)
  const [journal, setJournal] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const devices = useMemo(
    () => [...data.network_devices].sort((a, b) => a.name.localeCompare(b.name)),
    [data.network_devices],
  )

  const visible = devices.filter((d) => {
    if (filter === 'online') return d.status === 'online'
    if (filter === 'offline') return d.status === 'offline'
    if (filter === 'stale') return isStale(d)
    return true
  })

  const checks = useMemo(
    () => [...data.network_checks].sort((a, b) => b.checked_at.localeCompare(a.checked_at)),
    [data.network_checks],
  )

  const speedTests = useMemo(
    () =>
      [...data.speed_tests]
        .sort((a, b) => b.measured_at.localeCompare(a.measured_at))
        .slice(0, 24),
    [data.speed_tests],
  )
  const lastSpeed = speedTests[0] ?? null

  const lastAutoScan = useMemo(
    () => checks.find((c) => c.note.startsWith('Автосканирование')) ?? null,
    [checks],
  )
  const autoScanFresh = Boolean(
    lastAutoScan && Date.now() - Date.parse(lastAutoScan.checked_at) < 10 * 60_000,
  )

  const staleCount = devices.filter(isStale).length

  const runPing = async (device: NetworkDevice) => {
    if (!ctx) return
    setBusyId(device.id)
    try {
      const result = await pingDevice(device.ip)
      if (!result) {
        toast({
          message: 'Ping из браузера невозможен. Отметьте статус вручную или запустите сканер сети дома',
          kind: 'error',
        })
        setChecking(device)
        return
      }
      await setDeviceStatus(device, result.ok, `Автопроверка (${result.message})`, ctx, result.latencyMs)
      toast({ message: `${device.name}: ${result.message}`, kind: result.ok ? 'success' : 'error' })
      setChecking(null)
    } finally {
      setBusyId(null)
    }
  }

  if (!ctx) return null

  const maxDl = Math.max(1, ...speedTests.map((s) => s.download_mbps))

  return (
    <div>
      {lastAutoScan ? (
        <div
          className="banner"
          style={
            autoScanFresh
              ? { borderColor: 'color-mix(in srgb, var(--ok) 45%, var(--border))', background: 'var(--ok-soft)' }
              : undefined
          }
        >
          <span className={`status-dot ${autoScanFresh ? 'online' : 'unknown'}`} style={{ marginRight: 8 }} />
          Автосканирование сети: <b>{fmtRelative(lastAutoScan.checked_at)}</b>
          {!autoScanFresh && ' — сканер сети не запущен на домашнем ПК'}
        </div>
      ) : (
        <div className="banner">
          <b>Автообнаружение устройств.</b> Браузер не может сам сканировать локальную сеть.
          Запустите сканер <span className="mono">agent/scan.mjs</span> на домашнем ПК (см. README) —
          он найдёт все устройства и будет обновлять статус «в сети / не в сети» каждую минуту. Пока
          сканер не запущен, статус можно отмечать вручную.
        </div>
      )}

      {staleCount > 0 && (
        <div className="banner" style={{ marginTop: 10 }}>
          {staleCount} устройств(а) давно не проверялись — отметьте их статус.
        </div>
      )}

      {/* Скорость интернета */}
      <div className="section-title">Скорость интернета</div>
      <div className="card">
        {lastSpeed ? (
          <>
            <div className="stat-grid">
              <div className="stat-card">
                <b>{lastSpeed.download_mbps.toFixed(1)}</b>
                <span>Мбит/с скачивание</span>
              </div>
              <div className="stat-card">
                <b>{lastSpeed.upload_mbps.toFixed(1)}</b>
                <span>Мбит/с отдача</span>
              </div>
            </div>
            <div className="row-between" style={{ marginTop: 10 }}>
              <span className="muted tiny">
                Замер {fmtDateTime(lastSpeed.measured_at)}
                {lastSpeed.ping_ms !== null ? ` · пинг ${lastSpeed.ping_ms} мс` : ''}
              </span>
              <span className="badge">сканер</span>
            </div>
            {speedTests.length > 1 && (
              <div className="speed-bars" title="Последние замеры скорости">
                {[...speedTests].reverse().map((s) => (
                  <div
                    key={s.id}
                    className="speed-bar"
                    style={{ height: `${Math.max(6, (s.download_mbps / maxDl) * 100)}%` }}
                    title={`${s.download_mbps} Мбит/с · ${fmtDateTime(s.measured_at)}`}
                  />
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            Замеров пока нет. Сканер <span className="mono">agent/scan.mjs</span> (с
            <span className="mono"> speedTestEnabled: true</span>) раз в час измеряет скорость через
            Cloudflare и записывает результат сюда.
          </p>
        )}
      </div>

      <div className="section-title">Устройства</div>
      <div className="row" style={{ marginBottom: 10 }}>
        <div className="grow">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Все' },
              { value: 'online', label: 'Онлайн' },
              { value: 'offline', label: 'Офлайн' },
              { value: 'stale', label: 'Забытые' },
            ]}
          />
        </div>
        <button className="btn btn-sm" onClick={() => setJournal(true)}>
          Журнал
        </button>
      </div>

      {visible.length === 0 ? (
        <Empty
          icon="wifi"
          title="Устройств нет"
          hint="Добавьте роутер, телевизор, камеры — и отмечайте, кто в сети"
        />
      ) : (
        visible.map((device) => (
          <div key={device.id} className={`item ${isStale(device) ? 'stale' : ''}`}>
            <span className="item-icon">
              <Icon name={deviceIcon(device.type)} size={19} />
            </span>
            <div className="grow" onClick={() => setEditing(device)} role="button">
              <div className="row" style={{ gap: 6 }}>
                <span className={`status-dot ${device.status}`} />
                <span className="item-title">{device.name}</span>
                {device.notify_arrival && (
                  <span className="badge" title="Сообщать в Telegram, когда устройство появляется дома">
                    <Icon name="home" size={11} />
                  </span>
                )}
              </div>
              <div className="muted tiny">
                {device.ip || 'без IP'} · {DEVICE_STATUS_LABELS[device.status]} · {staleLabel(device)}
              </div>
            </div>
            <button
              className="icon-btn"
              title="Отметить онлайн"
              aria-label={`Отметить ${device.name} онлайн`}
              disabled={busyId === device.id}
              onClick={() => void setDeviceStatus(device, true, 'Отмечено вручную', ctx)}
            >
              <Icon name="checkCircle" size={20} />
            </button>
            <button
              className="icon-btn"
              title="Отметить офлайн"
              aria-label={`Отметить ${device.name} офлайн`}
              disabled={busyId === device.id}
              onClick={() => void setDeviceStatus(device, false, 'Отмечено вручную', ctx)}
            >
              <Icon name="circle" size={20} />
            </button>
            <button
              className="icon-btn"
              title={pingEnabled ? 'Проверить сейчас' : 'Проверить / отметить'}
              aria-label={`Проверить ${device.name}`}
              disabled={busyId === device.id}
              onClick={() => void runPing(device)}
            >
              <Icon name="refresh" size={20} />
            </button>
          </div>
        ))
      )}

      <button className="fab" onClick={() => setAdding(true)} aria-label="Добавить устройство">
        <Icon name="plus" size={26} />
      </button>

      <Sheet open={adding} title="Новое устройство" onClose={() => setAdding(false)}>
        <DeviceForm onClose={() => setAdding(false)} />
      </Sheet>

      <Sheet open={Boolean(editing)} title="Устройство" onClose={() => setEditing(null)}>
        {editing && (
          <>
            <DeviceForm device={editing} onClose={() => setEditing(null)} />
            {!isRestricted && (
              <button
                className="btn btn-danger btn-block"
                style={{ marginTop: 12 }}
                onClick={() => {
                  setConfirm(editing)
                  setEditing(null)
                }}
              >
                Удалить устройство
              </button>
            )}
          </>
        )}
      </Sheet>

      <Sheet open={Boolean(checking)} title={`Проверка: ${checking?.name ?? ''}`} onClose={() => setChecking(null)}>
        {checking && (
          <>
            <p className="muted small">
              Автоматический ping недоступен из браузера. Проверьте устройство со своего телефона или
              компьютера и отметьте результат — запись попадёт в журнал проверок.
            </p>
            {checking.ip && (
              <p className="mono small">
                IP: {checking.ip}
                {checking.mac ? ` · MAC: ${checking.mac}` : ''}
              </p>
            )}
            <div className="grid-2">
              <button
                className="btn btn-primary"
                onClick={() => {
                  void setDeviceStatus(checking, true, 'Отмечено вручную', ctx)
                  setChecking(null)
                  toast({ message: 'Отмечено как онлайн', kind: 'success' })
                }}
              >
                Онлайн
              </button>
              <button
                className="btn btn-danger"
                onClick={() => {
                  void setDeviceStatus(checking, false, 'Отмечено вручную', ctx)
                  setChecking(null)
                  toast({ message: 'Отмечено как офлайн', kind: 'success' })
                }}
              >
                Офлайн
              </button>
            </div>
          </>
        )}
      </Sheet>

      <Sheet open={journal} title="Журнал проверок" onClose={() => setJournal(false)}>
        {checks.length === 0 ? (
          <Empty icon="list" title="Записей пока нет" />
        ) : (
          checks.slice(0, 60).map((c) => (
            <CheckRow key={c.id} check={c} devices={devices} />
          ))
        )}
      </Sheet>

      <Confirm
        open={Boolean(confirm)}
        title="Удалить устройство?"
        message={`«${confirm?.name ?? ''}» и его журнал проверок будут удалены у всех участников.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void deleteDevice(confirm, ctx)}
      />
    </div>
  )
}

function CheckRow({ check, devices }: { check: NetworkCheck; devices: NetworkDevice[] }) {
  const { ctx, isRestricted } = useApp()
  const device = devices.find((d) => d.id === check.device_id)
  if (!ctx) return null
  return (
    <div className="row-between" style={{ padding: '9px 0', borderBottom: '1px solid var(--border)' }}>
      <div className="grow">
        <div className="small bold">
          {device?.name ?? 'устройство удалено'}{' '}
          <span className={check.is_online ? 'badge ok' : 'badge danger'}>
            {check.is_online ? 'онлайн' : 'офлайн'}
          </span>
        </div>
        <div className="muted tiny">
          {fmtDateTime(check.checked_at)}
          {check.latency_ms !== null && ` · ${check.latency_ms} мс`}
          {check.note && ` · ${check.note}`}
        </div>
      </div>
      {!isRestricted && (
        <button className="icon-btn" aria-label="Удалить запись" onClick={() => void deleteCheck(check, ctx)}>
          <Icon name="trash" size={18} />
        </button>
      )}
    </div>
  )
}

function DeviceForm({ device, onClose }: { device?: NetworkDevice; onClose: () => void }) {
  const { ctx } = useApp()
  const [name, setName] = useState(device?.name ?? '')
  const [type, setType] = useState<DeviceType>(device?.type ?? 'router')
  const [ip, setIp] = useState(device?.ip ?? '')
  const [mac, setMac] = useState(device?.mac ?? '')
  const [location, setLocation] = useState(device?.location ?? '')
  const [notes, setNotes] = useState(device?.notes ?? '')
  const [status, setStatus] = useState(device?.status ?? 'unknown')
  const [notifyArrival, setNotifyArrival] = useState(Boolean(device?.notify_arrival))

  const save = async () => {
    if (!ctx || !name.trim()) return
    const payload = {
      name: name.trim(),
      type,
      ip: ip.trim(),
      mac: mac.trim(),
      location: location.trim(),
      notes,
      status,
      notify_arrival: notifyArrival,
      ...(status !== 'unknown' && device && !device.last_seen_at
        ? { last_seen_at: new Date().toISOString() }
        : {}),
    }
    if (device) await updateDevice(device, payload, ctx)
    else await createDevice(payload, ctx)
    onClose()
  }

  return (
    <>
      <Field label="Название">
        <input
          className="input"
          autoFocus
          value={name}
          placeholder="Например: Роутер в коридоре"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="grid-2">
        <Field label="Тип">
          <select className="select" value={type} onChange={(e) => setType(e.target.value as DeviceType)}>
            {DEVICE_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Где стоит">
          <input
            className="input"
            value={location}
            placeholder="Кухня, спальня…"
            onChange={(e) => setLocation(e.target.value)}
          />
        </Field>
      </div>
      <div className="grid-2">
        <Field label="IP-адрес">
          <input
            className="input mono"
            value={ip}
            inputMode="decimal"
            placeholder="192.168.1.1"
            onChange={(e) => setIp(e.target.value)}
          />
        </Field>
        <Field label="MAC-адрес">
          <input
            className="input mono"
            value={mac}
            placeholder="AA:BB:CC:DD:EE:FF"
            onChange={(e) => setMac(e.target.value)}
          />
        </Field>
      </div>
      {device && (
        <Field label="Статус">
          <select
            className="select"
            value={status}
            onChange={(e) => setStatus(e.target.value as NetworkDevice['status'])}
          >
            <option value="unknown">Неизвестно</option>
            <option value="online">Онлайн</option>
            <option value="offline">Офлайн</option>
          </select>
        </Field>
      )}
      <label className="row" style={{ marginBottom: 12, cursor: 'pointer', alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={notifyArrival}
          style={{ width: 20, height: 20, marginTop: 2 }}
          onChange={(e) => setNotifyArrival(e.target.checked)}
        />
        <span className="small">
          <b>«Пришёл домой»</b>
          <span className="muted" style={{ display: 'block' }}>
            Когда это устройство (телефон) снова появится в домашнем Wi-Fi, Telegram-бот пришлёт
            сводку: задачи на сегодня, просрочки и что купить. Нужны MAC-адрес и запущенный сканер.
          </span>
        </span>
      </label>
      <Field label="Заметки">
        <textarea
          className="textarea"
          value={notes}
          placeholder="Порт 4, кабель синий, пароль от админки в заметках"
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      <button className="btn btn-primary btn-block" disabled={!name.trim()} onClick={() => void save()}>
        {device ? 'Сохранить' : 'Добавить устройство'}
      </button>
      {device?.last_seen_at && (
        <p className="muted tiny" style={{ marginTop: 10 }}>
          Последний раз в сети: {fmtRelative(device.last_seen_at)}
        </p>
      )}
    </>
  )
}