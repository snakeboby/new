import type { Screen } from '../App'
import { Icon, type IconName } from './Icon'
import { haptic } from '../lib/haptics'

const TABS: Array<{ screen: Screen; label: string; icon: IconName }> = [
  { screen: 'today', label: 'Сегодня', icon: 'home' },
  { screen: 'shopping', label: 'Покупки', icon: 'cart' },
  { screen: 'chores', label: 'Задачи', icon: 'tasks' },
  { screen: 'calendar', label: 'Календарь', icon: 'calendar' },
  { screen: 'more', label: 'Ещё', icon: 'grid' },
]

export function BottomNav({ screen, onNavigate }: { screen: Screen; onNavigate: (s: Screen) => void }) {
  return (
    <nav className="bottom-nav">
      {TABS.map((t) => (
        <button
          key={t.screen}
          className={`nav-item ${screen === t.screen ? 'active' : ''}`}
          onClick={() => {
            if (screen !== t.screen) haptic('selection')
            onNavigate(t.screen)
          }}
          aria-current={screen === t.screen ? 'page' : undefined}
        >
          <span className="nav-ico" aria-hidden>
            <Icon name={t.icon} size={23} strokeWidth={screen === t.screen ? 2.1 : 1.75} />
          </span>
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  )
}