import { useRef, useState } from 'react'
import { useApp } from '../store/AppContext'
import { useToast } from './Toast'
import { Icon } from './Icon'
import { addPhoto, deletePhoto, usePhotoUrl } from '../lib/photos'
import type { Attachment, AttachmentEntity } from '../types'

function PhotoThumb({
  att,
  onOpen,
  onDelete,
}: {
  att: Attachment
  onOpen: () => void
  onDelete: () => void
}) {
  const url = usePhotoUrl(att)
  return (
    <div className="photo-thumb" onClick={onOpen} role="button" aria-label={att.name}>
      {url ? <img src={url} alt={att.name} loading="lazy" /> : <div className="empty tiny" style={{ padding: 8 }}>…</div>}
      <button
        className="photo-del"
        aria-label="Удалить фото"
        onClick={(e) => {
          e.stopPropagation()
          onDelete()
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  )
}

function PhotoViewer({ att, onClose }: { att: Attachment; onClose: () => void }) {
  const url = usePhotoUrl(att)
  return (
    <div
      className="photo-viewer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {url ? <img src={url} alt={att.name} /> : <div style={{ color: '#fff' }}>Загрузка…</div>}
    </div>
  )
}

/** Галерея фото для задачи (или другой сущности): добавление, просмотр, удаление */
export function PhotoStrip({ entityType, entityId }: { entityType: AttachmentEntity; entityId: string }) {
  const { data, ctx } = useApp()
  const toast = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [viewing, setViewing] = useState<Attachment | null>(null)

  const photos = data.attachments
    .filter((a) => a.entity_type === entityType && a.entity_id === entityId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))

  if (!ctx) return null

  const onFiles = async (files: FileList | null) => {
    if (!files || !files.length) return
    setBusy(true)
    try {
      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) continue
        await addPhoto(entityType, entityId, file, ctx)
      }
      toast({ message: 'Фото добавлено', kind: 'success' })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Не удалось добавить фото', kind: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ marginTop: 4 }}>
      <div className="row-between">
        <span className="small muted">Фото ({photos.length})</span>
        <button className="btn btn-sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          <Icon name="image" size={16} />
          {busy ? 'Обработка…' : 'Добавить'}
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void onFiles(e.target.files)
          e.target.value = ''
        }}
      />
      {photos.length > 0 && (
        <div className="photo-strip">
          {photos.map((att) => (
            <PhotoThumb
              key={att.id}
              att={att}
              onOpen={() => setViewing(att)}
              onDelete={() => void deletePhoto(att, ctx)}
            />
          ))}
        </div>
      )}
      <p className="muted tiny" style={{ marginTop: 6 }}>
        Фото сжимаются и сохраняются офлайн; при появлении сети загрузятся в Supabase.
      </p>
      {viewing && <PhotoViewer att={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}