import { useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { apiClient, type AuthUser } from '../shared/api'

export function RequireAuth() {
  const location = useLocation()
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [user, setUser] = useState<AuthUser | null>(null)

  useEffect(() => {
    let cancelled = false
    apiClient
      .getSession()
      .then((result) => {
        if (cancelled) return
        setUser(result.ok ? (result.data.user ?? null) : null)
        setAllowed(
          Boolean(result.ok && result.data.authenticated && result.data.user),
        )
      })
      .catch(() => {
        if (!cancelled) setAllowed(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (allowed === null) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted">
        Cargando sesión…
      </div>
    )
  }

  if (!allowed || !user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />
  }

  if (user.roleSlug === 'cajero') {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <p>Tu rol es Cajero. Trabajas en MALI ONE, en CRM Educación.</p>
        <button type="button" className="underline" onClick={() => {
          void apiClient.logout().finally(() => window.location.assign('/login'))
        }}>
          Cerrar sesión
        </button>
      </main>
    )
  }

  return <Outlet context={{ user, setUser }} />
}
