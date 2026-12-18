import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import * as db from '../db/indexeddb'
import { syncEngine, type SyncState } from '../sync/engine'
import { supabase } from '../lib/supabase'
import { fetchHousehold, fetchMembers, signInAnonymously, signOut } from '../lib/api'
import { flushPendingPhotos } from '../lib/photos'
import type {
  ActivityLogEntry,
  Attachment,
  CalendarEvent,
  Chore,
  ChoreSubtask,
  GuestInvite,
  Household,
  InventoryItem,
  MaintenanceItem,
  Member,
  NetworkCheck,
  NetworkDevice,
  Note,
  Role,
  ShoppingItem,
  ShoppingList,
  SpeedTest,
} from '../types'
import type { Ctx } from './actions'

export interface DataState {
  shopping_lists: ShoppingList[]
  shopping_items: ShoppingItem[]
  chores: Chore[]
  chore_subtasks: ChoreSubtask[]
  events: CalendarEvent[]
  attachments: Attachment[]
  activity_log: ActivityLogEntry[]
  notes: Note[]
  network_devices: NetworkDevice[]
  network_checks: NetworkCheck[]
  inventory: InventoryItem[]
  maintenance: MaintenanceItem[]
  speed_tests: SpeedTest[]
  guest_invites: GuestInvite[]
}

export type Theme = 'light' | 'dark' | 'system'

export interface AppState {
  booting: boolean
  ready: boolean
  userId: string | null
  household: Household | null
  members: Member[]
  data: DataState
  sync: SyncState
  theme: Theme
  error: string | null
  /** Сколько раз приходили изменения от других участников с последнего просмотра */
  remoteUpdates: number
}

interface AppContextValue extends AppState {
  ctx: Ctx | null
  /** Роль текущего пользователя в семье */
  myRole: Role | null
  /** Ребёнок или гость: нельзя удалять чужое и управлять семьёй */
  isRestricted: boolean
  refresh: () => Promise<void>
  reloadMembers: () => Promise<void>
  setHousehold: (hh: Household | null) => Promise<void>
  setTheme: (theme: Theme) => Promise<void>
  signIn: () => Promise<void>
  signOutUser: () => Promise<void>
  reloadHousehold: () => Promise<void>
  setError: (message: string | null) => void
  dismissRemoteUpdates: () => void
}

