import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Field, Sheet } from '../components/ui'
import { useToast } from '../components/Toast'
import { Icon, type IconName } from '../components/Icon'
import { completeChore, createEvent, deleteEvent, updateEvent } from '../store/actions'
import { getWeather, weatherInfo, weatherTip, type WeatherData } from '../lib/weather'
import { fmtDate, toDateInput } from '../lib/utils'
import type { CalendarEvent, Chore, EventKind } from '../types'
import type { Screen } from '../App'

const KIND_META: Record<EventKind, { icon: IconName; label: string }> = {
  birthday: { icon: 'gift', label: 'День рождения' },
  event: { icon: 'sparkles', label: 'Событие' },
  payment: { icon: 'tag', label: 'Платёж' },
  other: { icon: 'pin', label: 'Другое' },
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
]

function monthMatrix(year: number, month: number): Date[] {
  const first = new Date(year, month, 1)
  const offset = (first.getDay() + 6) % 7 // Пн = 0
  const days: Date[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month, 1 - offset + i)
    days.push(d)
  }
  return days
}

function eventOnDay(ev: CalendarEvent, key: string): boolean {
  const d = ev.date.slice(0, 10)
  if (d === key) return true
  return ev.yearly && d.slice(5) === key.slice(5)
}

function nextOccurrence(ev: CalendarEvent, today: Date): Date | null {
  const d = ev.date.slice(0, 10)
  if (!ev.yearly) {
    const dt = new Date(`${d}T00:00:00`)
    return dt >= today ? dt : null
  }
  const [, m, day] = d.split('-').map(Number)
  let dt = new Date(today.getFullYear(), m - 1, day)
  if (dt < today) dt = new Date(today.getFullYear() + 1, m - 1, day)
  return dt
}

function daysUntil(date: Date, today: Date): number {
  const a = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const b = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  return Math.round((b - a) / 86_400_000)
}

