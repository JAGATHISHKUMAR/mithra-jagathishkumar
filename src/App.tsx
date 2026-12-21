import { Route, Routes } from 'react-router'
import { AppLayout } from './layouts/AppLayout'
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
import { Placeholder } from './pages/Placeholder'

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<FieldDashboard />} />
        <Route path="map" element={<CustomerMapPage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="customers/:id" element={<Customer360Page />} />
        <Route path="tasks" element={<TasksPage />} />
        <Route path="sourcing" element={<SourcingPage />} />
        <Route path="sourcing/new" element={<NewLeadPage />} />
        <Route path="sourcing/:id" element={<LeadDetailPage />} />
        <Route path="sourcing/:id/onboard" element={<OnboardingPage />} />
        <Route path="planner" element={<VisitPlannerPage />} />
        <Route path="voice" element={<VoiceReportPage />} />
        <Route path="manager" element={<ManagerDashboardPage />} />
        <Route path="*" element={<Placeholder title="Page not found" phase="no phase">This address does not match any MITHRA page.</Placeholder>} />
      </Route>
    </Routes>
  )
}
