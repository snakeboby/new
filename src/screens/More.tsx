import { useApp } from '../store/AppContext'
import { Icon, type IconName } from '../components/Icon'
import type { Screen } from '../App'

export function More({ onNavigate }: { onNavigate: (s: Screen) => void }) {
  const { data, household, members } = useApp()

  const lastSpeed = [...data.speed_tests].sort((a, b) =>
    b.measured_at.localeCompare(a.measured_at),
  )[0]

  const entries: Array<{ screen: Screen; icon: IconName; title: string; subtitle: string }> = [
    {
      screen: 'notes',
      icon: 'note',
      title: 'Заметки',
      subtitle: `${data.notes.length} заметок · папки, метки, поиск`,
    },
    {
      screen: 'network',
      icon: 'wifi',
      title: 'Домашняя сеть',
      subtitle: `${data.network_devices.filter((d) => d.status === 'online').length} из ${data.network_devices.length} онлайн${
        lastSpeed ? ` · интернет ${Math.round(lastSpeed.download_mbps)} Мбит/с` : ''
      }`,
    },
    {
      screen: 'inventory',
      icon: 'box',
      title: 'Что есть дома',
      subtitle: `${data.inventory.length} позиций · сроки годности`,
    },
    {
      screen: 'maintenance',
      icon: 'wrench',
      title: 'Обслуживание дома',
      subtitle: `${data.maintenance.length} записей · фильтры, техника, датчики`,
    },
    {
      screen: 'family',
      icon: 'users',
      title: 'Семья',
      subtitle: `${members.length} участников · код приглашения, роли, гости`,
    },
    {
      screen: 'history',
      icon: 'history',
      title: 'История изменений',
      subtitle: 'Кто и что менял',
    },
    {
      screen: 'settings',
      icon: 'settings',
      title: 'Настройки',
      subtitle: 'Тема, погода, уведомления, резервная копия',
    },
  ]

  return (
    <div>
      <div className="card card-accent" style={{ marginBottom: 14 }}>
        <div className="row">
          <span
            style={{
              display: 'grid',
              placeItems: 'center',
              width: 44,
              height: 44,
              borderRadius: 14,
              background: 'rgba(255,255,255,0.18)',
            }}
          >
            <Icon name="home" size={24} />
          </span>
          <div className="grow">
            <div className="bold" style={{ fontSize: '1.125rem' }}>
              {household?.name ?? 'Дом'}
            </div>
            <div className="muted small">Все разделы приложения</div>
          </div>
        </div>
      </div>

      <div className="more-list">
        {entries.map((e) => (
          <button key={e.screen} className="more-item" onClick={() => onNavigate(e.screen)}>
            <span className="more-icon">
              <Icon name={e.icon} size={21} />
            </span>
            <span className="grow">
              <span className="bold" style={{ display: 'block' }}>
                {e.title}
              </span>
              <span className="muted tiny">{e.subtitle}</span>
            </span>
            <Icon name="chevronRight" size={18} className="chev" />
          </button>
        ))}
      </div>
    </div>
  )
}