export function Calendar({ onNavigate }: { onNavigate: (s: Screen) => void }) {
  const { data, ctx, members, isRestricted } = useApp()
  const toast = useToast()
  const today = useMemo(() => new Date(), [])
  const todayKey = toDateInput(today)
  const [cursor, setCursor] = useState({ year: today.getFullYear(), month: today.getMonth() })
  const [selectedKey, setSelectedKey] = useState(todayKey)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [confirm, setConfirm] = useState<CalendarEvent | null>(null)
  const [weather, setWeather] = useState<WeatherData | null>(null)

  useEffect(() => {
    void getWeather().then(setWeather)
  }, [])

  const days = useMemo(() => monthMatrix(cursor.year, cursor.month), [cursor])

  const events = data.events
  const chores = data.chores
  const lists = data.shopping_lists

  const dayInfo = (key: string) => {
    const evs = events.filter((e) => eventOnDay(e, key))
    const chs = chores.filter(
      (c) => !c.done_at && c.next_due_at && toDateInput(new Date(c.next_due_at)) === key,
    )
    const ls = lists.filter((l) => l.planned_date === key)
    return { evs, chs, ls }
  }

  const selected = dayInfo(selectedKey)
  const selectedDate = new Date(`${selectedKey}T00:00:00`)
  const selectedWeather = weather?.days.find((d) => d.date === selectedKey) ?? null
  const selectedWeatherInfo = selectedWeather ? weatherInfo(selectedWeather.code) : null
  const todayWeather = weather?.days.find((d) => d.date === todayKey) ?? null
  const todayWeatherInfo = weather ? weatherInfo(weather.now.code) : null

  const upcoming = useMemo(() => {
    const list = events
      .map((e) => ({ ev: e, next: nextOccurrence(e, today) }))
      .filter((x): x is { ev: CalendarEvent; next: Date } => Boolean(x.next))
      .sort((a, b) => a.next.getTime() - b.next.getTime())
      .slice(0, 6)
    return list
  }, [events, today])

  const nameOf = (memberId: string | null) =>
    members.find((m) => m.user_id === memberId)?.display_name ?? 'не назначено'

  const shiftMonth = (delta: number) => {
    setCursor((c) => {
      const d = new Date(c.year, c.month + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() }
    })
  }

  const goToday = () => {
    setCursor({ year: today.getFullYear(), month: today.getMonth() })
    setSelectedKey(todayKey)
  }

  if (!ctx) return null

  return (
    <div>
      <div className="card">
        <div className="row-between">
          <button className="icon-btn" onClick={() => shiftMonth(-1)} aria-label="Предыдущий месяц">
            <Icon name="chevronLeft" size={22} />
          </button>
          <div className="bold" style={{ fontSize: '1.0625rem' }}>
            {MONTHS[cursor.month]} {cursor.year}
          </div>
          <div className="row" style={{ gap: 4 }}>
            <button className="btn btn-sm" onClick={goToday}>
              Сегодня
            </button>
            <button className="icon-btn" onClick={() => shiftMonth(1)} aria-label="Следующий месяц">
              <Icon name="chevronRight" size={22} />
            </button>
          </div>
        </div>

        {weather && todayWeatherInfo && (
          <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
            <span className="weather-chip">
              <Icon name={todayWeatherInfo.icon as IconName} size={16} />
              {Math.round(weather.now.temp)}° · {todayWeatherInfo.label}
            </span>
            {todayWeather && weatherTip(todayWeather) && (
              <span className="badge warn">{weatherTip(todayWeather)}</span>
            )}
          </div>
        )}

        <div className="cal-grid" style={{ marginTop: 12 }}>
          {WEEKDAYS.map((w) => (
            <div key={w} className="cal-weekday">
              {w}
            </div>
          ))}
          {days.map((d) => {
            const key = toDateInput(d)
            const otherMonth = d.getMonth() !== cursor.month
            const info = dayInfo(key)
            const isToday = key === todayKey
            const isSelected = key === selectedKey
            const hasChores = info.chs.length > 0
            const hasEvents = info.evs.length > 0
            const hasLists = info.ls.length > 0
            return (
              <button
                key={key}
                className={`cal-day ${otherMonth ? 'other' : ''} ${isToday ? 'today' : ''} ${
                  isSelected ? 'selected' : ''
                }`}
                onClick={() => setSelectedKey(key)}
              >
                <span>{d.getDate()}</span>
                <span className="cal-dots">
                  {hasEvents && <i className="dot event" />}
                  {hasChores && <i className="dot chore" />}
                  {hasLists && <i className="dot shop" />}
                </span>
              </button>
            )
          })}
        </div>

        <div className="row wrap tiny muted" style={{ marginTop: 8, gap: 12 }}>
          <span>
            <i className="dot event" /> события
          </span>
          <span>
            <i className="dot chore" /> задачи
          </span>
          <span>
            <i className="dot shop" /> покупки
          </span>
        </div>
      </div>

      <div className="section-title">
        {selectedDate.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}
      </div>

      {selectedWeather && selectedWeatherInfo && (
        <div className="card card-tight" style={{ marginBottom: 8 }}>
          <div className="row">
            <span className="icon-circle">
              <Icon name={selectedWeatherInfo.icon as IconName} size={22} />
            </span>
            <div className="grow">
              <div className="bold small">
                {selectedWeatherInfo.label} · {Math.round(selectedWeather.tmax)}° днём,{' '}
                {Math.round(selectedWeather.tmin)}° ночью
              </div>
              <div className="muted tiny">
                Осадки {selectedWeather.precip}%
                {weatherTip(selectedWeather) ? ` · ${weatherTip(selectedWeather)}` : ''}
              </div>
            </div>
          </div>
        </div>
      )}

      {selected.evs.length === 0 && selected.chs.length === 0 && selected.ls.length === 0 ? (
        <div className="card muted small">На этот день ничего не запланировано</div>
      ) : (
        <>
          {selected.evs.map((ev) => (
            <div key={ev.id} className="item" onClick={() => setEditing(ev)} role="button">
              <span className="item-icon">
                <Icon name={KIND_META[ev.kind].icon} size={19} />
              </span>
              <div className="grow">
                <div className="item-title">{ev.title}</div>
                <div className="muted tiny">
                  {KIND_META[ev.kind].label}
                  {ev.yearly ? ' · каждый год' : ''}
                  {ev.notes ? ` · ${ev.notes}` : ''}
                </div>
              </div>
            </div>
          ))}

          {selected.chs.map((chore) => (
            <ChoreOnDay key={chore.id} chore={chore} assignee={nameOf(chore.assignee_id)} />
          ))}

          {selected.ls.map((list) => (
            <div key={list.id} className="item" onClick={() => onNavigate('shopping')} role="button">
              <span className="item-icon">
                <Icon name="cart" size={19} />
              </span>
              <div className="grow">
                <div className="item-title">{list.title}</div>
                <div className="muted tiny">Покупки: запланирован поход в магазин</div>
              </div>
              <Icon name="chevronRight" size={18} className="muted" />
            </div>
          ))}
        </>
      )}

      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary btn-block" onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} />
          Добавить важную дату
        </button>
      </div>

      {upcoming.length > 0 && (
        <>
          <div className="section-title">Ближайшие события</div>
          {upcoming.map(({ ev, next }) => {
            const left = daysUntil(next, today)
            return (
              <div key={ev.id} className="item" onClick={() => setEditing(ev)} role="button">
                <span className="item-icon">
                  <Icon name={KIND_META[ev.kind].icon} size={19} />
                </span>
                <div className="grow">
                  <div className="item-title">{ev.title}</div>
                  <div className="muted tiny">{fmtDate(next.toISOString())}</div>
                </div>
                <span className="badge">
                  {left === 0 ? 'сегодня' : left === 1 ? 'завтра' : `через ${left} дн.`}
                </span>
              </div>
            )
          })}
        </>
      )}

      <Sheet open={adding} title="Новое событие" onClose={() => setAdding(false)}>
        <EventForm defaultDate={selectedKey} onClose={() => setAdding(false)} />
      </Sheet>

      <Sheet open={Boolean(editing)} title="Событие" onClose={() => setEditing(null)}>
        {editing && (
          <>
            <EventForm event={editing} onClose={() => setEditing(null)} />
            {!isRestricted && (
              <button
                className="btn btn-danger btn-block"
                style={{ marginTop: 12 }}
                onClick={() => {
                  setConfirm(editing)
                  setEditing(null)
                }}
              >
                Удалить событие
              </button>
            )}
          </>
        )}
      </Sheet>

      <Confirm
        open={Boolean(confirm)}
        title="Удалить событие?"
        message={`«${confirm?.title ?? ''}» будет удалено у всех участников.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm) {
            void deleteEvent(confirm.id, ctx)
            toast({ message: 'Событие удалено', kind: 'success' })
          }
        }}
      />
    </div>
  )
}

function ChoreOnDay({ chore, assignee }: { chore: Chore; assignee: string }) {
  const { ctx } = useApp()
  if (!ctx) return null
  return (
    <div className="item">
      <button
        className="check"
        aria-label="Отметить выполненной"
        onClick={() => void completeChore(chore, ctx)}
      >
        <Icon name="check" size={16} />
      </button>
      <div className="grow">
        <div className="item-title">{chore.title}</div>
        <div className="muted tiny">Задача · {assignee}</div>
      </div>
    </div>
  )
}

function EventForm({
  event,
  defaultDate,
  onClose,
}: {
  event?: CalendarEvent
  defaultDate?: string
  onClose: () => void
}) {
  const { ctx } = useApp()
  const toast = useToast()
  const [title, setTitle] = useState(event?.title ?? '')
  const [date, setDate] = useState(event?.date?.slice(0, 10) ?? defaultDate ?? toDateInput())
  const [kind, setKind] = useState<EventKind>(event?.kind ?? 'event')
  const [yearly, setYearly] = useState(event?.yearly ?? false)
  const [notes, setNotes] = useState(event?.notes ?? '')

  const save = async () => {
    if (!ctx || !title.trim() || !date) return
    if (event) {
      await updateEvent(event, { title: title.trim(), date, kind, yearly, notes }, ctx)
    } else {
      await createEvent({ title, date, kind, yearly, notes }, ctx)
      toast({ message: 'Событие добавлено в календарь', kind: 'success' })
    }
    onClose()
  }

  return (
    <>
      <Field label="Название">
        <input
          className="input"
          autoFocus
          value={title}
          placeholder="Например: День рождения мамы"
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <div className="grid-2">
        <Field label="Дата">
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Тип">
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
            {(Object.keys(KIND_META) as EventKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_META[k].label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <label className="row" style={{ marginBottom: 12, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={yearly}
          style={{ width: 20, height: 20 }}
          onChange={(e) => setYearly(e.target.checked)}
        />
        <span className="small">Повторять каждый год (дни рождения, годовщины)</span>
      </label>
      <Field label="Заметка">
        <textarea
          className="textarea"
          value={notes}
          placeholder="Подарки, детали…"
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      <button className="btn btn-primary btn-block" disabled={!title.trim() || !date} onClick={() => void save()}>
        {event ? 'Сохранить' : 'Добавить событие'}
      </button>
    </>
  )
}