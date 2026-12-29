import { Building2, Gauge, LayoutDashboard, Loader2, LogOut, Receipt, ScrollText, ShieldCheck, Users, Landmark } from 'lucide-react'
import { TaxSettingsPage } from './TaxPages'
import { Navigate, NavLink, Route, Routes } from 'react-router'
import { Logo } from '../../components/Logo'
import { ToastProvider } from '../../components/ui/Toast'
import type { SessionUser } from '../../services/auth/session'
import { CustomerDetailPage, CustomersPage, NewCustomerPage } from './CustomerPages'
import { BillingPage, StaffPage } from './BillingPages'
import { DashboardPage } from './DashboardPage'
import { OperatorLogPage, PlansPage } from './PlanAndLogPages'
import { StaffRoleContext, type StaffRole } from './staffRole'

const TABS: { to: string; label: string; icon: typeof Building2; end: boolean; roles: StaffRole[] }[] = [
  { to: '/operator/dashboard', label: 'Dashboard', icon: LayoutDashboard, end: true, roles: ['super_admin', 'billing'] },
  { to: '/operator/customers', label: 'Customers', icon: Building2, end: false, roles: ['super_admin', 'billing'] },
  { to: '/operator/billing', label: 'Billing', icon: Receipt, end: true, roles: ['super_admin', 'billing'] },
  { to: '/operator/plans', label: 'Plans', icon: Gauge, end: true, roles: ['super_admin'] },
  { to: '/operator/tax', label: 'Company & tax', icon: Landmark, end: true, roles: ['super_admin', 'billing'] },
  { to: '/operator/staff', label: 'Staff', icon: Users, end: true, roles: ['super_admin'] },
  { to: '/operator/log', label: 'Operator log', icon: ScrollText, end: true, roles: ['super_admin', 'billing'] },
]

/**
 * Super Admin (Bible Ch.36): MITHRA's own operators manage customer accounts here, and only here. They never get
 * the field app, the Manager or the Studio, and the server refuses them every customer record.
 */
export function OperatorConsole({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  const role: StaffRole = user.role === 'billing' ? 'billing' : 'super_admin'
  const ops = role === 'super_admin'
  return (
    <StaffRoleContext.Provider value={role}>
    <ToastProvider>
      <div className="min-h-dvh bg-canvas">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 lg:px-8">
            <Logo />
            <span className="inline-flex items-center gap-1 rounded-full bg-ink-900 px-2.5 py-0.5 text-xs font-semibold text-white">
              <ShieldCheck className="size-3.5" aria-hidden /> MITHRA Console{ops ? '' : ' · Finance'}
            </span>
            <div className="ml-auto flex items-center gap-3 text-sm">
              <span className="text-ink-500">Signed in as <span className="font-medium text-ink-900">{user.name}</span></span>
              <button onClick={onSignOut} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-ink-900 hover:bg-canvas">
                <LogOut className="size-4" aria-hidden /> Sign out
              </button>
            </div>
          </div>
          <nav aria-label="Super Admin" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 lg:px-8">
            {TABS.filter((t) => t.roles.includes(role)).map((t) => (
              <NavLink
                key={t.to}
                to={t.to}
                end={t.end}
                className={({ isActive }) =>
                  `inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${isActive ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900'}`
                }
              >
                <t.icon className="size-4" aria-hidden /> {t.label}
              </NavLink>
            ))}
          </nav>
        </header>
        <main>
          <Routes>
            <Route path="/operator/dashboard" element={<DashboardPage />} />
            <Route path="/operator/customers" element={<CustomersPage />} />
            {ops && <Route path="/operator/customers/new" element={<NewCustomerPage />} />}
            <Route path="/operator/customers/:id" element={<CustomerDetailPage />} />
            <Route path="/operator/billing" element={<BillingPage />} />
            {ops && <Route path="/operator/plans" element={<PlansPage />} />}
            {ops && <Route path="/operator/staff" element={<StaffPage />} />}
            <Route path="/operator/tax" element={<TaxSettingsPage />} />
            <Route path="/operator/log" element={<OperatorLogPage />} />
            <Route path="*" element={<Navigate to="/operator/dashboard" replace />} />
          </Routes>
        </main>
      </div>
    </ToastProvider>
    </StaffRoleContext.Provider>
  )
}

export function Loading() {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-ink-500">
      <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
    </p>
  )
}
