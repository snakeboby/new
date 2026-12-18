import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { useToast } from '../components/Toast'
import { Confirm, Empty, Field, Segmented, Sheet, TwoStepButton } from '../components/ui'
import { Icon } from '../components/Icon'
import { SwipeRow } from '../components/SwipeRow'
import { haptic } from '../lib/haptics'
import {
  addItem,
  clearDone,
  createList,
  deleteItem,
  deleteList,
  duplicateList,
  updateItem,
  updateList,
} from '../store/actions'
import { SHOP_CATEGORIES } from '../lib/constants'
import { fmtDate } from '../lib/utils'
import type { ShoppingItem, ShoppingList } from '../types'

type Filter = 'all' | 'left' | 'done'

export function Shopping({ openAddSignal }: { openAddSignal?: number }) {
  const { data, ctx, isRestricted } = useApp()
  const toast = useToast()
  const [activeListId, setActiveListId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [newList, setNewList] = useState(false)
  const [listTitle, setListTitle] = useState('')
  const [renaming, setRenaming] = useState<ShoppingList | null>(null)
  const [confirmList, setConfirmList] = useState<ShoppingList | null>(null)
  const [adding, setAdding] = useState(false)

  const lists = useMemo(
    () => [...data.shopping_lists].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    [data.shopping_lists],
  )
  const active = lists.find((l) => l.id === activeListId) ?? lists[0] ?? null

  // PWA-шорткат «Добавить товар» или Share Target
  useEffect(() => {
    if (!openAddSignal) return
    if (lists.length > 0) setAdding(true)
    else setNewList(true)
  }, [openAddSignal, lists.length])

  const items = useMemo(() => {
    if (!active) return []
    return data.shopping_items
      .filter((i) => i.list_id === active.id)
      .sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1
        if (a.category !== b.category) return a.category.localeCompare(b.category)
        return a.position - b.position
      })
  }, [data.shopping_items, active])

  const visible = items.filter((i) =>
    filter === 'all' ? true : filter === 'done' ? i.done : !i.done,
  )

  const doneCount = items.filter((i) => i.done).length
  const progress = items.length ? Math.round((doneCount / items.length) * 100) : 0

  if (!ctx) return null

  return (
    <div>
      {lists.length === 0 ? (
        <Empty
          icon="cart"
          title="Списков пока нет"
          hint="Создайте список покупок — например «Неделя» или «Дача»"
        />
      ) : (
        <>
          <div className="tabs">
            {lists.map((l) => (
              <button
                key={l.id}
                className={`chip ${active?.id === l.id ? 'active' : ''}`}
                onClick={() => setActiveListId(l.id)}
              >
                {l.title}
                <span className="tiny">
                  {data.shopping_items.filter((i) => i.list_id === l.id && !i.done).length}
                </span>
              </button>
            ))}
            <button className="chip" onClick={() => setNewList(true)}>
              <Icon name="plus" size={15} />
              список
            </button>
          </div>

          {active && (
            <>
              <div className="card">
                <div className="row-between">
                  <div className="grow">
                    <div className="bold">{active.title}</div>
                    <div className="muted tiny">
                      {doneCount} из {items.length} куплено
                      {active.planned_date ? ` · поход ${fmtDate(`${active.planned_date}T12:00:00`)}` : ''}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    title="Повторить список"
                    aria-label="Повторить список"
                    onClick={async () => {
                      const newId = await duplicateList(active.id, ctx)
                      if (newId) {
                        setActiveListId(newId)
                        toast({ message: 'Список повторён — отметки «куплено» сброшены', kind: 'success' })
                      }
                    }}
                  >
                    <Icon name="repeat" size={19} />
                  </button>
                  <button className="icon-btn" onClick={() => setRenaming(active)} aria-label="Переименовать">
                    <Icon name="edit" size={19} />
                  </button>
                  {!isRestricted && (
                    <TwoStepButton onConfirm={() => void deleteList(active.id, ctx)} />
                  )}
                </div>
                <div className="progress" style={{ marginTop: 10 }}>
                  <span style={{ width: `${progress}%` }} />
                </div>
              </div>

              <div className="row" style={{ marginTop: 12 }}>
                <div className="grow">
                  <Segmented
                    value={filter}
                    onChange={setFilter}
                    options={[
                      { value: 'all', label: 'Все' },
                      { value: 'left', label: 'Осталось' },
                      { value: 'done', label: 'Куплено' },
                    ]}
                  />
                </div>
              </div>

              {visible.length === 0 ? (
                <Empty icon="checkCircle" title={filter === 'done' ? 'Ничего не куплено' : 'Список пуст'} />
              ) : (
                <div style={{ marginTop: 8 }}>
                  {visible.map((item) => (
                    <ItemRow key={item.id} item={item} />
                  ))}
                </div>
              )}

              {doneCount > 0 && (
                <button
                  className="btn btn-block"
                  style={{ marginTop: 12 }}
                  onClick={() => void clearDone(active.id, ctx)}
                >
                  Убрать купленное ({doneCount})
                </button>
              )}
            </>
          )}
        </>
      )}

      {lists.length > 0 && (
        <button className="fab" onClick={() => setAdding(true)} aria-label="Добавить товар">
          <Icon name="plus" size={26} />
        </button>
      )}

      <Sheet open={newList} title="Новый список" onClose={() => setNewList(false)}>
        <Field label="Название">
          <input
            className="input"
            autoFocus
            value={listTitle}
            placeholder="Например: Неделя"
            onChange={(e) => setListTitle(e.target.value)}
          />
        </Field>
        <button
          className="btn btn-primary btn-block"
          disabled={!listTitle.trim()}
          onClick={async () => {
            await createList(listTitle, ctx)
            setListTitle('')
            setNewList(false)
            toast({ message: 'Список создан', kind: 'success' })
          }}
        >
          Создать
        </button>
      </Sheet>

      <Sheet open={Boolean(renaming)} title="Настройки списка" onClose={() => setRenaming(null)}>
        {renaming && (
          <>
            <Field label="Название">
              <input
                className="input"
                defaultValue={renaming.title}
                onChange={(e) => setRenaming({ ...renaming, title: e.target.value })}
              />
            </Field>
            <Field label="Когда идти за покупками (появится в календаре)">
              <input
                className="input"
                type="date"
                value={renaming.planned_date ?? ''}
                onChange={(e) => setRenaming({ ...renaming, planned_date: e.target.value || null })}
              />
            </Field>
            <div className="row">
              {renaming.planned_date && (
                <button
                  className="btn grow"
                  onClick={() => setRenaming({ ...renaming, planned_date: null })}
                >
                  Убрать дату
                </button>
              )}
              <button
                className="btn btn-primary grow"
                onClick={async () => {
                  await updateList(
                    renaming.id,
                    { title: renaming.title, planned_date: renaming.planned_date },
                    ctx,
                  )
                  setRenaming(null)
                }}
              >
                Сохранить
              </button>
            </div>
          </>
        )}
      </Sheet>

      <Sheet open={adding} title="Добавить товар" onClose={() => setAdding(false)}>
        {active && <AddItemForm listId={active.id} onClose={() => setAdding(false)} />}
      </Sheet>

      <Confirm
        open={Boolean(confirmList)}
        title="Удалить список?"
        message={`Список «${confirmList?.title ?? ''}» и все товары в нём будут удалены у всех участников.`}
        onCancel={() => setConfirmList(null)}
        onConfirm={() => confirmList && void deleteList(confirmList.id, ctx)}
      />
    </div>
  )
}

