import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { useAuth } from '../services/auth/authContext'
import { useModules } from '../services/platform/useModules'
import { useMyAccess } from '../services/platform/useMyAccess'
import { defaultWorkspace, workspaceOfPath, workspacesFor, type Workspace, type WorkspaceId } from './nav'

const KEY = 'mithra.workspace.v1'

function readStored(): WorkspaceId | null {
  try {
    const v = sessionStorage.getItem(KEY)
    return v === 'field' || v === 'manage' || v === 'studio' ? v : null
  } catch {
    return null
  }
}

/**
 * The workspace being used. A page that belongs to one workspace selects it; a shared page (an app, a record,
 * approvals) stays in the workspace the person came from.
 */
export function useWorkspace(): { current: Workspace; available: Workspace[] } {
  const auth = useAuth()
  const { pathname } = useLocation()
  const modules = useModules()
  const access = useMyAccess()
  const available = workspacesFor(auth, modules, auth.mode === 'signed-in' ? (access?.screens ?? null) : null)
  const [stored, setStored] = useState<WorkspaceId | null>(readStored)
  const fromPath = workspaceOfPath(pathname)
  const pick = (id: WorkspaceId | null) => available.find((w) => w.id === id)
  const current = pick(fromPath) ?? pick(stored) ?? pick(defaultWorkspace(auth)) ?? available[0]
  // Remember it for shared pages visited next (adjusting state while rendering, as React recommends over an effect).
  if (current.id !== stored) setStored(current.id)

  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, current.id)
    } catch {
      // ignore
    }
  }, [current.id])

  return { current, available }
}
