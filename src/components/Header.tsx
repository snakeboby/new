import { useState } from 'react'
import { useApp } from '../store/AppContext'
import { syncEngine } from '../sync/engine'
import { Sheet } from './ui'
import { GlobalSearch } from './GlobalSearch'
import { Icon } from './Icon'
import { fmtRelative } from '../lib/utils'
import type { Screen } from '../App'

export function Header({
  title,
  onNavigate,
  onOpenHistory,
  onBack,
}: {
  title: string
  onNavigate: (s: Screen) => void
  onOpenHistory: () => void
  onBack?: () => void
}) {
  const { sync, data, remoteUpdates, dismissRemoteUpdates } = useApp()
  const [open, setOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  const lastSync = data.activity_log.length
    ? [...data.activity_log].sort((a, b) => b.created_at.localeCompare(a.created_at))[0].created_at
    : null

  const statusLabel =
    sync.status === 'online'
      ? 'Синхронно'
      : sync.status === 'syncing'
        ? 'Обмен…'
        : sync.status === 'offline'
          ? 'Офлайн'
          : sync.status === 'error'
            ? 'Ошибка'
            : 'Локально'

  return (
    <header className="app-header">
      {onBack && (
        <button className="icon-btn" aria-label="Назад" onClick={onBack}>
          <Icon name="chevronLeft" size={24} />
        </button>
      )}
      <h1>{title}</h1>

      {remoteUpdates > 0 && (
        <button
          className="remote-badge"
          title="Были изменения от других участников"
          onClick={() => {
            dismissRemoteUpdates()
            onOpenHistory()
          }}
        >
          <Icon name="bell" size={15} />
          {remoteUpdates}
        </button>
      )}

      <button className="icon-btn" aria-label="Поиск" onClick={() => setSearchOpen(true)}>
        <Icon name="search" size={22} />
      </button>

      <button
        className="sync-pill"
        data-status={sync.status}
        onClick={() => setOpen(true)}
        aria-label="Статус синхронизации"
      >
        <span className="sync-dot" />
        <span className="sync-label">{statusLabel}</span>
        {sync.pending > 0 && <b>· {sync.pending}</b>}
      </button>

      <button className="icon-btn" aria-label="Семья" onClick={() => onNavigate('family')}>
        <Icon name="users" size={22} />
      </button>

      <Sheet open={open} title="Синхронизация" onClose={() => setOpen(false)}>
        <div className="row-between" style={{ marginBottom: 10 }}>
          <span className="muted">Статус</span>
          <span className="bold">
            {sync.status === 'online' && 'В сети · всё синхронизировано'}
            {sync.status === 'syncing' && 'Идёт обмен…'}
            {sync.status === 'offline' && 'Нет сети · изменения в очереди'}
            {sync.status === 'error' && 'Ошибка синхронизации'}
            {sync.status === 'local-only' && 'Локальный режим'}
          </span>
        </div>
        <div className="row-between" style={{ marginBottom: 10 }}>
          <span className="muted">В очереди на отправку</span>
          <span className="bold">{sync.pending}</span>
        </div>
        <div className="row-between" style={{ marginBottom: 10 }}>
          <span className="muted">Последняя активность</span>
          <span className="bold">{lastSync ? fmtRelative(lastSync) : '—'}</span>
        </div>
        {sync.error && <div className="banner danger small">{sync.error}</div>}
        <p className="muted small">
          Приложение само отправляет изменения каждую минуту и при появлении сети, а также мгновенно
          получает изменения других участников.
        </p>
        <button
          className="btn btn-primary btn-block"
          onClick={() => {
            void syncEngine.flush()
            setOpen(false)
          }}
        >
          <Icon name="refresh" size={18} />
          Синхронизировать сейчас
        </button>
        <button
          className="btn btn-block"
          style={{ marginTop: 8 }}
          onClick={() => {
            setOpen(false)
            onNavigate('family')
          }}
        >
          <Icon name="users" size={18} />
          Семья и участники
        </button>
        <button
          className="btn btn-block"
          style={{ marginTop: 8 }}
          onClick={() => {
            setOpen(false)
            onOpenHistory()
          }}
        >
          <Icon name="history" size={18} />
          История изменений
        </button>
      </Sheet>

      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} onNavigate={onNavigate} />
    </header>
  )
}