const EMPTY_DATA: DataState = {
  shopping_lists: [],
  shopping_items: [],
  chores: [],
  chore_subtasks: [],
  events: [],
  attachments: [],
  activity_log: [],
  notes: [],
  network_devices: [],
  network_checks: [],
  inventory: [],
  maintenance: [],
  speed_tests: [],
  guest_invites: [],
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>({
    booting: true,
    ready: false,
    userId: null,
    household: null,
    members: [],
    data: EMPTY_DATA,
    sync: syncEngine.getState(),
    theme: 'system',
    error: null,
    remoteUpdates: 0,
  })
  const [revision, setRevision] = useState(0)
  const householdRef = useRef<Household | null>(null)
  const userRef = useRef<string | null>(null)

  const patch = useCallback((p: Partial<AppState>) => setState((s) => ({ ...s, ...p })), [])

  /* ---------- загрузка кэша из IndexedDB ---------- */

  const loadCache = useCallback(async () => {
    const [
      shopping_lists,
      shopping_items,
      chores,
      chore_subtasks,
      events,
      attachments,
      activity_log,
      notes,
      network_devices,
      network_checks,
      inventory,
      maintenance,
      speed_tests,
      guest_invites,
    ] = await Promise.all([
      db.getAll<ShoppingList>('shopping_lists'),
      db.getAll<ShoppingItem>('shopping_items'),
      db.getAll<Chore>('chores'),
      db.getAll<ChoreSubtask>('chore_subtasks'),
      db.getAll<CalendarEvent>('events'),
      db.getAll<Attachment>('attachments'),
      db.getAll<ActivityLogEntry>('activity_log'),
      db.getAll<Note>('notes'),
      db.getAll<NetworkDevice>('network_devices'),
      db.getAll<NetworkCheck>('network_checks'),
      db.getAll<InventoryItem>('inventory'),
      db.getAll<MaintenanceItem>('maintenance'),
      db.getAll<SpeedTest>('speed_tests'),
      db.getAll<GuestInvite>('guest_invites'),
    ])
    setState((s) => ({
      ...s,
      data: {
        shopping_lists,
        shopping_items,
        chores,
        chore_subtasks,
        events,
        attachments,
        activity_log,
        notes,
        network_devices,
        network_checks,
        inventory,
        maintenance,
        speed_tests,
        guest_invites,
      },
    }))
  }, [])

  const refresh = useCallback(async () => {
    setRevision((r) => r + 1)
    await loadCache()
  }, [loadCache])

  /* ---------- тема ---------- */

  useEffect(() => {
    void (async () => {
      const theme = await db.metaGet<Theme>('theme', 'system')
      setState((s) => ({ ...s, theme }))
    })()
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const apply = () => {
      const dark =
        state.theme === 'dark' ||
        (state.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      root.classList.toggle('dark', dark)
      root.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    if (state.theme === 'system') {
      mq.addEventListener('change', apply)
      return () => mq.removeEventListener('change', apply)
    }
  }, [state.theme])

  const setTheme = useCallback(
    async (theme: Theme) => {
      await db.metaSet('theme', theme)
      patch({ theme })
    },
    [patch],
  )

  /* ---------- участники ---------- */

  const reloadMembers = useCallback(async () => {
    const hh = householdRef.current
    if (!hh || hh.id === 'local-only') return
    if (!navigator.onLine) return
    try {
      const members = await fetchMembers(hh.id)
      await db.clearTable('members')
      await db.putRows('members', members as unknown as Array<Record<string, unknown>>)
      patch({ members })
    } catch (e) {
      patch({ error: e instanceof Error ? e.message : 'Не удалось загрузить участников' })
    }
  }, [patch])

  /* ---------- привязка household ---------- */

  const setHousehold = useCallback(
    async (hh: Household | null) => {
      if (hh) {
        householdRef.current = hh
        await db.metaSet('activeHousehold', hh)
        await db.metaSet('activeHouseholdId', hh.id)
        patch({ household: hh })
        await loadCache()
        const cachedMembers = await db.getAll<Member>('members')
        patch({ members: cachedMembers })
        await syncEngine.start(hh.id)
        await reloadMembers()
      } else {
        householdRef.current = null
        await db.metaSet('activeHousehold', null)
        await db.metaSet('activeHouseholdId', null)
        await db.clearTable('members')
        await syncEngine.stop()
        await syncEngine.clearLocalData()
        patch({ household: null, members: [], data: EMPTY_DATA })
      }
    },
    [loadCache, patch, reloadMembers],
  )

  const reloadHousehold = useCallback(async () => {
    const hh = householdRef.current
    if (!hh) return
    try {
      const fresh = await fetchHousehold(hh.id)
      if (fresh) {
        householdRef.current = fresh
        patch({ household: fresh })
      }
    } catch {
      /* не критично */
    }
  }, [patch])

  /* ---------- boot ---------- */

  useEffect(() => {
    let mounted = true
    void (async () => {
      await loadCache()
      // Сохранённый household позволяет открыть приложение офлайн (без сети)
      const savedHousehold = await db.metaGet<Household | null>('activeHousehold', null)
      const cachedMembers = await db.getAll<Member>('members')
      if (mounted && cachedMembers.length) patch({ members: cachedMembers })

      if (!supabase) {
        if (savedHousehold && mounted) await setHousehold(savedHousehold)
        if (mounted) patch({ booting: false, ready: Boolean(savedHousehold) })
        return
      }

      const { data: sessionData } = await supabase.auth.getSession()
      const user = sessionData.session?.user ?? null
      if (mounted) {
        userRef.current = user?.id ?? null
        patch({ userId: user?.id ?? null })
      }

      if (savedHousehold && (user || savedHousehold.id === 'local-only')) {
        if (mounted) await setHousehold(savedHousehold)
        // Обновляем данные семьи с сервера, если он доступен (офлайн — остаёмся на кэше)
        if (savedHousehold.id !== 'local-only' && navigator.onLine) {
          try {
            const fresh = await fetchHousehold(savedHousehold.id)
            if (fresh && mounted) {
              householdRef.current = fresh
              await db.metaSet('activeHousehold', fresh)
              patch({ household: fresh })
            }
          } catch {
            /* офлайн: используем сохранённый household */
          }
        }
      }
      if (mounted) patch({ booting: false })
    })()

    const sub = supabase?.auth.onAuthStateChange((_event, session) => {
      const id = session?.user?.id ?? null
      userRef.current = id
      patch({ userId: id })
      if (!id) void setHousehold(null)
    })

    return () => {
      mounted = false
      sub?.data.subscription.unsubscribe()
    }
  }, [loadCache, patch, setHousehold])

  /* ---------- sync state + автообновление UI ---------- */

  useEffect(() => {
    const unsubSync = syncEngine.subscribe((sync) => {
      patch({ sync })
      // после успешной синхронизации досылаем отложенные фото
      if (sync.status === 'online') void flushPendingPhotos()
    })
    const unsubRemote = syncEngine.onRemote(() => {
      setState((s) => ({ ...s, remoteUpdates: s.remoteUpdates + 1 }))
      void loadCache()
    })
    const onOnline = () => void flushPendingPhotos()
    window.addEventListener('online', onOnline)
    void flushPendingPhotos()
    return () => {
      unsubSync()
      unsubRemote()
      window.removeEventListener('online', onOnline)
    }
  }, [loadCache, patch])

  // обновление данных после локальных изменений (revision)
  useEffect(() => {
    void loadCache()
  }, [revision, loadCache])

  const signIn = useCallback(async () => {
    const res = await signInAnonymously()
    if (!res.ok) patch({ error: res.error ?? null })
  }, [patch])

  const signOutUser = useCallback(async () => {
    await signOut()
    await setHousehold(null)
  }, [setHousehold])

  const ctx = useMemo<Ctx | null>(() => {
    const hh = state.household
    // локальный режим (без Supabase): id участника фиксированный
    const uid = state.userId ?? (hh?.id === 'local-only' ? 'local' : null)
    if (!hh || !uid) return null
    return { householdId: hh.id, userId: uid, refresh }
  }, [state.household, state.userId, refresh])

  const myRole = useMemo<Role | null>(() => {
    const hh = state.household
    if (!hh) return null
    if (hh.id === 'local-only') return 'owner'
    const me = state.members.find((m) => m.user_id === state.userId)
    return me?.role ?? 'member'
  }, [state.household, state.members, state.userId])

  const isRestricted = myRole === 'child' || myRole === 'guest'

  const dismissRemoteUpdates = useCallback(() => {
    syncEngine.acknowledgeRemote()
    patch({ remoteUpdates: 0 })
  }, [patch])

  const value = useMemo<AppContextValue>(
    () => ({
      ...state,
      ctx,
      myRole,
      isRestricted,
      refresh,
      reloadMembers,
      setHousehold,
      setTheme,
      signIn,
      signOutUser,
      reloadHousehold,
      setError: (message) => patch({ error: message }),
      dismissRemoteUpdates,
    }),
    [
      state,
      ctx,
      myRole,
      isRestricted,
      refresh,
      reloadMembers,
      setHousehold,
      setTheme,
      signIn,
      signOutUser,
      reloadHousehold,
      patch,
      dismissRemoteUpdates,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp должен вызываться внутри AppProvider')
  return value
}