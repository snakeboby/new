import { useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Empty, Field, Segmented, Sheet } from '../components/ui'
import { useToast } from '../components/Toast'
import { Icon } from '../components/Icon'
import { SwipeRow } from '../components/SwipeRow'
import { haptic } from '../lib/haptics'
import {
  addInventoryToShopping,
  createInventoryItem,
  deleteInventoryItem,
  updateInventoryItem,
} from '../store/actions'
import { toDateInput } from '../lib/utils'
import type { InventoryItem } from '../types'

type Filter = 'all' | 'soon' | 'expired' | 'empty'

const CATEGORIES = ['продукты', 'лекарства', 'бытовая химия', 'гигиена', 'кухня', 'другое']

function daysLeft(expiresAt: string | null, today: Date): number | null {
  if (!expiresAt) return null
  const d = new Date(`${expiresAt}T00:00:00`)
  return Math.round(
    (d.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86_400_000,
  )
}

function expiryClass(days: number | null): 'ok' | 'warn' | 'danger' | '' {
  if (days === null) return ''
  if (days < 0) return 'danger'
  if (days <= 3) return 'danger'
  if (days <= 14) return 'warn'
  return 'ok'
}

function expiryLabel(days: number | null): string {
  if (days === null) return ''
  if (days < 0) return `просрочено ${Math.abs(days)} дн.`
  if (days === 0) return 'сегодня'
  if (days === 1) return 'завтра'
  return `через ${days} дн.`
}

export function Inventory() {
  const { data, ctx, isRestricted } = useApp()
  const toast = useToast()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<InventoryItem | null>(null)
  const [confirm, setConfirm] = useState<InventoryItem | null>(null)

  const today = useMemo(() => new Date(), [])
  const q = query.trim().toLowerCase()

  const items = useMemo(() => {
    return [...data.inventory]
      .filter((i) => {
        const d = daysLeft(i.expires_at, today)
        if (filter === 'soon') return d !== null && d >= 0 && d <= 14
        if (filter === 'expired') return d !== null && d < 0
        if (filter === 'empty') return i.qty <= 0
        return true
      })
      .filter((i) => !q || `${i.name} ${i.category} ${i.location}`.toLowerCase().includes(q))
      .sort((a, b) => {
        if (!a.expires_at && !b.expires_at) return a.name.localeCompare(b.name)
        if (!a.expires_at) return 1
        if (!b.expires_at) return -1
        return a.expires_at.localeCompare(b.expires_at)
      })
  }, [data.inventory, filter, q, today])

  const expiringCount = data.inventory.filter((i) => {
    const d = daysLeft(i.expires_at, today)
    return d !== null && d <= 14
  }).length

  if (!ctx) return null

  const toShopping = async (item: InventoryItem) => {
    await addInventoryToShopping(item, ctx)
    toast({ message: `«${item.name}» добавлен в список «Докупить»`, kind: 'success' })
  }

  return (
    <div>
      <div className="search">
        <input
          className="input"
          placeholder="Поиск по запасам…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {expiringCount > 0 && filter === 'all' && (
        <div className="banner" style={{ marginBottom: 12 }}>
          <Icon name="alert" size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          {expiringCount} товар(ов) с истекающим сроком — проверьте, что скоро закончится.
        </div>
      )}

      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'Все' },
          { value: 'soon', label: 'Истекает' },
          { value: 'expired', label: 'Просрочено' },
          { value: 'empty', label: 'Закончилось' },
        ]}
      />

      {items.length === 0 ? (
        <Empty
          icon="box"
          title={q || filter !== 'all' ? 'Ничего не найдено' : 'Запасы пусты'}
          hint="Записывайте лекарства, бытовую химию и продукты со сроком годности — приложение напомнит, когда пора докупить"
        />
      ) : (
        items.map((item) => {
          const d = daysLeft(item.expires_at, today)
          const cls = expiryClass(d)
          return (
            <SwipeRow
              key={item.id}
              leading={{
                icon: 'cart',
                label: 'Докупить',
                tone: 'accent',
                onAction: () => void toShopping(item),
              }}
              trailing={
                isRestricted
                  ? undefined
                  : {
                      icon: 'trash',
                      label: 'Удалить',
                      tone: 'danger',
                      onAction: () => void deleteInventoryItem(item.id, ctx),
                    }
              }
            >
              <div className={`item ${cls === 'danger' ? 'stale' : ''}`}>
                <button
                  className="icon-btn bordered"
                  aria-label="Докупить"
                  title="Добавить в список покупок"
                  onClick={() => {
                    haptic('light')
                    void toShopping(item)
                  }}
                >
                  <Icon name="cart" size={18} />
                </button>
                <div className="grow" onClick={() => setEditing(item)} role="button">
                  <div className="item-title">{item.name}</div>
                  <div className="muted tiny">
                    {item.qty} {item.unit}
                    {item.location ? ` · ${item.location}` : ''}
                    {item.category ? ` · ${item.category}` : ''}
                  </div>
                  {d !== null && (
                    <span className={`expiry ${cls}`}>
                      <Icon name="clock" size={12} />
                      {expiryLabel(d)}
                    </span>
                  )}
                </div>
                <button
                  className="icon-btn"
                  aria-label="Уменьшить количество"
                  onClick={() => {
                    haptic('selection')
                    const next = Math.max(0, Number((item.qty - 1).toFixed(2)))
                    void updateInventoryItem(item, { qty: next }, ctx)
                  }}
                >
                  <Icon name="minus" size={18} />
                </button>
              </div>
            </SwipeRow>
          )
        })
      )}

      <button className="fab" onClick={() => setAdding(true)} aria-label="Добавить в запасы">
        <Icon name="plus" size={26} />
      </button>

      <Sheet open={adding} title="Что есть дома" onClose={() => setAdding(false)}>
        <InventoryForm onClose={() => setAdding(false)} />
      </Sheet>

      <Sheet open={Boolean(editing)} title="Запас" onClose={() => setEditing(null)}>
        {editing && (
          <>
            <InventoryForm item={editing} onClose={() => setEditing(null)} />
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
        title="Удалить из запасов?"
        message={`«${confirm?.name ?? ''}» будет удалён у всех участников.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void deleteInventoryItem(confirm.id, ctx)}
      />
    </div>
  )
}

function InventoryForm({ item, onClose }: { item?: InventoryItem; onClose: () => void }) {
  const { ctx } = useApp()
  const [name, setName] = useState(item?.name ?? '')
  const [qty, setQty] = useState(String(item?.qty ?? 1))
  const [unit, setUnit] = useState(item?.unit ?? 'шт')
  const [category, setCategory] = useState(item?.category ?? 'продукты')
  const [expires, setExpires] = useState(item?.expires_at ?? '')
  const [location, setLocation] = useState(item?.location ?? '')

  const save = async () => {
    if (!ctx || !name.trim()) return
    const payload = {
      name: name.trim(),
      qty: Number(qty) || 0,
      unit: unit.trim() || 'шт',
      category,
      expires_at: expires || null,
      location: location.trim(),
    }
    if (item) await updateInventoryItem(item, payload, ctx)
    else await createInventoryItem(payload, ctx)
    onClose()
  }

  return (
    <>
      <Field label="Название">
        <input
          className="input"
          autoFocus
          value={name}
          placeholder="Например: таблетки от головной боли"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="grid-2">
        <Field label="Количество">
          <input
            className="input"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.5"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </Field>
        <Field label="Единица">
          <input
            className="input"
            value={unit}
            placeholder="шт, г, мл, упак."
            onChange={(e) => setUnit(e.target.value)}
          />
        </Field>
      </div>
      <div className="grid-2">
        <Field label="Категория">
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Годен до">
          <input
            className="input"
            type="date"
            value={expires}
            min={toDateInput(new Date(2000, 0, 1))}
            onChange={(e) => setExpires(e.target.value)}
          />
        </Field>
      </div>
      <Field label="Где хранится">
        <input
          className="input"
          value={location}
          placeholder="Аптечка, ванная, холодильник…"
          onChange={(e) => setLocation(e.target.value)}
        />
      </Field>
      <button className="btn btn-primary btn-block" disabled={!name.trim()} onClick={() => void save()}>
        {item ? 'Сохранить' : 'Добавить'}
      </button>
    </>
  )
}