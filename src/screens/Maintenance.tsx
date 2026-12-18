import { useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Empty, Field, Sheet } from '../components/ui'
import { useToast } from '../components/Toast'
import { Icon } from '../components/Icon'
import {
  createMaintenance,
  deleteMaintenance,
  markMaintenanceDone,
  updateMaintenance,
} from '../store/actions'
import type { MaintenanceItem } from '../types'

const SUGGESTIONS = [
  { title: 'Заменить фильтр воды', interval: 6 },
  { title: 'Почистить кондиционер', interval: 12 },
  { title: 'Проверить дымовые датчики', interval: 12 },
  { title: 'Промыть бойлер / стиральную машину', interval: 6 },
  { title: 'Проверить огнетушитель', interval: 12 },
  { title: 'Заменить батарейки в датчиках', interval: 12 },
  { title: 'Убрать на балконе', interval: 6 },
]

function nextDate(item: MaintenanceItem): Date | null {
  if (!item.last_done) return null
  const d = new Date(`${item.last_done.slice(0, 10)}T00:00:00`)
  d.setMonth(d.getMonth() + Math.max(1, item.interval_months || 1))
  return d
}

function daysUntil(d: Date | null, today: Date): number | null {
  if (!d) return null
  const a = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  return Math.round((d.getTime() - a) / 86_400_000)
}

export function Maintenance() {
  const { data, ctx, isRestricted } = useApp()
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<MaintenanceItem | null>(null)
  const [confirm, setConfirm] = useState<MaintenanceItem | null>(null)

  const today = useMemo(() => new Date(), [])

  const items = useMemo(() => {
    return [...data.maintenance].sort((a, b) => {
      const da = daysUntil(nextDate(a), today)
      const db = daysUntil(nextDate(b), today)
      if (da === null && db === null) return a.title.localeCompare(b.title)
      if (da === null) return 1
      if (db === null) return -1
      return da - db
    })
  }, [data.maintenance, today])

  if (!ctx) return null

  return (
    <div>
      <div className="banner" style={{ marginBottom: 12 }}>
        <Icon name="wrench" size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
        Когда что делали и когда повторить: фильтры, кондиционер, датчики, котёл, авто.
      </div>

      {items.length === 0 ? (
        <Empty
          icon="wrench"
          title="Журнал обслуживания пуст"
          hint="Добавьте то, что нужно делать регулярно — приложение посчитает следующий срок"
        />
      ) : (
        items.map((item) => {
          const next = nextDate(item)
          const d = daysUntil(next, today)
          const overdue = d !== null && d < 0
          const soon = d !== null && d >= 0 && d <= 14
          return (
            <div key={item.id} className={`item ${overdue ? 'stale' : ''}`} style={{ alignItems: 'flex-start' }}>
              <button
                className="check"
                style={{ marginTop: 2 }}
                aria-label="Отметить выполненным"
                title="Сделано сегодня"
                onClick={() => {
                  void markMaintenanceDone(item, ctx)
                  toast({ message: `«${item.title}» — отмечено сегодня`, kind: 'success' })
                }}
              >
                <Icon name="check" size={16} />
              </button>
              <div className="grow" onClick={() => setEditing(item)} role="button">
                <div className="item-title">{item.title}</div>
                <div className="muted tiny">
                  {item.last_done ? `делали ${item.last_done.slice(0, 10)}` : 'ещё не отмечено'} · каждые{' '}
                  {item.interval_months} мес.
                </div>
                <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                  {next ? (
                    <span
                      className={`badge ${overdue ? 'danger' : soon ? 'warn' : 'ok'}`}
                    >
                      {overdue
                        ? `просрочено на ${Math.abs(d ?? 0)} дн.`
                        : d === 0
                          ? 'пора сегодня'
                          : `след. ${next.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })}`}
                    </span>
                  ) : (
                    <span className="badge">нет даты последнего обслуживания</span>
                  )}
                  {item.notes && <span className="muted tiny">{item.notes}</span>}
                </div>
              </div>
            </div>
          )
        })
      )}

      <button className="fab" onClick={() => setAdding(true)} aria-label="Добавить обслуживание">
        <Icon name="plus" size={26} />
      </button>

      <Sheet open={adding} title="Обслуживание дома" onClose={() => setAdding(false)}>
        <MaintenanceForm onClose={() => setAdding(false)} />
      </Sheet>

      <Sheet open={Boolean(editing)} title="Обслуживание" onClose={() => setEditing(null)}>
        {editing && (
          <>
            <MaintenanceForm item={editing} onClose={() => setEditing(null)} />
            {!isRestricted && (
              <button
                className="btn btn-danger btn-block"
                style={{ marginTop: 12 }}
                onClick={() => {
                  setConfirm(editing)
                  setEditing(null)
                }}
              >
                Удалить
              </button>
            )}
          </>
        )}
      </Sheet>

      <Confirm
        open={Boolean(confirm)}
        title="Удалить запись?"
        message={`«${confirm?.title ?? ''}» будет удалена у всех участников.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void deleteMaintenance(confirm.id, ctx)}
      />
    </div>
  )
}

function MaintenanceForm({ item, onClose }: { item?: MaintenanceItem; onClose: () => void }) {
  const { ctx } = useApp()
  const [title, setTitle] = useState(item?.title ?? '')
  const [lastDone, setLastDone] = useState(item?.last_done?.slice(0, 10) ?? '')
  const [interval, setInterval] = useState(String(item?.interval_months ?? 6))
  const [notes, setNotes] = useState(item?.notes ?? '')

  const save = async () => {
    if (!ctx || !title.trim()) return
    const payload = {
      title: title.trim(),
      last_done: lastDone || null,
      interval_months: Math.max(1, Number(interval) || 1),
      notes: notes.trim(),
    }
    if (item) await updateMaintenance(item, payload, ctx)
    else await createMaintenance(payload, ctx)
    onClose()
  }

  return (
    <>
      {!item && (
        <div className="tabs">
          {SUGGESTIONS.map((s) => (
            <button
              key={s.title}
              className="chip"
              onClick={() => {
                setTitle(s.title)
                setInterval(String(s.interval))
              }}
            >
              {s.title}
            </button>
          ))}
        </div>
      )}
      <Field label="Что обслуживаем">
        <input
          className="input"
          autoFocus
          value={title}
          placeholder="Например: заменить фильтр воды"
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <div className="grid-2">
        <Field label="Когда делали в последний раз">
          <input
            className="input"
            type="date"
            value={lastDone}
            onChange={(e) => setLastDone(e.target.value)}
          />
        </Field>
        <Field label="Повторять раз в (мес.)">
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            value={interval}
            onChange={(e) => setInterval(e.target.value)}
          />
        </Field>
      </div>
      <Field label="Заметки">
        <textarea
          className="textarea"
          value={notes}
          placeholder="Модель фильтра, где купить, инструкция…"
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      <button className="btn btn-primary btn-block" disabled={!title.trim()} onClick={() => void save()}>
        {item ? 'Сохранить' : 'Добавить'}
      </button>
    </>
  )
}