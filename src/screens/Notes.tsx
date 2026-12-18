import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Empty, Field, Sheet } from '../components/ui'
import { Icon } from '../components/Icon'
import { SwipeRow } from '../components/SwipeRow'
import { createNote, deleteNote, updateNote } from '../store/actions'
import { fmtRelative } from '../lib/utils'
import type { Note } from '../types'

const TEMPLATES: Array<{ label: string; title: string; body: string; folder: string; tags: string[] }> = [
  { label: 'Wi-Fi', title: 'Пароль от Wi-Fi', body: 'Сеть: \nПароль: ', folder: 'Дом', tags: ['wifi'] },
  { label: 'Домофон', title: 'Код домофона', body: 'Код: ', folder: 'Дом', tags: ['коды'] },
  { label: 'Платёж', title: 'Дата платежа', body: 'Что: \nСумма: \nДата: ', folder: 'Платежи', tags: ['оплата'] },
]

function parseTags(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(',')
        .map((t) => t.trim().toLowerCase().replace(/^#/, ''))
        .filter(Boolean),
    ),
  )
}

export function Notes({ openAddSignal }: { openAddSignal?: number }) {
  const { data, ctx, isRestricted } = useApp()
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState<string>('__all__')
  const [tag, setTag] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Note | null>(null)
  const [confirm, setConfirm] = useState<Note | null>(null)

  useEffect(() => {
    if (openAddSignal) setAdding(true)
  }, [openAddSignal])

  const folders = useMemo(() => {
    const set = new Set<string>()
    for (const n of data.notes) if (n.folder) set.add(n.folder)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [data.notes])

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const n of data.notes) for (const t of n.tags ?? []) set.add(t)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [data.notes])

  const notes = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...data.notes]
      .filter((n) => {
        if (folder === '__none__' && n.folder) return false
        if (folder !== '__all__' && folder !== '__none__' && n.folder !== folder) return false
        if (tag && !(n.tags ?? []).includes(tag)) return false
        if (!q) return true
        return `${n.title} ${n.body} ${n.folder} ${(n.tags ?? []).join(' ')}`.toLowerCase().includes(q)
      })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
        return b.updated_at.localeCompare(a.updated_at)
      })
  }, [data.notes, query, folder, tag])

  if (!ctx) return null

  return (
    <div>
      <div className="search">
        <input
          className="input"
          placeholder="Поиск по заметкам…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button className="icon-btn" onClick={() => setQuery('')} aria-label="Очистить">
            <Icon name="x" size={20} />
          </button>
        )}
      </div>

      {(folders.length > 0 || folder !== '__all__') && (
        <div className="tabs">
          <button className={`chip ${folder === '__all__' ? 'active' : ''}`} onClick={() => setFolder('__all__')}>
            Все папки
          </button>
          {folders.map((f) => (
            <button key={f} className={`chip ${folder === f ? 'active' : ''}`} onClick={() => setFolder(f)}>
              <Icon name="folder" size={15} />
              {f}
            </button>
          ))}
          <button className={`chip ${folder === '__none__' ? 'active' : ''}`} onClick={() => setFolder('__none__')}>
            Без папки
          </button>
        </div>
      )}

      {allTags.length > 0 && (
        <div className="tabs">
          {allTags.map((t) => (
            <button
              key={t}
              className={`chip ${tag === t ? 'active' : ''}`}
              onClick={() => setTag(tag === t ? null : t)}
            >
              #{t}
            </button>
          ))}
        </div>
      )}

      {notes.length === 0 ? (
        <Empty
          icon="note"
          title={query || folder !== '__all__' || tag ? 'Ничего не найдено' : 'Заметок нет'}
          hint="Храните тут пароль от Wi-Fi, коды домофона и даты платежей"
        />
      ) : (
        notes.map((n) => (
          <SwipeRow
            key={n.id}
            trailing={
              isRestricted
                ? undefined
                : {
                    icon: 'trash',
                    label: 'Удалить',
                    tone: 'danger',
                    onAction: () => void deleteNote(n.id, ctx),
                  }
            }
          >
            <div
              className="item"
              style={{ alignItems: 'flex-start' }}
              onClick={() => setEditing(n)}
              role="button"
            >
            <div className="grow">
              <div className="item-title row" style={{ gap: 6 }}>
                {n.pinned && <Icon name="pin" size={15} style={{ color: 'var(--accent)' }} />}
                {n.title || 'Без названия'}
              </div>
              <div className="muted small" style={{ whiteSpace: 'pre-wrap', marginTop: 2 }}>
                {n.body.length > 160 ? `${n.body.slice(0, 160)}…` : n.body}
              </div>
              <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                {n.folder && (
                  <span className="badge">
                    <Icon name="folder" size={11} />
                    {n.folder}
                  </span>
                )}
                {(n.tags ?? []).map((t) => (
                  <span key={t} className="badge">
                    #{t}
                  </span>
                ))}
                <span className="muted tiny">обновлено {fmtRelative(n.updated_at)}</span>
              </div>
            </div>
          </div>
          </SwipeRow>
        ))
      )}

      <button className="fab" onClick={() => setAdding(true)} aria-label="Добавить заметку">
        <Icon name="plus" size={26} />
      </button>

      <Sheet open={adding} title="Новая заметка" onClose={() => setAdding(false)}>
        <NoteForm folders={folders} onClose={() => setAdding(false)} />
      </Sheet>

      <Sheet open={Boolean(editing)} title="Заметка" onClose={() => setEditing(null)}>
        {editing && (
          <>
            <NoteForm note={editing} folders={folders} onClose={() => setEditing(null)} />
            {!isRestricted && (
              <button
                className="btn btn-danger btn-block"
                style={{ marginTop: 12 }}
                onClick={() => {
                  setConfirm(editing)
                  setEditing(null)
                }}
              >
                Удалить заметку
              </button>
            )}
          </>
        )}
      </Sheet>

      <Confirm
        open={Boolean(confirm)}
        title="Удалить заметку?"
        message={`«${confirm?.title || 'Без названия'}» будет удалена у всех участников.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void deleteNote(confirm.id, ctx)}
      />
    </div>
  )
}

function NoteForm({
  note,
  folders,
  onClose,
}: {
  note?: Note
  folders: string[]
  onClose: () => void
}) {
  const { ctx } = useApp()
  const [title, setTitle] = useState(note?.title ?? '')
  const [body, setBody] = useState(note?.body ?? '')
  const [folder, setFolder] = useState(note?.folder ?? '')
  const [tags, setTags] = useState((note?.tags ?? []).join(', '))
  const [pinned, setPinned] = useState(Boolean(note?.pinned))

  const save = async () => {
    if (!ctx) return
    const payload = {
      title: title.trim(),
      body,
      folder: folder.trim(),
      tags: parseTags(tags),
      pinned,
    }
    if (note) await updateNote(note, payload, ctx)
    else if (title.trim() || body.trim()) await createNote(payload, ctx)
    onClose()
  }

  return (
    <>
      {!note && (
        <div className="tabs">
          {TEMPLATES.map((t) => (
            <button
              key={t.label}
              className="chip"
              onClick={() => {
                setTitle(t.title)
                setBody(t.body)
                setFolder(t.folder)
                setTags(t.tags.join(', '))
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      <Field label="Заголовок">
        <input
          className="input"
          autoFocus
          value={title}
          placeholder="Например: Пароль от Wi-Fi"
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field label="Текст">
        <textarea
          className="textarea"
          value={body}
          placeholder={'Сеть: Home-5G\nПароль: …'}
          onChange={(e) => setBody(e.target.value)}
        />
      </Field>
      <div className="grid-2">
        <Field label="Папка">
          <input
            className="input"
            list="notes-folders"
            value={folder}
            placeholder="Дом, Платежи…"
            onChange={(e) => setFolder(e.target.value)}
          />
          <datalist id="notes-folders">
            {folders.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </Field>
        <Field label="Метки (через запятую)">
          <input
            className="input"
            value={tags}
            placeholder="wifi, коды"
            onChange={(e) => setTags(e.target.value)}
          />
        </Field>
      </div>
      <label className="row" style={{ marginBottom: 12, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={pinned}
          style={{ width: 20, height: 20 }}
          onChange={(e) => setPinned(e.target.checked)}
        />
        <span className="small row" style={{ gap: 6 }}>
          <Icon name="pin" size={16} />
          Закрепить вверху списка
        </span>
      </label>
      <button
        className="btn btn-primary btn-block"
        disabled={!title.trim() && !body.trim()}
        onClick={() => void save()}
      >
        {note ? 'Сохранить' : 'Сохранить заметку'}
      </button>
    </>
  )
}