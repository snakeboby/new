import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useApp } from './store/AppContext'
import { Header } from './components/Header'
import { BottomNav } from './components/BottomNav'
import { Onboarding } from './screens/Onboarding'
import { Today } from './screens/Today'
import { useToast } from './components/Toast'
import { startReminders } from './lib/reminders'
import { syncEngine } from './sync/engine'
import * as db from './db/indexeddb'
import { addItem, createList, createNote } from './store/actions'
import type { ShoppingList } from './types'

// Code-splitting: главный экран «Сегодня» — в основном чанке,
// остальные экраны подгружаются по мере открытия.
const Shopping = lazy(() => import('./screens/Shopping').then((m) => ({ default: m.Shopping })))
const Chores = lazy(() => import('./screens/Chores').then((m) => ({ default: m.Chores })))
const Calendar = lazy(() => import('./screens/Calendar').then((m) => ({ default: m.Calendar })))
const More = lazy(() => import('./screens/More').then((m) => ({ default: m.More })))
const Network = lazy(() => import('./screens/Network').then((m) => ({ default: m.Network })))
const Notes = lazy(() => import('./screens/Notes').then((m) => ({ default: m.Notes })))
const Inventory = lazy(() => import('./screens/Inventory').then((m) => ({ default: m.Inventory })))
const Maintenance = lazy(() =>
  import('./screens/Maintenance').then((m) => ({ default: m.Maintenance })),
)
const Family = lazy(() => import('./screens/Family').then((m) => ({ default: m.Family })))
const Settings = lazy(() => import('./screens/Settings').then((m) => ({ default: m.Settings })))
const History = lazy(() => import('./screens/History').then((m) => ({ default: m.History })))

export type Screen =
  | 'today'
  | 'shopping'
  | 'chores'
  | 'calendar'
  | 'more'
  | 'network'
  | 'notes'
  | 'inventory'
  | 'maintenance'
  | 'family'
  | 'settings'
  | 'history'

const TITLES: Record<Screen, string> = {
  today: 'Сегодня',
  shopping: 'Покупки',
  chores: 'Задачи по дому',
  calendar: 'Календарь',
  more: 'Ещё',
  network: 'Домашняя сеть',
  notes: 'Заметки',
  inventory: 'Что есть дома',
  maintenance: 'Обслуживание дома',
  family: 'Семья',
  settings: 'Настройки',
  history: 'История изменений',
}

/** Вкладки нижней навигации: на них не показываем кнопку «назад» */
const TAB_SCREENS: Screen[] = ['today', 'shopping', 'chores', 'calendar', 'more']

interface SharedPayload {
  title: string
  text: string
  url: string
}

/** Разбор параметров PWA-шорткатов и Share Target из URL */
function readLaunchParams(): { action: string | null; shared: SharedPayload | null } {
  const params = new URLSearchParams(window.location.search)
  const action = params.get('action')
  const title = params.get('title') ?? ''
  const text = params.get('text') ?? ''
  const url = params.get('url') ?? ''
  const shared = title || text || url ? { title, text, url } : null
  return { action, shared }
}

function sharedToText(s: SharedPayload): string {
  return [s.title, s.text, s.url].filter(Boolean).join('\n').trim()
}

/** Заглушка на время подгрузки чанка экрана */
function ScreenLoader() {
  return (
    <div className="screen-loader" aria-label="Загрузка">
      <div className="spinner" />
    </div>
  )
}

