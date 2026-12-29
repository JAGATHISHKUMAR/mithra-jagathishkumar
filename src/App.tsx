import type { ReactNode } from 'react'
import { Navigate, Outlet, Route, Routes } from 'react-router'
import { AppLayout } from './layouts/AppLayout'
import { ApprovalsPage } from './modules/approvals/ApprovalsPage'
import { Customer360Page } from './modules/customers/Customer360Page'
import { CustomersPage } from './modules/customers/CustomersPage'
import { CustomerMapPage } from './modules/customers/map/CustomerMapPage'
import { FieldDashboard } from './modules/dashboard/FieldDashboard'
import { ManagerDashboardPage } from './modules/manager/ManagerDashboardPage'
import { VisitPlannerPage } from './modules/route-planner/VisitPlannerPage'
import { LeadDetailPage } from './modules/sourcing/LeadDetailPage'
import { NewLeadPage } from './modules/sourcing/NewLeadPage'
import { OnboardingPage } from './modules/sourcing/OnboardingPage'
import { SourcingPage } from './modules/sourcing/SourcingPage'
import { TasksPage } from './modules/tasks/TasksPage'
import { VoiceReportPage } from './modules/voice/VoiceReportPage'
import { AppHomePage, ObjectsIndexPage } from './modules/records/AppHomePage'
import { ObjectListPage } from './modules/records/ObjectListPage'
import { RecordDetailPage } from './modules/records/RecordDetailPage'
import { RecordEditPage } from './modules/records/RecordEditPage'
import { AppsPage } from './modules/studio/AppsPage'
import { AuditPage } from './modules/studio/AuditPage'
import { BuilderPage } from './modules/studio/BuilderPage'
import { AutomationRunsPage, AutomationsPage } from './modules/studio/AutomationsPage'
import { ChangesetDetailPage, ChangesetsPage } from './modules/studio/ChangesetPages'
import { ObjectDetailPage } from './modules/studio/ObjectDetailPage'
import { ObjectsPage } from './modules/studio/ObjectsPage'
import { PlanPage } from './modules/studio/PlanPage'
import { ConnectionsPage } from './modules/studio/ConnectionsPage'
import { StudioHomePage } from './modules/studio/StudioHomePage'
import { StudioShell } from './modules/studio/StudioShell'
import { TemplatesPage } from './modules/studio/TemplatesPage'
import { SetupPage } from './modules/studio/SetupPage'
import { MeetingFormPage, MeetingPage, MeetingsPage } from './modules/meetings/MeetingsPages'
import { FormsPage } from './modules/studio/FormsPage'
import { FormDesignerPage } from './modules/studio/FormDesignerPage'
import { MapsAreasPage } from './modules/studio/MapsAreasPage'
import { LogicPage } from './modules/studio/LogicPage'
import { TermsPage } from './modules/studio/TermsPage'
import { UsersPage } from './modules/studio/UsersPage'
import { OrganisationPage } from './modules/studio/OrganisationPage'
import { AccessPage } from './modules/studio/AccessPage'
import { SecurityPage } from './modules/studio/SecurityPage'
import { RequireAccess } from './components/RequireAccess'
import { RequireModule } from './components/RequireModule'
import { useAuth } from './services/auth/authContext'
import { MyWorkPage } from './modules/work/MyWorkPage'
import { TeamPage } from './modules/work/TeamPage'
import { AssignPage } from './modules/work/AssignPage'
import { PlannerPage } from './modules/work/PlannerPage'
import { TodayPage } from './modules/work/TodayPage'
import { WorkMapPage } from './modules/work/WorkMapPage'
import { Placeholder } from './pages/Placeholder'
import { InboxPage } from './modules/inbox/InboxPage'
import { NotificationSettingsPage } from './modules/inbox/NotificationSettingsPage'
import { ReportsPage } from './modules/reports/ReportsPage'
import { ClaimsPage } from './modules/people/ClaimsPage'
import { MyMonthPage } from './modules/people/MyMonthPage'
import { LeaderboardPage } from './modules/people/LeaderboardPage'
import { LibraryPage } from './modules/people/LibraryPage'
import { DayPage } from './modules/people/DayPage'
import { AttendancePage, LivePage } from './modules/people/LivePage'
import { TeamClaimsPage, TeamIncentivesPage } from './modules/people/TeamClaimsPage'
import { PayPolicyPage } from './modules/people/PayPolicyPage'
import { ClientsPage } from './modules/clients/ClientsPage'
import { ClientPage } from './modules/clients/ClientPage'

/** Signed in: Today, built on the organisation's own work. The no-sign-in demo: the microfinance demo dashboard. */
function Home() {
  const { canUsePlatform } = useAuth()
  return canUsePlatform ? <TodayPage /> : <FieldDashboard />
}

