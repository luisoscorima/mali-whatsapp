import { MessageCircle, Users, Megaphone, FileText, Workflow, Tags, SlidersHorizontal, Magnet, Ellipsis } from 'lucide-react'
import { CommandPalette } from './CommandPalette'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { AuthUser } from '@/shared/api'
import { PERMISSION, defaultHomePath, userHasPermission } from '@/shared/auth/permissions'
import { MALI_LOGO_URL } from '@/shared/brand'
import { ThemeToggle } from '@/shared/theme/ThemeToggle'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/shared/ui/shadcn/dropdown-menu'

import { WaAccountMenu } from '@/shared/ui/shell/WaAccountMenu'
import { WaAreaSwitchPill } from '@/shared/ui/shell/WaAreaSwitchPill'

const MORE_NAV = ['templates', 'flows', 'segments', 'attributes', 'leads'] as const

function navFromPath(pathname: string): string {
  if (pathname.startsWith('/conversations')) return 'conversations'
  if (pathname.startsWith('/contacts')) return 'contacts'
  if (pathname.startsWith('/campaigns')) return 'campaigns'
  if (pathname.startsWith('/flows')) return 'flows'
  if (pathname.startsWith('/templates')) return 'templates'
  if (pathname.startsWith('/segments')) return 'segments'
  if (pathname.startsWith('/attributes')) return 'attributes'
  if (pathname.startsWith('/leads')) return 'leads'
  if (pathname.startsWith('/settings')) return 'settings'
  if (pathname.startsWith('/reports')) return 'reports'
  if (pathname.startsWith('/admin')) return 'admin'
  if (pathname === '/') return 'conversations'
  return ''
}

type NavItem = {
  key: string
  to: string
  label: string
  mobileSecondary?: boolean
  icon: React.ReactNode
}

const NAV_ITEMS: NavItem[] = [
  {
    key: 'conversations',
    to: '/conversations',
    label: 'Conversaciones',
    icon: <MessageCircle strokeWidth={1.75} />,
  },
  {
    key: 'contacts',
    to: '/contacts',
    label: 'Contactos',
    icon: <Users strokeWidth={1.75} />,
  },
  {
    key: 'campaigns',
    to: '/campaigns',
    label: 'Campañas',
    icon: <Megaphone strokeWidth={1.75} />,
  },
  {
    key: 'templates',
    to: '/templates',
    label: 'Plantillas',
    mobileSecondary: true,
    icon: <FileText strokeWidth={1.75} />,
  },
  {
    key: 'flows',
    to: '/flows',
    label: 'Flujos',
    mobileSecondary: true,
    icon: <Workflow strokeWidth={1.75} />,
  },
  {
    key: 'segments',
    to: '/segments',
    label: 'Segmentos',
    mobileSecondary: true,
    icon: <Tags strokeWidth={1.75} />,
  },
  {
    key: 'attributes',
    to: '/attributes',
    label: 'Atributos',
    mobileSecondary: true,
    icon: <SlidersHorizontal strokeWidth={1.75} />,
  },
  {
    key: 'leads',
    to: '/leads',
    label: 'Captación',
    mobileSecondary: true,
    icon: <Magnet strokeWidth={1.75} />,
  },
]

function visibleNavItems(user: AuthUser | null) {
  const provisionedItems =
    user?.isProvisioned || user?.isMaster
      ? NAV_ITEMS
      : NAV_ITEMS.filter((item) => item.key === 'campaigns' || item.key === 'conversations')

  return provisionedItems.filter((item) => {
    if (item.key === 'conversations') {
      return userHasPermission(user, PERMISSION.CONVERSATIONS_MANAGE)
    }
    if (item.key === 'contacts') {
      return userHasPermission(user, PERMISSION.CONTACTS_MANAGE)
    }
    if (item.key === 'campaigns') {
      return userHasPermission(user, PERMISSION.CAMPAIGNS_LIST)
    }
    if (item.key === 'templates') {
      return userHasPermission(user, PERMISSION.TEMPLATES_LIST)
    }
    if (item.key === 'flows') {
      return userHasPermission(user, PERMISSION.FLOWS_LIST)
    }
    if (item.key === 'attributes') {
      return (
        userHasPermission(user, PERMISSION.ATTRIBUTES_LIST) ||
        userHasPermission(user, PERMISSION.ATTRIBUTES_MANAGE)
      )
    }
    if (item.key === 'segments') {
      return (
        userHasPermission(user, PERMISSION.SEGMENTS_LIST) ||
        userHasPermission(user, PERMISSION.SEGMENTS_MANAGE)
      )
    }
    if (item.key === 'leads') {
      return userHasPermission(user, PERMISSION.LEADS_LIST)
    }
    return true
  })
}

