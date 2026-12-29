import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { HomePage } from './HomePage'
import { SignupPage } from './SignupPage'
import './site.css'
import { SiteLayout } from './SiteLayout'
import { NotFoundPage, UseCasePage, UseCasesPage } from './UseCasePages'

/** The public website (see src/pageKind.ts for its addresses). Loaded apart from the app: no sign-in, no map. */
export default function Website() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<HomePage />} />
          <Route path="welcome" element={<Navigate to="/" replace />} />
          <Route path="use-cases" element={<UseCasesPage />} />
          <Route path="use-cases/:slug" element={<UseCasePage />} />
          <Route path="signup" element={<SignupPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