const bfsi = (page: ReactNode) => <RequireModule module="bfsi">{page}</RequireModule>

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="today" element={<Home />} />
        <Route index element={<Navigate to="/today" replace />} />
        {/* Microfinance (BFSI Field Collection) screens: only where that module is installed. */}
        <Route path="collections" element={bfsi(<FieldDashboard />)} />
        <Route path="map" element={bfsi(<CustomerMapPage />)} />
        <Route path="customers" element={bfsi(<CustomersPage />)} />
        <Route path="customers/:id" element={bfsi(<Customer360Page />)} />
        <Route path="tasks" element={bfsi(<TasksPage />)} />
        <Route path="sourcing" element={bfsi(<SourcingPage />)} />
        <Route path="sourcing/new" element={bfsi(<NewLeadPage />)} />
        <Route path="sourcing/:id" element={bfsi(<LeadDetailPage />)} />
        <Route path="sourcing/:id/onboard" element={bfsi(<OnboardingPage />)} />
        <Route path="planner" element={bfsi(<VisitPlannerPage />)} />
        <Route path="voice" element={bfsi(<VoiceReportPage />)} />
        <Route path="manager" element={<RequireAccess allow="manage">{bfsi(<ManagerDashboardPage />)}</RequireAccess>} />
        <Route element={<RequireAccess allow="platform"><Outlet /></RequireAccess>}>
          <Route path="work" element={<MyWorkPage />} />
          <Route path="work/map" element={<WorkMapPage />} />
          <Route path="work/plan" element={<PlannerPage />} />
          <Route path="team/assign" element={<RequireAccess allow="manage"><AssignPage /></RequireAccess>} />
          <Route path="team/plan" element={<RequireAccess allow="manage"><PlannerPage team /></RequireAccess>} />
          <Route path="team" element={<RequireAccess allow="manage"><TeamPage /></RequireAccess>} />
          <Route path="team/live" element={<RequireAccess allow="manage"><LivePage /></RequireAccess>} />
          <Route path="team/attendance" element={<RequireAccess allow="manage"><AttendancePage /></RequireAccess>} />
          <Route path="team/days/:id" element={<RequireAccess allow="manage"><DayPage /></RequireAccess>} />
          <Route path="team/claims" element={<RequireAccess allow="manage"><TeamClaimsPage /></RequireAccess>} />
          <Route path="team/incentives" element={<RequireAccess allow="manage"><TeamIncentivesPage /></RequireAccess>} />
          <Route path="team/pay" element={<RequireAccess allow="manage"><PayPolicyPage /></RequireAccess>} />
          <Route path="clients" element={<ClientsPage />} />
          <Route path="clients/:object" element={<ClientsPage />} />
          <Route path="clients/:object/:id" element={<ClientPage />} />
          <Route path="claims" element={<ClaimsPage />} />
          <Route path="my-month" element={<MyMonthPage />} />
          <Route path="leaderboard" element={<LeaderboardPage />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="days/:id" element={<DayPage />} />
          <Route path="apps/:app" element={<AppHomePage />} />
          <Route path="o" element={<ObjectsIndexPage />} />
          <Route path="o/:object" element={<ObjectListPage />} />
          <Route path="o/:object/new" element={<RecordEditPage />} />
          <Route path="o/:object/:id" element={<RecordDetailPage />} />
          <Route path="o/:object/:id/edit" element={<RecordEditPage />} />
          <Route path="approvals" element={<ApprovalsPage />} />
          <Route path="meetings" element={<MeetingsPage />} />
          <Route path="meetings/new" element={<MeetingFormPage />} />
          <Route path="meetings/:id" element={<MeetingPage />} />
          <Route path="meetings/:id/edit" element={<MeetingFormPage />} />
          <Route path="inbox" element={<InboxPage />} />
          <Route path="inbox/settings" element={<NotificationSettingsPage />} />
          <Route path="reports" element={<ReportsPage />} />
        </Route>
        <Route path="studio" element={<RequireAccess allow="configure"><StudioShell><Outlet /></StudioShell></RequireAccess>}>
          <Route index element={<StudioHomePage />} />
          <Route path="setup" element={<SetupPage />} />
          <Route path="templates" element={<TemplatesPage />} />
          <Route path="forms" element={<FormsPage />} />
          <Route path="forms/:object" element={<FormDesignerPage />} />
          <Route path="maps" element={<MapsAreasPage />} />
          <Route path="logic" element={<LogicPage />} />
          <Route path="terms" element={<TermsPage />} />
          <Route path="objects" element={<ObjectsPage />} />
          <Route path="objects/:object" element={<ObjectDetailPage />} />
          <Route path="apps" element={<AppsPage />} />
          <Route path="changesets" element={<ChangesetsPage />} />
          <Route path="changesets/:id" element={<ChangesetDetailPage />} />
          <Route path="builder" element={<BuilderPage />} />
          <Route path="automations" element={<AutomationsPage />} />
          <Route path="automations/runs" element={<AutomationRunsPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="organisation" element={<OrganisationPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="access" element={<AccessPage />} />
          <Route path="security" element={<SecurityPage />} />
          <Route path="pay" element={<PayPolicyPage />} />
          <Route path="plan" element={<PlanPage />} />
          <Route path="connections" element={<ConnectionsPage />} />
        </Route>
        <Route path="*" element={<Placeholder title="Page not found" phase="no phase">This address does not match any MITHRA page.</Placeholder>} />
      </Route>
    </Routes>
  )
}
