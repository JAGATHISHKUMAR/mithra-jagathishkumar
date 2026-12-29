import { BrowserRouter } from 'react-router'
import '@mapplsworld/maps-gl/style.css'
import App from './App.tsx'
import { ToastProvider } from './components/ui/Toast.tsx'
import { FieldDataProvider } from './data/FieldDataProvider.tsx'
import { LeadProvider } from './modules/sourcing/LeadStore.tsx'
import { StudioDraftProvider } from './modules/studio/StudioDraftProvider.tsx'
import { MetadataProvider } from './services/platform/MetadataProvider.tsx'
import { TaskProvider } from './modules/tasks/TaskStore.tsx'
import { AuthProvider } from './services/auth/AuthProvider'

/** The signed-in product (and its sign-in screens), loaded apart from the public website. */
export default function AppRoot() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <MetadataProvider>
          <StudioDraftProvider>
            <FieldDataProvider>
              <TaskProvider>
                <LeadProvider>
                  <ToastProvider>
                    <App />
                  </ToastProvider>
                </LeadProvider>
              </TaskProvider>
            </FieldDataProvider>
          </StudioDraftProvider>
        </MetadataProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
