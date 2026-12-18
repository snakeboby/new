import { useEffect, useState } from 'react'
import * as db from '../db/indexeddb'
import { syncEngine } from '../sync/engine'
import { supabase } from './supabase'
import { nowIso, uid } from './utils'
import type { Attachment, AttachmentEntity } from '../types'

export interface PhotoCtx {
  householdId: string
  refresh: () => void
}

/** Сжать фото на клиенте: максимум 1600px по длинной стороне, JPEG ~0.72 */
export async function compressImage(file: File, maxSize = 1600, quality = 0.72): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2d context')
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close?.()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality),
    )
    if (!blob) throw new Error('toBlob failed')
    return blob
  } catch {
    // Некоторые браузеры не умеют createImageBitmap для HEIC/больших файлов — грузим как есть
    return file
  }
}

export async function addPhoto(
  entityType: AttachmentEntity,
  entityId: string,
  file: File,
  ctx: PhotoCtx,
): Promise<Attachment> {
  const blob = await compressImage(file)
  const id = uid()
  const att: Attachment = {
    id,
    household_id: ctx.householdId,
    entity_type: entityType,
    entity_id: entityId,
    storage_path: `${ctx.householdId}/${id}.jpg`,
    name: file.name || 'photo.jpg',
    mime: blob.type || 'image/jpeg',
    size: blob.size,
    created_at: nowIso(),
  }
  await db.blobPut(id, blob)
  await db.putRow('attachments', att)
  await syncEngine.enqueue(
    'attachments',
    id,
    'upsert',
    att as unknown as Record<string, unknown>,
    ctx.householdId,
  )
  ctx.refresh()
  void flushPendingPhotos()
  return att
}

export async function deletePhoto(att: Attachment, ctx: PhotoCtx): Promise<void> {
  await db.deleteRow('attachments', att.id)
  await syncEngine.enqueue('attachments', att.id, 'delete', null, ctx.householdId)
  await db.blobDelete(att.id)
  const uploaded = await db.metaGet<Record<string, number>>('photoUploaded', {})
  if (uploaded[att.id]) {
    delete uploaded[att.id]
    await db.metaSet('photoUploaded', uploaded)
  }
  if (supabase && navigator.onLine) {
    void supabase.storage.from('attachments').remove([att.storage_path]).catch(() => undefined)
  }
  ctx.refresh()
}

/** Удалить все фото сущности (например, при удалении задачи) */
export async function deletePhotosFor(
  entityType: AttachmentEntity,
  entityId: string,
  ctx: PhotoCtx,
): Promise<void> {
  const all = await db.getAll<Attachment>('attachments')
  for (const att of all.filter((a) => a.entity_type === entityType && a.entity_id === entityId)) {
    await deletePhoto(att, ctx)
  }
}

let flushing = false

/**
 * Досылает в Storage фото, которые не удалось загрузить (офлайн или ошибка сети).
 * Вызывается при старте, при появлении сети и после синхронизации.
 */
export async function flushPendingPhotos(): Promise<void> {
  if (!supabase || !navigator.onLine || flushing) return
  flushing = true
  try {
    const attachments = await db.getAll<Attachment>('attachments')
    const uploaded = await db.metaGet<Record<string, number>>('photoUploaded', {})
    let changed = false
    for (const att of attachments) {
      if (uploaded[att.id]) continue
      const blob = await db.blobGet(att.id)
      if (!blob) continue
      const { error } = await supabase.storage
        .from('attachments')
        .upload(att.storage_path, blob, { contentType: att.mime, upsert: true })
      if (!error) {
        uploaded[att.id] = Date.now()
        changed = true
      }
    }
    if (changed) await db.metaSet('photoUploaded', uploaded)
  } catch {
    /* повторим позже */
  } finally {
    flushing = false
  }
}

const signedCache = new Map<string, { url: string; exp: number }>()

async function getSignedPhotoUrl(storagePath: string): Promise<string | null> {
  if (!supabase || !navigator.onLine) return null
  const cached = signedCache.get(storagePath)
  if (cached && cached.exp > Date.now()) return cached.url
  try {
    const { data, error } = await supabase.storage
      .from('attachments')
      .createSignedUrl(storagePath, 3600)
    if (error || !data) return null
    signedCache.set(storagePath, { url: data.signedUrl, exp: Date.now() + 50 * 60_000 })
    return data.signedUrl
  } catch {
    return null
  }
}

/** URL фото: локальный blob (работает офлайн) или подписанная ссылка из Storage */
export function usePhotoUrl(att: Attachment | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let objectUrl: string | null = null
    if (!att) {
      setUrl(null)
      return
    }
    void (async () => {
      const blob = await db.blobGet(att.id)
      if (cancelled) return
      if (blob) {
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
        return
      }
      const remote = await getSignedPhotoUrl(att.storage_path)
      if (!cancelled) setUrl(remote)
    })()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [att?.id, att?.storage_path])

  return url
}