export function WaCommandPalette({ user, ...props }: Omit<React.ComponentProps<typeof CommandPalette>, 'modules'> & {
  user: AuthUser | null
}) {
  return <CommandPalette modules={visibleNavItems(user)} {...props} />
}

type WaRailProps = {
  user: AuthUser | null
  onUserUpdate?: (user: AuthUser) => void
  conversationsUnreadCount?: number
}

export function WaRail({ user, onUserUpdate, conversationsUnreadCount = 0 }: WaRailProps) {
  const location = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)
  const nav = navFromPath(location.pathname)
  const mobileMoreActive = MORE_NAV.includes(nav as (typeof MORE_NAV)[number])

  useEffect(() => {
    setMoreOpen(false)
  }, [location.pathname])

  const visibleItems = visibleNavItems(user)
  const moreItems = visibleItems.filter((item) => item.mobileSecondary)

  return (
    <aside className="wa-rail" aria-label="Navegación principal">
      <div className="wa-rail__brand">
        <Link to={defaultHomePath(user)} className="wa-rail__logo-link" title="MALI WhatsApp" aria-label="Inicio">
          <span className="wa-rail__logo-wrap" aria-hidden="true">
            <img className="wa-rail__logo" src={MALI_LOGO_URL} alt="MALI" width="40" height="40" decoding="async" />
          </span>
        </Link>
        {user?.area ? (
          <WaAreaSwitchPill user={user} onUserUpdate={onUserUpdate} />
        ) : null}
      </div>

      <nav className="wa-rail__nav" aria-label="Secciones">
        {visibleItems.map((item) => (
          <Link
            key={item.key}
            to={item.to}
            aria-current={nav === item.key ? 'page' : undefined}
            className={`wa-rail__item nav-item ${item.mobileSecondary ? 'wa-rail__item--mobile-secondary' : ''} ${nav === item.key ? 'is-active' : ''}`}
            aria-label={
              item.key === 'conversations' && conversationsUnreadCount > 0
                ? `${item.label}, ${conversationsUnreadCount} sin leer`
                : item.label
            }
            title={item.label}
          >
            <span className="wa-rail__icon" aria-hidden="true">
              {item.icon}
              {item.key === 'conversations' && conversationsUnreadCount > 0 ? (
                <span className="wa-rail__badge">
                  {conversationsUnreadCount > 99 ? '99+' : conversationsUnreadCount}
                </span>
              ) : null}
            </span>
            <span className="wa-rail__label">{item.label}</span>
          </Link>
        ))}

        {moreItems.length > 0 ? (
          <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
            <div className={`wa-rail__more ${mobileMoreActive ? 'is-active' : ''}`}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="wa-rail__item wa-rail__item--more"
                  aria-label="Más secciones"
                  title="Más"
                >
                  <span className="wa-rail__icon" aria-hidden="true">
                    <Ellipsis strokeWidth={1.75} />
                  </span>
                  <span className="wa-rail__label">Más</span>
                </button>
              </DropdownMenuTrigger>
            </div>
            <DropdownMenuContent
              side="top"
              align="end"
              sideOffset={8}
              collisionPadding={12}
              className="min-w-[11rem]"
            >
              {moreItems.map((item) => (
                <DropdownMenuItem key={item.key} asChild>
                  <Link
                    to={item.to}
                    aria-current={nav === item.key ? 'page' : undefined}
                    className={nav === item.key ? 'font-semibold text-accent' : undefined}
                  >
                    <span className="mr-2 [&>svg]:size-4" aria-hidden="true">{item.icon}</span>
                    {item.label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </nav>

      <div className="wa-rail__footer">
        {nav !== 'conversations' && <CommandPalette modules={visibleItems} />}
        <ThemeToggle className="wa-rail__theme" />

        {user ? <WaAccountMenu user={user} onUserUpdate={onUserUpdate} /> : null}
      </div>
    </aside>
  )
}
