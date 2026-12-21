import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import '@mapplsworld/maps-gl/style.css'
import './styles/index.css'
import App from './App.tsx'
import { ToastProvider } from './components/ui/Toast.tsx'
import { LeadProvider } from './modules/sourcing/LeadStore.tsx'
import { TaskProvider } from './modules/tasks/TaskStore.tsx'
import { initNativeApp } from './platform/native'
import { registerServiceWorker } from './platform/pwa'

initNativeApp()
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <TaskProvider>
        <LeadProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </LeadProvider>
      </TaskProvider>
    </BrowserRouter>
  </StrictMode>,
)
