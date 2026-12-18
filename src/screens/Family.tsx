import { useMemo, useState } from 'react'
import { useApp } from '../store/AppContext'
import { Confirm, Field, Sheet } from '../components/ui'
import { useCopy, useToast } from '../components/Toast'
import { Icon } from '../components/Icon'
import { QrImage } from '../components/QrImage'
import { leaveHousehold, updateMemberName, updateMemberRole } from '../lib/api'
import { createGuestInvite, deleteGuestInvite, regenerateInviteCode } from '../store/actions'
import { isSupabaseConfigured } from '../lib/supabase'
import { fmtDateTime } from '../lib/utils'
import type { Role } from '../types'

const ROLE_LABEL: Record<Role, string> = {
  owner: 'владелец',
  member: 'участник',
  child: 'ребёнок',
  guest: 'гость',
}

function appBase(): string {
  return `${window.location.origin}${window.location.pathname}`
}

export function Family() {
  const { household, members, userId, ctx, myRole, reloadMembers, setHousehold, data } = useApp()
  const toast = useToast()
  const copy = useCopy()
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [qr, setQr] = useState<{ title: string; text: string; caption: string } | null>(null)

  const invites = useMemo(
    () =>
      [...data.guest_invites]
        .filter((g) => Date.parse(g.expires_at) > Date.now())
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [data.guest_invites],
  )

  if (!household) return null
  const isLocal = household.id === 'local-only'
  const myMember = members.find((m) => m.user_id === userId)
  const isOwner = myRole === 'owner'

  const inviteUrl = `${appBase()}?join=${household.invite_code}`

  const makeGuest = async () => {
    if (!ctx) return
    setBusy(true)
    try {
      const inv = await createGuestInvite(ctx, 24)
      toast({ message: 'Гостевой доступ создан на 24 часа', kind: 'success' })
      setQr({
        title: 'Гостевой доступ',
        text: `${appBase()}?guest=${inv.code}`,
        caption: `Код: ${inv.code}\nДействует до ${fmtDateTime(inv.expires_at)}`,
      })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Ошибка', kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const changeRole = async (memberId: string, role: 'member' | 'child' | 'owner') => {
    try {
      await updateMemberRole(memberId, role)
      await reloadMembers()
      toast({ message: 'Роль изменена', kind: 'success' })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Ошибка', kind: 'error' })
    }
  }

  return (
    <div>
      <div className="card">
        <div className="row-between">
          <div className="row" style={{ gap: 12 }}>
            <span className="icon-circle">
              <Icon name="home" size={22} />
            </span>
            <div>
              <div className="bold" style={{ fontSize: '1.1875rem' }}>
                {household.name}
              </div>
              <div className="muted small">Участников: {members.length}</div>
            </div>
          </div>
          {isOwner && !isLocal && <span className="badge ok">владелец</span>}
        </div>
      </div>

      {!isLocal && (
        <div className="card">
          <div className="section-title" style={{ marginTop: 0 }}>
            Код приглашения
          </div>
          <div className="code-box">
            {household.invite_code}
            <button
              className="icon-btn bordered"
              onClick={() => void copy(household.invite_code, 'Код скопирован')}
              aria-label="Скопировать код"
            >
              <Icon name="copy" size={18} />
            </button>
          </div>
          <p className="muted tiny" style={{ marginTop: 8 }}>
            Передайте код — или покажите QR: человек откроет ссылку, введёт имя и сразу попадёт в семью.
          </p>
          <div className="grid-2" style={{ marginTop: 10 }}>
            <button
              className="btn"
              onClick={() =>
                setQr({
                  title: 'Приглашение в семью',
                  text: inviteUrl,
                  caption: `Код: ${household.invite_code}`,
                })
              }
            >
              <Icon name="qr" size={18} />
              QR-код
            </button>
            <button
              className="btn"
              disabled={busy || !isOwner}
              onClick={async () => {
                if (!ctx) return
                setBusy(true)
                try {
                  const code = await regenerateInviteCode(ctx)
                  toast({ message: `Новый код: ${code}`, kind: 'success' })
                } catch (e) {
                  toast({ message: e instanceof Error ? e.message : 'Ошибка', kind: 'error' })
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Icon name="refresh" size={18} />
              Обновить код
            </button>
          </div>
        </div>
      )}

      <div className="section-title">Участники</div>
      {members.length === 0 ? (
        <div className="banner">
          Участники загружаются… Если вы офлайн, список появится после синхронизации.
        </div>
      ) : (
        members.map((m) => (
          <div key={m.id} className="item">
            <span className="item-icon">
              <Icon name={m.user_id === userId ? 'star' : 'users'} size={18} />
            </span>
            <div className="grow">
              <div className="item-title">
                {m.display_name}
                {m.user_id === userId ? ' (вы)' : ''}
              </div>
              <div className="muted tiny">
                {ROLE_LABEL[m.role] ?? 'участник'}
                {m.role === 'guest' && m.expires_at ? ` · до ${fmtDateTime(m.expires_at)}` : ''}
              </div>
            </div>
            {isOwner && !isLocal && m.user_id !== userId && m.role !== 'guest' && (
              <select
                className="select role-select"
                value={m.role}
                aria-label="Роль участника"
                onChange={(e) => void changeRole(m.id, e.target.value as 'member' | 'child' | 'owner')}
              >
                <option value="member">участник</option>
                <option value="child">ребёнок</option>
                <option value="owner">владелец</option>
              </select>
            )}
            {m.user_id === userId && (
              <button className="icon-btn" aria-label="Изменить имя" onClick={() => setName(m.display_name)}>
                <Icon name="edit" size={18} />
              </button>
            )}
          </div>
        ))
      )}

      {name && (
        <div className="card" style={{ marginTop: 10 }}>
          <Field label="Ваше имя">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <button
            className="btn btn-primary btn-block"
            disabled={busy || !name.trim()}
            onClick={async () => {
              if (!myMember) return
              setBusy(true)
              try {
                await updateMemberName(myMember.id, name.trim())
                await reloadMembers()
                setName('')
                toast({ message: 'Имя обновлено', kind: 'success' })
              } catch (e) {
                toast({ message: e instanceof Error ? e.message : 'Ошибка', kind: 'error' })
              } finally {
                setBusy(false)
              }
            }}
          >
            Сохранить имя
          </button>
        </div>
      )}

      {!isLocal && (
        <>
          <div className="section-title">Гость на 24 часа</div>
          <div className="card">
            <p className="muted small" style={{ marginTop: 0 }}>
              Временный доступ для няни, соседа или мастера: гость видит списки и задачи, но не может
              удалять чужое и управлять семьёй. Доступ закончится сам через 24 часа.
            </p>
            <button className="btn btn-primary btn-block" disabled={busy} onClick={() => void makeGuest()}>
              <Icon name="gift" size={18} />
              Создать гостевой доступ
            </button>
            {invites.map((g) => {
              const url = `${appBase()}?guest=${g.code}`
              return (
                <div key={g.id} className="item" style={{ marginTop: 10 }}>
                  <span className="item-icon">
                    <Icon name="clock" size={18} />
                  </span>
                  <div className="grow">
                    <div className="bold mono">{g.code}</div>
                    <div className="muted tiny">до {fmtDateTime(g.expires_at)}</div>
                  </div>
                  <button
                    className="icon-btn"
                    aria-label="Показать QR"
                    onClick={() => setQr({ title: 'Гостевой доступ', text: url, caption: `Код: ${g.code}` })}
                  >
                    <Icon name="qr" size={19} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="Скопировать ссылку"
                    onClick={() => void copy(url, 'Ссылка скопирована')}
                  >
                    <Icon name="copy" size={18} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="Удалить приглашение"
                    onClick={() => ctx && void deleteGuestInvite(g.id, ctx)}
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              )
            })}
          </div>
        </>
      )}

      {!isSupabaseConfigured && (
        <div className="banner" style={{ marginTop: 12 }}>
          Сейчас включён локальный режим: синхронизации нет, код приглашения недоступен.
        </div>
      )}

      {isSupabaseConfigured && (
        <button
          className="btn btn-danger btn-block"
          style={{ marginTop: 16 }}
          onClick={() => setConfirmLeave(true)}
        >
          <Icon name="logout" size={18} />
          Покинуть семью
        </button>
      )}

      <Sheet open={Boolean(qr)} title={qr?.title ?? ''} onClose={() => setQr(null)}>
        {qr && (
          <>
            <div className="qr-box">
              <QrImage text={qr.text} />
            </div>
            <p className="muted small" style={{ whiteSpace: 'pre-wrap', marginTop: 10 }}>
              {qr.caption}
            </p>
            <button className="btn btn-block" onClick={() => void copy(qr.text, 'Ссылка скопирована')}>
              <Icon name="copy" size={18} />
              Скопировать ссылку
            </button>
          </>
        )}
      </Sheet>

      <Confirm
        open={confirmLeave}
        title="Покинуть семью?"
        message="Вы перестанете получать изменения семьи. Данные останутся в Supabase — вернуться можно по коду приглашения."
        confirmLabel="Покинуть"
        onCancel={() => setConfirmLeave(false)}
        onConfirm={() =>
          void (async () => {
            try {
              await leaveHousehold(household.id)
              await setHousehold(null)
            } catch (e) {
              toast({ message: e instanceof Error ? e.message : 'Ошибка', kind: 'error' })
            }
          })()
        }
      />
    </div>
  )
}