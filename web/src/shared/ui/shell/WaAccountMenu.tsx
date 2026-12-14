import { useContext, useState } from 'react'
import { ChartNoAxesCombined, Settings, ShieldCheck, Type } from 'lucide-react'
import { ChatReadingContext } from '@/shared/theme/chatReading'
import { Button } from '@/shared/ui/shadcn/button'
import { PERMISSION, userHasPermission } from '@/shared/auth/permissions'
import { Link, useNavigate } from 'react-router-dom'
import { apiClient, type AuthUser } from '@/shared/api'
import { areaLabel } from '@/features/admin/areaLabels'
import { PalettePicker } from '@/shared/theme/PalettePicker'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/shadcn/popover'
import { canonicalArea } from '@/shared/area/category-selection'
import { canSwitchArea, WaAreaSwitchPanel } from './WaAreaSwitchPanel'

type WaAccountMenuProps = {
  user: AuthUser
  onUserUpdate?: (user: AuthUser) => void
}

export function WaAccountMenu({ user, onUserUpdate }: WaAccountMenuProps) {
  const navigate = useNavigate()
  const openReading = useContext(ChatReadingContext)
  const [open, setOpen] = useState(false)
  const railInitial = user.email ? user.email.charAt(0).toUpperCase() : '?'
  // Tras unificar CA/EP en categorías, un solo allowedArea "educacion" ya no
  // basta: hay que mostrar el panel para conmutar General/CA/EP.
  const showAreaSwitch =
    canSwitchArea(user) || canonicalArea(user.area) === 'educacion'

  async function onLogout() {
    setOpen(false)
    await apiClient.logout()
    navigate('/login', { replace: true })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="wa-rail__profile-trigger"
          aria-label="Menú de cuenta"
        >
          <span className="wa-rail__avatar" aria-hidden="true">
            {user.picture ? (
              <img
                src={user.picture}
                alt=""
                className="wa-rail__avatar-img"
                referrerPolicy="no-referrer"
              />
            ) : (
              railInitial
            )}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="end"
        className="wa-rail__account-popover max-h-[min(85dvh,var(--radix-popover-content-available-height))] w-64 overflow-y-auto p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="border-b border-line px-4 py-3">
          <p className="truncate text-sm font-medium">{user.email}</p>
          <p className="mt-1 flex flex-wrap gap-1">
            <span className="area-pill area-pill--menu">{areaLabel(user.area)}</span>
            {user.isMaster ? (
              <span className="area-pill area-pill--master area-pill--menu">Master</span>
            ) : null}
          </p>
        </div>

        <PalettePicker />
        {userHasPermission(user, PERMISSION.CONVERSATIONS_MANAGE) && (
          <div className="border-b border-line p-2">
            <Button variant="ghost" className="h-10 w-full justify-start px-2" onClick={() => {
              setOpen(false)
              requestAnimationFrame(openReading)
            }}>
              <Type size={16} /> Lectura del chat
            </Button>
          </div>
        )}

        {showAreaSwitch ? (
          <WaAreaSwitchPanel
            user={user}
            onUserUpdate={onUserUpdate}
            onDone={() => setOpen(false)}
            className="border-b border-line px-4 py-3"
          />
        ) : null}

        <div className="flex flex-col gap-1 px-2 py-2">
          {user.isMaster ||
          user.canViewIntegration ||
          user.canEditAiPrompt ||
          user.canEditBusinessHours ? (
            <Link
              to="/settings"
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent-soft"
              onClick={() => setOpen(false)}
            >
              <Settings size={16} /> Ajustes
            </Link>
          ) : null}
          {user.isMaster || user.canViewAuditLogs || user.canViewReports ? (
            <Link
              to="/reports"
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent-soft"
              onClick={() => setOpen(false)}
            >
              <ChartNoAxesCombined size={16} /> Reportes
            </Link>
          ) : null}
          {user.isMaster ? (
            <Link
              to="/admin"
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent-soft"
              onClick={() => setOpen(false)}
            >
              <ShieldCheck size={16} /> Administración
            </Link>
          ) : null}
        </div>

        <div className="border-t border-line p-2">
          <button
            type="button"
            className="wa-rail__logout-btn w-full"
            onClick={() => void onLogout()}
          >
            Cerrar sesión
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
