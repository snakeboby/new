import { useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Empty } from '../components/ui'
import { useToast } from '../components/Toast'
import { Icon, type IconName } from '../components/Icon'
import { clearActivity } from '../store/actions'
import { fmtDateTime, fmtRelative } from '../lib/utils'
import type { ActivityLogEntry } from '../types'

const ACTION_ICON: Record<string, IconName> = {
  create: 'plus',
  delete: 'trash',
  complete: 'checkCircle',
  check: 'cart',
  uncheck: 'circle',
  duplicate: 'repeat',
  clear: 'x',
}

export function History() {
  const { data, ctx } = useApp()
  const toast = useToast()
  const [confirm, setConfirm] = useState(false)

  const entries = useMemo(
    () => [...data.activity_log].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300),
    [data.activity_log],
  )

  if (!ctx) return null

  return (
    <div>
      <div className="banner">
        Здесь видно, кто и что менял: покупки, задачи, события, заметки. История синхронизируется между
        участниками семьи.
      </div>

      {entries.length === 0 ? (
        <Empty icon="history" title="История пуста" hint="Действия участников появятся здесь" />
      ) : (
        <div style={{ marginTop: 12 }}>
          {entries.map((e) => (
            <HistoryRow key={e.id} entry={e} />
          ))}
        </div>
      )}

      {entries.length > 0 && (
        <button className="btn btn-danger btn-block" style={{ marginTop: 14 }} onClick={() => setConfirm(true)}>
          Очистить историю
        </button>
      )}

      <Confirm
        open={confirm}
        title="Очистить историю?"
        message="Все записи истории изменений будут удалены у всех участников семьи."
        confirmLabel="Очистить"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          void clearActivity(ctx)
          toast({ message: 'История очищена', kind: 'success' })
        }}
      />
    </div>
  )
}

function HistoryRow({ entry }: { entry: ActivityLogEntry }) {
  const initial = (entry.user_name || '?').slice(0, 1).toUpperCase()
  return (
    <div className="history-row">
      <div className="history-avatar" aria-hidden>
        {initial}
      </div>
      <div className="grow">
        <div className="small row" style={{ gap: 6, alignItems: 'flex-start' }}>
          <Icon
            name={ACTION_ICON[entry.action] ?? 'info'}
            size={15}
            className="muted"
            style={{ marginTop: 2, flexShrink: 0 }}
          />
          <span>{entry.summary}</span>
        </div>
        <div className="muted tiny">
          {entry.user_name} · {fmtDateTime(entry.created_at)} ({fmtRelative(entry.created_at)})
        </div>
      </div>
    </div>
  )
}