export function App() {
  const { booting, ctx, sync, household, error, setError, remoteUpdates } = useApp()
  const toast = useToast()
  const [screen, setScreen] = useState<Screen>('today')
  const [shoppingAddSignal, setShoppingAddSignal] = useState(0)
  const [notesAddSignal, setNotesAddSignal] = useState(0)
  const launchHandled = useRef(false)

  // локальные напоминания (задачи, проверка сети)
  useEffect(() => startReminders(), [])

  // Предзагрузка остальных экранов в фоне, чтобы переходы были мгновенными
  useEffect(() => {
    const preload = () => {
      void import('./screens/Shopping')
      void import('./screens/Chores')
      void import('./screens/Calendar')
      void import('./screens/More')
      void import('./screens/Notes')
      void import('./screens/Inventory')
      void import('./screens/Network')
      void import('./screens/Family')
      void import('./screens/Settings')
      void import('./screens/Maintenance')
      void import('./screens/History')
    }
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
    }
    if (typeof w.requestIdleCallback === 'function') {
      w.requestIdleCallback(preload, { timeout: 4000 })
      return
    }
    const t = window.setTimeout(preload, 1500)
    return () => window.clearTimeout(t)
  }, [])

  // тост «есть изменения от других участников»
  useEffect(() => {
    if (sync.remoteChanges > 0) {
      toast({ message: 'Получены изменения от других участников', kind: 'success' })
      syncEngine.acknowledgeRemote()
    }
  }, [sync.remoteChanges, toast])

  // значок на иконке приложения (Badging API), если поддерживается
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>
      clearAppBadge?: () => Promise<void>
    }
    try {
      if (remoteUpdates > 0) void nav.setAppBadge?.(remoteUpdates)
      else void nav.clearAppBadge?.()
    } catch {
      /* не критично */
    }
  }, [remoteUpdates])

  useEffect(() => {
    if (error) {
      toast({ message: error, kind: 'error' })
      setError(null)
    }
  }, [error, setError, toast])

  // Обработка PWA-шорткатов (?action=…) и Share Target (?title=…&text=…&url=…)
  useEffect(() => {
    if (launchHandled.current || !ctx) return
    launchHandled.current = true
    const { action, shared } = readLaunchParams()

    void (async () => {
      if (action === 'new-item') {
        setScreen('shopping')
        setShoppingAddSignal((n) => n + 1)
      } else if (action === 'new-note') {
        setScreen('notes')
        setNotesAddSignal((n) => n + 1)
      } else if (action === 'calendar') {
        setScreen('calendar')
      }

      if (shared) {
        const text = sharedToText(shared)
        if (!text) return
        if (action === 'new-item') {
          // добавить как товар в первый список (или создать список)
          const lists = await db.getAll<ShoppingList>('shopping_lists')
          let target = lists[0]?.id
          if (!target) target = await createList('Из «Поделиться»', ctx)
          await addItem(target, text.slice(0, 120), 1, 'другое', ctx)
          setScreen('shopping')
          toast({ message: 'Товар добавлен из «Поделиться»', kind: 'success' })
        } else {
          const [firstLine, ...rest] = text.split('\n')
          await createNote(
            {
              title: shared.title || firstLine.slice(0, 80) || 'Из «Поделиться»',
              body: shared.title ? text : rest.join('\n'),
              folder: 'Из «Поделиться»',
              tags: ['share'],
              pinned: false,
            },
            ctx,
          )
          setScreen('notes')
          toast({ message: 'Заметка создана из «Поделиться»', kind: 'success' })
        }
      }

      if (action || shared) {
        // чистим URL, чтобы при перезагрузке не сработало повторно
        window.history.replaceState(null, '', window.location.pathname)
      }
    })()
  }, [ctx, toast])

  if (booting) {
    return (
      <div className="app" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="muted">Загрузка…</div>
      </div>
    )
  }

  if (!ctx || !household) return <Onboarding />

  const navigate = (s: Screen) => setScreen(s)
  const isTab = TAB_SCREENS.includes(screen)

  return (
    <div className="app">
      <Header
        title={TITLES[screen]}
        onNavigate={navigate}
        onOpenHistory={() => setScreen('history')}
        onBack={isTab ? undefined : () => setScreen('more')}
      />
      <main className="app-main">
        <Suspense fallback={<ScreenLoader />}>
          {screen === 'today' && <Today onNavigate={navigate} />}
          {screen === 'shopping' && <Shopping openAddSignal={shoppingAddSignal} />}
          {screen === 'chores' && <Chores />}
          {screen === 'calendar' && <Calendar onNavigate={navigate} />}
          {screen === 'more' && <More onNavigate={navigate} />}
          {screen === 'network' && <Network />}
          {screen === 'notes' && <Notes openAddSignal={notesAddSignal} />}
          {screen === 'inventory' && <Inventory />}
          {screen === 'maintenance' && <Maintenance />}
          {screen === 'family' && <Family />}
          {screen === 'settings' && <Settings />}
          {screen === 'history' && <History />}
        </Suspense>
      </main>
      {isTab && <BottomNav screen={screen} onNavigate={navigate} />}
    </div>
  )
}