function ItemRow({ item }: { item: ShoppingItem }) {
  const { ctx, isRestricted } = useApp()
  const [open, setOpen] = useState(false)
  if (!ctx) return null
  return (
    <>
      <SwipeRow
        leading={{
          icon: 'check',
          label: item.done ? 'Вернуть' : 'Куплено',
          tone: 'ok',
          onAction: () => void updateItem(item, { done: !item.done }, ctx),
        }}
        trailing={
          isRestricted
            ? undefined
            : {
                icon: 'trash',
                label: 'Удалить',
                tone: 'danger',
                onAction: () => void deleteItem(item.id, ctx),
              }
        }
      >
        <div className={`item ${item.done ? 'done' : ''}`} onClick={() => setOpen(true)} role="button">
          <button
            className={`check ${item.done ? 'on' : ''}`}
            aria-label={item.done ? 'Отметить как не куплено' : 'Отметить как куплено'}
            onClick={(e) => {
              e.stopPropagation()
              haptic(item.done ? 'light' : 'success')
              void updateItem(item, { done: !item.done }, ctx)
            }}
          >
            <Icon name="check" size={16} />
          </button>
          <div className="grow">
            <div className="item-title">{item.name}</div>
            <div className="muted tiny">
              {item.qty} шт · {item.category}
            </div>
          </div>
          <Icon name="chevronRight" size={18} className="muted" />
        </div>
      </SwipeRow>
      <Sheet open={open} title={item.name} onClose={() => setOpen(false)}>
        <Field label="Название">
          <input
            className="input"
            defaultValue={item.name}
            onChange={(e) => void updateItem(item, { name: e.target.value }, ctx)}
            onBlur={(e) => void updateItem(item, { name: e.target.value }, ctx)}
          />
        </Field>
        <div className="grid-2">
          <Field label="Количество">
            <input
              className="input"
              type="number"
              min={0}
              step="0.5"
              defaultValue={item.qty}
              onBlur={(e) => void updateItem(item, { qty: Number(e.target.value) || 1 }, ctx)}
            />
          </Field>
          <Field label="Категория">
            <select
              className="select"
              defaultValue={item.category}
              onChange={(e) => void updateItem(item, { category: e.target.value }, ctx)}
            >
              {SHOP_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {!isRestricted && (
          <button
            className="btn btn-danger btn-block"
            onClick={() => {
              void deleteItem(item.id, ctx)
              setOpen(false)
            }}
          >
            Удалить товар
          </button>
        )}
      </Sheet>
    </>
  )
}

function AddItemForm({ listId, onClose }: { listId: string; onClose: () => void }) {
  const { ctx } = useApp()
  const toast = useToast()
  const [name, setName] = useState('')
  const [qty, setQty] = useState('1')
  const [category, setCategory] = useState<string>(SHOP_CATEGORIES[0])

  const submit = async () => {
    if (!ctx || !name.trim()) return
    await addItem(listId, name, Number(qty) || 1, category, ctx)
    setName('')
    setQty('1')
    toast({ message: 'Добавлено в список', kind: 'success' })
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label="Товар">
          <input
            className="input"
            autoFocus
            value={name}
            placeholder="Например: молоко"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="grid-2">
          <Field label="Количество">
            <input
              className="input"
              type="number"
              min={0}
              step="0.5"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </Field>
          <Field label="Категория">
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {SHOP_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <button className="btn btn-primary btn-block" type="submit" disabled={!name.trim()}>
          Добавить
        </button>
      </form>
      <p className="muted tiny" style={{ marginTop: 10 }}>
        Изменения видны другим участникам сразу после синхронизации.
      </p>
      <button className="btn btn-block" style={{ marginTop: 8 }} onClick={onClose}>
        Закрыть
      </button>
    </>
  )
}