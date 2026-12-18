import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Icon, type IconName } from '../components/Icon'
import { completeChore } from '../store/actions'
import { fmtDate, isOverdue, toDateInput } from '../lib/utils'
import { getWeather, weatherInfo, weatherTip, type WeatherData } from '../lib/weather'
import type { Screen } from '../App'

function greeting(d: Date): string {
  const h = d.getHours()
  if (h < 5) return 'Доброй ночи'
  if (h < 12) return 'Доброе утро'
  if (h < 18) return 'Добрый день'
  return 'Добрый вечер'
}

function eventOnDay(date: string, yearly: boolean, key: string): boolean {
  const d = date.slice(0, 10)
  if (d === key) return true
  return yearly && d.slice(5) === key.slice(5)
}

export function Today({ onNavigate }: { onNavigate: (s: Screen) => void }) {
  const { data, ctx, members, household } = useApp()
  const [weather, setWeather] = useState<WeatherData | null>(null)
  const now = useMemo(() => new Date(), [])
  const todayKey = toDateInput(now)

  useEffect(() => {
    void getWeather().then(setWeather)
  }, [])

  const activeChores = data.chores.filter((c) => !c.done_at)
  const overdue = activeChores.filter((c) => isOverdue(c.next_due_at))
  const dueToday = activeChores.filter(
    (c) => c.next_due_at && toDateInput(new Date(c.next_due_at)) === todayKey,
  )
  const openItems = data.shopping_items.filter((i) => !i.done)
  const openLists = data.shopping_lists
    .map((l) => ({ list: l, left: openItems.filter((i) => i.list_id === l.id).length }))
    .filter((x) => x.left > 0)

  const todayEvents = data.events
    .filter((e) => eventOnDay(e.date, e.yearly, todayKey))
    .sort((a, b) => a.title.localeCompare(b.title))

  const upcomingEvents = data.events
    .map((e) => {
      const d = e.date.slice(0, 10)
      let next = new Date(`${d}T00:00:00`)
      if (e.yearly) {
        const [, m, day] = d.split('-').map(Number)
        next = new Date(now.getFullYear(), m - 1, day)
        if (next < new Date(now.getFullYear(), now.getMonth(), now.getDate()))
          next = new Date(now.getFullYear() + 1, m - 1, day)
      }
      return { e, next }
    })
    .filter(
      (x) =>
        !eventOnDay(x.e.date, x.e.yearly, todayKey) &&
        x.next.getTime() >= now.getTime() &&
        x.next.getTime() <= now.getTime() + 14 * 86_400_000,
    )
    .sort((a, b) => a.next.getTime() - b.next.getTime())
    .slice(0, 4)

  const devices = data.network_devices
  const online = devices.filter((d) => d.status === 'online').length
  const offline = devices.filter((d) => d.status === 'offline').length

  const expiring = data.inventory
    .filter((i) => i.expires_at)
    .map((i) => ({
      item: i,
      days: Math.round(
        (new Date(`${i.expires_at}T00:00:00`).getTime() -
          new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
          86_400_000,
      ),
    }))
    .filter((x) => x.days <= 7)
    .sort((a, b) => a.days - b.days)

  const nameOf = (id: string | null) => members.find((m) => m.user_id === id)?.display_name ?? null

  const wInfo = weather ? weatherInfo(weather.now.code) : null
  const todayForecast = weather?.days.find((d) => d.date === todayKey)
  const tip = weatherTip(todayForecast)

  const quick: Array<{ label: string; icon: IconName; onClick: () => void }> = [
    { label: 'Товар', icon: 'cart', onClick: () => onNavigate('shopping') },
    { label: 'Задача', icon: 'tasks', onClick: () => onNavigate('chores') },
    { label: 'Событие', icon: 'calendar', onClick: () => onNavigate('calendar') },
    { label: 'Заметка', icon: 'note', onClick: () => onNavigate('notes') },
  ]

  if (!ctx) return null

  return (
    <div className="stack" style={{ gap: 14 }}>
      {/* Hero */}
      <div className="hero">
        <div className="hero-top">
          <div>
            <div className="hero-title">{greeting(now)}</div>
            <div className="hero-sub">
              {household?.name ? `${household.name} · ` : ''}
              {now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}
            </div>
          </div>
          {weather && wInfo && (
            <button
              className="hero-weather"
              style={{ border: 0, cursor: 'pointer' }}
              onClick={() => onNavigate('settings')}
              title="Погода (город меняется в настройках)"
            >
              <Icon name={wInfo.icon as IconName} size={18} />
              {Math.round(weather.now.temp)}°
            </button>
          )}
        </div>

        <div className="hero-stats">
          <button
            className="hero-stat"
            style={{ border: 0, color: 'inherit', cursor: 'pointer', font: 'inherit' }}
            onClick={() => onNavigate('chores')}
          >
            <b>{overdue.length + dueToday.length}</b>
            <span>задач на сегодня</span>
          </button>
          <button
            className="hero-stat"
            style={{ border: 0, color: 'inherit', cursor: 'pointer', font: 'inherit' }}
            onClick={() => onNavigate('shopping')}
          >
            <b>{openItems.length}</b>
            <span>купить</span>
          </button>
          <button
            className="hero-stat"
            style={{ border: 0, color: 'inherit', cursor: 'pointer', font: 'inherit' }}
            onClick={() => onNavigate('network')}
          >
            <b>
              {online}/{devices.length}
            </b>
            <span>устройств онлайн</span>
          </button>
        </div>
      </div>

      {/* Быстрые действия */}
      <div className="quick-grid">
        {quick.map((q) => (
          <button key={q.label} className="quick-btn" onClick={q.onClick}>
            <span className="quick-ico">
              <Icon name={q.icon} size={20} />
            </span>
            {q.label}
          </button>
        ))}
      </div>

      {/* Погода */}
      {weather && (
        <div className="card">
          <div className="row-between" style={{ marginBottom: 10 }}>
            <div className="row" style={{ gap: 10 }}>
              <span className="icon-circle">
                <Icon name={(wInfo?.icon ?? 'cloud') as IconName} size={22} />
              </span>
              <div>
                <div className="bold">
                  {Math.round(weather.now.temp)}° · {wInfo?.label}
                </div>
                <div className="muted tiny">
                  {weather.place.name.split(',')[0]}
                  {todayForecast &&
                    ` · день ${Math.round(todayForecast.tmax)}°, ночь ${Math.round(todayForecast.tmin)}°`}
                  {weather.now.wind > 0 && ` · ветер ${Math.round(weather.now.wind)} м/с`}
                </div>
              </div>
            </div>
            {tip && <span className="badge warn">{tip}</span>}
          </div>
          <div className="weather-strip">
            {weather.days.slice(0, 7).map((d) => {
              const wi = weatherInfo(d.code)
              const dt = new Date(`${d.date}T00:00:00`)
              return (
                <div key={d.date} className={`weather-day ${d.date === todayKey ? 'today' : ''}`}>
                  <span className="muted tiny">
                    {d.date === todayKey
                      ? 'Сегодня'
                      : dt.toLocaleDateString('ru-RU', { weekday: 'short' })}
                  </span>
                  <Icon name={wi.icon as IconName} size={22} />
                  <b>{Math.round(d.tmax)}°</b>
                  <span className="muted tiny">{Math.round(d.tmin)}°</span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Просрочено и на сегодня */}
      {(overdue.length > 0 || dueToday.length > 0) && (
        <div>
          <div className="section-title" style={{ marginTop: 4 }}>
            Задачи на сегодня
          </div>
          <div className="mini-list">
            {[...overdue, ...dueToday].slice(0, 6).map((c) => (
              <div key={c.id} className="mini-row" style={{ cursor: 'default' }}>
                <button
                  className="check"
                  aria-label="Отметить выполненной"
                  onClick={() => void completeChore(c, ctx)}
                >
                  <Icon name="check" size={16} />
                </button>
                <div className="grow">
                  <div className="bold small">{c.title}</div>
                  <div className="muted tiny">
                    {isOverdue(c.next_due_at)
                      ? `просрочено · ${fmtDate(c.next_due_at)}`
                      : 'сегодня'}
                    {nameOf(c.assignee_id) ? ` · ${nameOf(c.assignee_id)}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Сегодняшние события */}
      {todayEvents.length > 0 && (
        <div>
          <div className="section-title" style={{ marginTop: 4 }}>
            События сегодня
          </div>
          <div className="mini-list">
            {todayEvents.map((e) => (
              <button key={e.id} className="mini-row" onClick={() => onNavigate('calendar')}>
                <span className="mini-ico">
                  <Icon name={e.kind === 'birthday' ? 'gift' : 'calendar'} size={18} />
                </span>
                <div className="grow">
                  <div className="bold small">{e.title}</div>
                  <div className="muted tiny">{e.yearly ? 'каждый год' : 'событие'}</div>
                </div>
                <Icon name="chevronRight" size={18} className="chev" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Ближайшие события */}
      {upcomingEvents.length > 0 && (
        <div>
          <div className="section-title" style={{ marginTop: 4 }}>
            Скоро
          </div>
          <div className="mini-list">
            {upcomingEvents.map(({ e, next }) => (
              <button key={e.id} className="mini-row" onClick={() => onNavigate('calendar')}>
                <span className="mini-ico">
                  <Icon name={e.kind === 'birthday' ? 'gift' : 'calendar'} size={18} />
                </span>
                <div className="grow">
                  <div className="bold small">{e.title}</div>
                  <div className="muted tiny">
                    {next.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}
                  </div>
                </div>
                <Icon name="chevronRight" size={18} className="chev" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Покупки */}
      {openLists.length > 0 && (
        <div>
          <div className="section-title" style={{ marginTop: 4 }}>
            Купить
          </div>
          <div className="mini-list">
            {openLists.slice(0, 3).map(({ list, left }) => (
              <button key={list.id} className="mini-row" onClick={() => onNavigate('shopping')}>
                <span className="mini-ico">
                  <Icon name="cart" size={18} />
                </span>
                <div className="grow">
                  <div className="bold small">{list.title}</div>
                  <div className="muted tiny">
                    осталось {left}
                    {list.planned_date
                      ? ` · поход ${fmtDate(`${list.planned_date}T12:00:00`)}`
                      : ''}
                  </div>
                </div>
                <Icon name="chevronRight" size={18} className="chev" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Сроки годности */}
      {expiring.length > 0 && (
        <div>
          <div className="section-title" style={{ marginTop: 4 }}>
            Скоро истекает
          </div>
          <div className="mini-list">
            {expiring.slice(0, 5).map(({ item, days }) => (
              <button key={item.id} className="mini-row" onClick={() => onNavigate('inventory')}>
                <span className="mini-ico">
                  <Icon name="box" size={18} />
                </span>
                <div className="grow">
                  <div className="bold small">{item.name}</div>
                  <div className="muted tiny">
                    {days < 0 ? 'просрочено' : days === 0 ? 'сегодня' : `через ${days} дн.`}
                  </div>
                </div>
                <Icon name="chevronRight" size={18} className="chev" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Сеть */}
      {devices.length > 0 && (
        <div>
          <div className="section-title" style={{ marginTop: 4 }}>
            Домашняя сеть
          </div>
          <button className="mini-row" onClick={() => onNavigate('network')}>
            <span className="mini-ico">
              <Icon name="wifi" size={18} />
            </span>
            <div className="grow">
              <div className="bold small">
                {online} в сети{offline > 0 ? `, ${offline} не отвечает` : ''}
              </div>
              <div className="muted tiny">из {devices.length} устройств</div>
            </div>
            <Icon name="chevronRight" size={18} className="chev" />
          </button>
        </div>
      )}

      {activeChores.length === 0 &&
        openItems.length === 0 &&
        todayEvents.length === 0 &&
        devices.length === 0 && (
          <div className="card muted small">
            Пока пусто. Добавьте первую задачу или список покупок — здесь появится сводка на день.
          </div>
        )}
    </div>
  )
}