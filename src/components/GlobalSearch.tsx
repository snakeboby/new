import { useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Sheet } from './ui'
import { Icon, type IconName } from './Icon'
import type { Screen } from '../App'

interface ResultItem {
  id: string
  icon: IconName
  title: string
  subtitle: string
  screen: Screen
}

export function GlobalSearch({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean
  onClose: () => void
  onNavigate: (s: Screen) => void
}) {
  const { data } = useApp()
  const [query, setQuery] = useState('')

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return [] as Array<{ label: string; items: ResultItem[] }>
    const has = (...parts: Array<string | null | undefined>) =>
      parts.filter(Boolean).join(' ').toLowerCase().includes(q)

    const shoppingItems: ResultItem[] = data.shopping_items
      .filter((i) => has(i.name, i.category))
      .slice(0, 20)
      .map((i) => ({
        id: i.id,
        icon: i.done ? 'checkCircle' : 'cart',
        title: i.name,
        subtitle: `Товар · ${data.shopping_lists.find((l) => l.id === i.list_id)?.title ?? 'список'}${
          i.done ? ' · куплено' : ''
        }`,
        screen: 'shopping',
      }))

    const lists: ResultItem[] = data.shopping_lists
      .filter((l) => has(l.title))
      .map((l) => ({
        id: l.id,
        icon: 'list',
        title: l.title,
        subtitle: `Список покупок · ${
          data.shopping_items.filter((i) => i.list_id === l.id && !i.done).length
        } осталось`,
        screen: 'shopping',
      }))

    const chores: ResultItem[] = data.chores
      .filter((c) => has(c.title))
      .slice(0, 20)
      .map((c) => ({
        id: c.id,
        icon: 'tasks',
        title: c.title,
        subtitle: `Задача${c.done_at ? ' · выполнена' : ''}`,
        screen: 'chores',
      }))

    const notes: ResultItem[] = data.notes
      .filter((n) => has(n.title, n.body, n.folder, ...(n.tags ?? [])))
      .slice(0, 20)
      .map((n) => ({
        id: n.id,
        icon: 'note',
        title: n.title || 'Без названия',
        subtitle: `Заметка${n.folder ? ` · ${n.folder}` : ''}${
          (n.tags ?? []).length ? ` · ${(n.tags ?? []).map((t) => `#${t}`).join(' ')}` : ''
        }`,
        screen: 'notes',
      }))

    const events: ResultItem[] = data.events
      .filter((e) => has(e.title, e.notes))
      .slice(0, 20)
      .map((e) => ({
        id: e.id,
        icon: 'calendar',
        title: e.title,
        subtitle: `Событие · ${e.date.slice(0, 10)}${e.yearly ? ' · каждый год' : ''}`,
        screen: 'calendar',
      }))

    const devices: ResultItem[] = data.network_devices
      .filter((d) => has(d.name, d.ip, d.mac, d.location, d.notes))
      .slice(0, 20)
      .map((d) => ({
        id: d.id,
        icon: 'wifi',
        title: d.name,
        subtitle: `Устройство · ${d.ip || 'без IP'} · ${
          d.status === 'online' ? 'онлайн' : d.status === 'offline' ? 'офлайн' : 'неизвестно'
        }`,
        screen: 'network',
      }))

    const inventory: ResultItem[] = data.inventory
      .filter((i) => has(i.name, i.category, i.location))
      .slice(0, 20)
      .map((i) => ({
        id: i.id,
        icon: 'box',
        title: i.name,
        subtitle: `Запасы · ${i.qty} ${i.unit}${i.location ? ` · ${i.location}` : ''}${
          i.expires_at ? ` · до ${i.expires_at}` : ''
        }`,
        screen: 'inventory',
      }))

    const maintenance: ResultItem[] = data.maintenance
      .filter((m) => has(m.title, m.notes))
      .slice(0, 20)
      .map((m) => ({
        id: m.id,
        icon: 'wrench',
        title: m.title,
        subtitle: `Обслуживание · каждые ${m.interval_months} мес.`,
        screen: 'maintenance',
      }))

    const out: Array<{ label: string; items: ResultItem[] }> = [
      { label: 'Товары', items: shoppingItems },
      { label: 'Списки покупок', items: lists },
      { label: 'Задачи', items: chores },
      { label: 'Заметки', items: notes },
      { label: 'События', items: events },
      { label: 'Устройства', items: devices },
      { label: 'Что есть дома', items: inventory },
      { label: 'Обслуживание', items: maintenance },
    ]
    return out.filter((g) => g.items.length > 0)
  }, [data, query])

  const total = groups.reduce((n, g) => n + g.items.length, 0)

  return (
    <Sheet open={open} title="Поиск по всему" onClose={onClose}>
      <div className="search">
        <input
          className="input"
          autoFocus
          placeholder="Товар, задача, заметка, событие, устройство…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button className="icon-btn" onClick={() => setQuery('')} aria-label="Очистить">
            <Icon name="x" size={20} />
          </button>
        )}
      </div>
      {query.trim() && total === 0 && <div className="empty">Ничего не найдено</div>}
      {groups.map((g) => (
        <div key={g.label} className="search-result-group">
          <div className="section-title" style={{ margin: '4px 2px 4px' }}>
            {g.label} · {g.items.length}
          </div>
          {g.items.map((r) => (
            <button
              key={`${g.label}-${r.id}`}
              className="search-result"
              onClick={() => {
                onNavigate(r.screen)
                onClose()
              }}
            >
              <Icon name={r.icon} size={19} className="muted" />
              <span className="grow">
                <span className="bold small" style={{ display: 'block' }}>
                  {r.title}
                </span>
                <span className="muted tiny">{r.subtitle}</span>
              </span>
              <Icon name="chevronRight" size={16} className="muted" />
            </button>
          ))}
        </div>
      ))}
      {!query.trim() && (
        <p className="muted small">
          Начните вводить запрос — поиск идёт по покупкам, задачам, заметкам, событиям календаря,
          устройствам сети и запасам. Работает офлайн.
        </p>
      )}
    </Sheet>
  )
}