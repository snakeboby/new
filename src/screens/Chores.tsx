import { useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Empty, Field, Segmented, Sheet } from '../components/ui'
import { PhotoStrip } from '../components/PhotoStrip'
import { Icon } from '../components/Icon'
import { SwipeRow } from '../components/SwipeRow'
import { haptic } from '../lib/haptics'
import {
  addSubtask,
  completeChore,
  createChore,
  deleteChore,
  deleteSubtask,
  reopenChore,
  toggleSubtask,
  updateChore,
} from '../store/actions'
import { RECURRENCE_LABELS } from '../lib/constants'
import { fmtDate, fmtDateTime, isOverdue, nowIso, toDateInput } from '../lib/utils'
import type { Chore, Recurrence } from '../types'

type Filter = 'active' | 'overdue' | 'mine' | 'done'

export function Chores() {
  const { data, members, ctx, isRestricted } = useApp()
  const [filter, setFilter] = useState<Filter>('active')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Chore | null>(null)
  const [confirm, setConfirm] = useState<Chore | null>(null)

  const chores = useMemo(() => [...data.chores], [data.chores])

  const visible = useMemo(() => {
    const list = chores.filter((c) => {
      if (filter === 'done') return Boolean(c.done_at)
      if (c.done_at) return false
      if (filter === 'overdue') return isOverdue(c.next_due_at)
      if (filter === 'mine') return c.assignee_id === ctx?.userId
      return true
    })
    return list.sort((a, b) => (a.next_due_at ?? '9999').localeCompare(b.next_due_at ?? '9999'))
  }, [chores, filter, ctx?.userId])

  const history = useMemo(
    () =>
      chores
        .filter((c) => c.last_done_at)
        .sort((a, b) => (b.last_done_at ?? '').localeCompare(a.last_done_at ?? ''))
        .slice(0, 10),
    [chores],
  )

  const nameOf = (memberId: string | null) =>
    members.find((m) => m.user_id === memberId)?.display_name ?? 'не назначено'

  const subtaskStats = (choreId: string) => {
    const subs = data.chore_subtasks.filter((s) => s.chore_id === choreId)
    return { total: subs.length, done: subs.filter((s) => s.done).length }
  }
  const photoCount = (choreId: string) =>
    data.attachments.filter((a) => a.entity_type === 'chore' && a.entity_id === choreId).length

  if (!ctx) return null

  return (
    <div>
      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'active', label: 'Все' },
          { value: 'overdue', label: 'Просрочено' },
          { value: 'mine', label: 'Мои' },
          { value: 'done', label: 'Выполнено' },
        ]}
      />

      {visible.length === 0 ? (
        <Empty
          icon="tasks"
          title="Задач нет"
          hint="Добавьте уборку, мусор, полив цветов — и назначьте на того, кто делает"
        />
      ) : (
        visible.map((chore) => {
          const st = subtaskStats(chore.id)
          const photos = photoCount(chore.id)
          return (
            <SwipeRow
              key={chore.id}
              leading={{
                icon: chore.done_at ? 'repeat' : 'check',
                label: chore.done_at ? 'Вернуть' : 'Готово',
                tone: 'ok',
                onAction: () =>
                  void (chore.done_at ? reopenChore(chore, ctx) : completeChore(chore, ctx)),
              }}
              trailing={
                isRestricted
                  ? undefined
                  : {
                      icon: 'trash',
                      label: 'Удалить',
                      tone: 'danger',
                      onAction: () => void deleteChore(chore.id, ctx),
                    }
              }
            >
              <div
                className={`item ${chore.done_at ? 'done' : ''} ${
                  !chore.done_at && isOverdue(chore.next_due_at) ? 'stale' : ''
                }`}
              >
                <button
                  className={`check ${chore.done_at ? 'on' : ''}`}
                  aria-label="Отметить выполненной"
                  onClick={() => {
                    haptic(chore.done_at ? 'light' : 'success')
                    void (chore.done_at ? reopenChore(chore, ctx) : completeChore(chore, ctx))
                  }}
                >
                  <Icon name="check" size={16} />
                </button>
              <div className="grow" onClick={() => setEditing(chore)} role="button">
                <div className="item-title">{chore.title}</div>
                <div className="muted tiny">
                  {RECURRENCE_LABELS[chore.recurrence]} · {nameOf(chore.assignee_id)}
                  {chore.next_due_at && !chore.done_at && (
                    <>
                      {' · '}
                      <span className={isOverdue(chore.next_due_at) ? 'badge danger' : ''}>
                        до {fmtDate(chore.next_due_at)}
                      </span>
                    </>
                  )}
                  {chore.last_done_at && <> · выполнена {fmtDate(chore.last_done_at)}</>}
                </div>
                {(st.total > 0 || photos > 0) && (
                  <div className="row wrap" style={{ marginTop: 4, gap: 6 }}>
                    {st.total > 0 && (
                      <span className="badge">
                        <Icon name="check" size={12} />
                        {st.done}/{st.total}
                      </span>
                    )}
                    {photos > 0 && (
                      <span className="badge">
                        <Icon name="image" size={12} />
                        {photos}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            </SwipeRow>
          )
        })
      )}

      {history.length > 0 && (
        <>
          <div className="section-title">История выполнения</div>
          {history.map((c) => (
            <div key={c.id} className="row-between small" style={{ padding: '7px 2px' }}>
              <span>{c.title}</span>
              <span className="muted tiny">{fmtDateTime(c.last_done_at)}</span>
            </div>
          ))}
        </>
      )}

      <button className="fab" onClick={() => setAdding(true)} aria-label="Добавить задачу">
        <Icon name="plus" size={26} />
      </button>

      <Sheet open={adding} title="Новая задача" onClose={() => setAdding(false)}>
        <ChoreForm onClose={() => setAdding(false)} />
      </Sheet>

      <Sheet open={Boolean(editing)} title="Задача" onClose={() => setEditing(null)}>
        {editing && (
          <>
            <ChoreForm chore={editing} onClose={() => setEditing(null)} />
            <SubtaskEditor choreId={editing.id} />
            <div className="hr" />
            <PhotoStrip entityType="chore" entityId={editing.id} />
            {!isRestricted && (
              <button
                className="btn btn-danger btn-block"
                style={{ marginTop: 14 }}
                onClick={() => {
                  setConfirm(editing)
                  setEditing(null)
                }}
              >
                Удалить задачу
              </button>
            )}
          </>
        )}
      </Sheet>

      <Confirm
        open={Boolean(confirm)}
        title="Удалить задачу?"
        message={`«${confirm?.title ?? ''}», её подзадачи и фото будут удалены у всех участников.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void deleteChore(confirm.id, ctx)}
      />
    </div>
  )
}

function SubtaskEditor({ choreId }: { choreId?: string }) {
  const { data, ctx } = useApp()
  const [text, setText] = useState('')
  if (!ctx) return null
  const existing = choreId
    ? data.chore_subtasks
        .filter((s) => s.chore_id === choreId)
        .sort((a, b) => a.position - b.position)
    : []

  const add = async () => {
    const t = text.trim()
    if (!t || !choreId) return
    await addSubtask(choreId, t, ctx)
    setText('')
  }

  return (
    <div style={{ marginTop: 14 }}>
      <div className="small muted" style={{ marginBottom: 4 }}>
        Чек-лист (подпункты)
      </div>
      {existing.map((s) => (
        <div key={s.id} className={`subtask ${s.done ? 'done' : ''}`}>
          <button
            className={`check ${s.done ? 'on' : ''}`}
            style={{ width: 22, height: 22, fontSize: '0.75rem', borderRadius: 7 }}
            aria-label="Отметить подпункт"
            onClick={() => void toggleSubtask(s, ctx)}
          >
            <Icon name="check" size={13} />
          </button>
          <span className="grow subtask-title small">{s.title}</span>
          <button
            className="icon-btn"
            style={{ width: 34, height: 34 }}
            aria-label="Удалить подпункт"
            onClick={() => void deleteSubtask(s.id, ctx)}
          >
            <Icon name="x" size={17} />
          </button>
        </div>
      ))}
      <form
        className="row"
        style={{ marginTop: 8 }}
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <input
          className="input grow"
          value={text}
          placeholder="Например: купить средство"
          onChange={(e) => setText(e.target.value)}
        />
        <button className="icon-btn accent" type="submit" disabled={!text.trim()} aria-label="Добавить подпункт">
          <Icon name="plus" size={20} />
        </button>
      </form>
    </div>
  )
}

function ChoreForm({ chore, onClose }: { chore?: Chore; onClose: () => void }) {
  const { ctx, members } = useApp()
  const [title, setTitle] = useState(chore?.title ?? '')
  const [assignee, setAssignee] = useState<string | null>(chore?.assignee_id ?? ctx?.userId ?? null)
  const [recurrence, setRecurrence] = useState<Recurrence>(chore?.recurrence ?? 'weekly')
  const [due, setDue] = useState<string>(chore?.next_due_at ? chore.next_due_at.slice(0, 10) : toDateInput())
  // Подзадачи новой задачи: добавляем после создания
  const [draftSubtasks, setDraftSubtasks] = useState<string[]>([])
  const [draftText, setDraftText] = useState('')

  const save = async () => {
    if (!ctx || !title.trim()) return
    const nextDueAt = due ? new Date(`${due}T09:00:00`).toISOString() : null
    if (chore) {
      await updateChore(
        chore,
        {
          title: title.trim(),
          assignee_id: assignee,
          recurrence,
          next_due_at: nextDueAt,
        },
        ctx,
      )
    } else {
      const id = await createChore(
        { title: title.trim(), assigneeId: assignee, recurrence, nextDueAt: nextDueAt ?? nowIso() },
        ctx,
      )
      for (const sub of draftSubtasks) {
        await addSubtask(id, sub, ctx)
      }
    }
    onClose()
  }

  return (
    <>
      <Field label="Что сделать">
        <input
          className="input"
          autoFocus
          value={title}
          placeholder="Например: вынести мусор"
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field label="Кто делает">
        <select className="select" value={assignee ?? ''} onChange={(e) => setAssignee(e.target.value || null)}>
          <option value="">Не назначено</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.display_name}
              {m.user_id === ctx?.userId ? ' (вы)' : ''}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid-2">
        <Field label="Повтор">
          <select
            className="select"
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value as Recurrence)}
          >
            {(Object.keys(RECURRENCE_LABELS) as Recurrence[]).map((r) => (
              <option key={r} value={r}>
                {RECURRENCE_LABELS[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Ближайший срок">
          <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      </div>

      {!chore && (
        <div style={{ marginBottom: 12 }}>
          <div className="small muted" style={{ marginBottom: 4 }}>
            Чек-лист (подпункты)
          </div>
          {draftSubtasks.map((t, i) => (
            <div key={i} className="subtask">
              <span className="grow small">{t}</span>
              <button
                className="icon-btn"
                style={{ width: 34, height: 34 }}
                aria-label="Удалить подпункт"
                onClick={() => setDraftSubtasks(draftSubtasks.filter((_, idx) => idx !== i))}
              >
                <Icon name="x" size={17} />
              </button>
            </div>
          ))}
          <form
            className="row"
            style={{ marginTop: 8 }}
            onSubmit={(e) => {
              e.preventDefault()
              const t = draftText.trim()
              if (!t) return
              setDraftSubtasks([...draftSubtasks, t])
              setDraftText('')
            }}
          >
            <input
              className="input grow"
              value={draftText}
              placeholder="Например: купить средство"
              onChange={(e) => setDraftText(e.target.value)}
            />
            <button className="icon-btn accent" type="submit" disabled={!draftText.trim()} aria-label="Добавить подпункт">
              <Icon name="plus" size={20} />
            </button>
          </form>
        </div>
      )}

      <button className="btn btn-primary btn-block" disabled={!title.trim()} onClick={() => void save()}>
        {chore ? 'Сохранить' : 'Добавить задачу'}
      </button>
      {chore && chore.recurrence !== 'none' && (
        <p className="muted tiny" style={{ marginTop: 10 }}>
          После отметки «выполнено» срок сдвинется на следующий цикл, а чек-лист сбросится.
        </p>
      )}
    </>
  )
}