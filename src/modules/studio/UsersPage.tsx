import { useRoleLabels } from '../../services/platform/roleLabels'
import { KeyRound, LockKeyhole, LogOut, Loader2, Network, Pencil, ShieldCheck, Upload, UserPlus, UsersRound } from 'lucide-react'
import { BulkUpload } from './BulkUpload'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { SummaryLine } from '../../components/ui/SectionHeader'
import { Menu } from '../../components/ui/Menu'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { useAuth } from '../../services/auth/authContext'
import { type Role, type SessionUser } from '../../services/auth/session'
import { papi, PlatformApiError, type RecordList } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled, Toggle } from './StudioShell'
import { SignInLinks } from '../auth/SignInLinks'
import { homePortalOf, PORTALS, portalLink } from '../../services/auth/portal'

type User = SessionUser & { created_at: string; updated_at: string; devices?: number }
type Officer = { id: string; name: string; code: string }

type CustomerRole = Exclude<Role, 'super_admin' | 'billing'>
const ROLE_HINT: Record<CustomerRole, string> = {
  org_admin: 'Everything, including the Studio, templates, publishing and users.',
  branch_manager: 'Every officer’s customers, tasks and visits, the team’s work days and claims. No configuration.',
  head_office: 'Like a manager, across every branch: people, approvals, claims and incentives. No configuration.',
  hr: 'People: work days, live locations on duty, claims (approves and pays) and incentives. No configuration.',
  field_officer: 'Only the customers, groups, tasks and visits assigned to their officer record.',
}

/** People who can sign in, their role, and for field officers the officer record they act as (Bible Ch.9). */
export function UsersPage() {
  const ROLE_LABEL = useRoleLabels()
  const { user: me } = useAuth()
  const [users, setUsers] = useState<User[] | null>(null)
  const [officers, setOfficers] = useState<Officer[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState<User | 'new' | null>(null)
  const [resetting, setResetting] = useState<User | null>(null)
  const [signingOut, setSigningOut] = useState<User | null>(null)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ users: User[] }>('/auth/users', { signal: ctrl.signal }).then(
      (r) => {
        setUsers(r.users)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    papi<RecordList>('/data/mw__officer?limit=500&sort=mw__code:asc', { signal: ctrl.signal }).then(
      (r) => setOfficers(r.records.map((o) => ({ id: o.id, name: String(o.data.mw__name ?? o.id), code: String(o.data.mw__code ?? '') }))),
      // No officer object yet (template not installed): field officers cannot be added until it is.
      () => !ctrl.signal.aborted && setOfficers([]),
    )
    return () => ctrl.abort()
  }, [attempt])

  const saved = (u: User) => setUsers((list) => (list ? (list.some((x) => x.id === u.id) ? list.map((x) => (x.id === u.id ? u : x)) : [...list, u]) : [u]))

  return (
    <Page wide>
      <PageTitle
        title="Users"
        subtitle="Who can sign in, and what they can see and change."
        actions={<><ButtonLink variant="secondary" to="/studio/security"><LockKeyhole className="size-4" aria-hidden /> Security</ButtonLink><ButtonLink variant="secondary" to="/studio/access"><ShieldCheck className="size-4" aria-hidden /> Roles & access</ButtonLink><ButtonLink variant="secondary" to="/studio/organisation?tab=people"><Network className="size-4" aria-hidden /> Places & reporting</ButtonLink><Button variant="secondary" onClick={() => setUploading(true)}><Upload className="size-4" aria-hidden /> Upload people</Button><Button onClick={() => setEditing('new')} disabled={!users}><UserPlus className="size-4" aria-hidden /> Add person</Button></>}
      />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      <SignInLinks className="mb-4" portals={['field', 'manager', 'admin']} intro="Give each person the link for their role. Field users can also use the MITHRA Android app. Each page lets in only the people it is for." />
      {!users && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {users && users.length === 0 && <Card><EmptyState icon={UsersRound} title="No users">Add the people who will use MITHRA.</EmptyState></Card>}
      {users && users.length > 0 && <SummaryLine parts={[`${users.length} ${users.length === 1 ? 'person' : 'people'}`, `${users.filter((u) => u.role === 'org_admin').length} admin${users.filter((u) => u.role === 'org_admin').length === 1 ? '' : 's'}`, `${users.filter((u) => u.role === 'field_officer').length} in the field`, users.some((u) => !u.active) && `${users.filter((u) => !u.active).length} switched off`]} />}
      {users && users.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Name</th>
                  <th scope="col" className="hidden px-4 py-2.5 md:table-cell">Signs in with</th>
                  <th scope="col" className="px-4 py-2.5">Role</th>
                  <th scope="col" className="hidden px-4 py-2.5 lg:table-cell">Signs in as officer</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {users.map((u) => (
                  <tr key={u.id} className={u.active ? '' : 'text-ink-500'}>
                    <td className="whitespace-nowrap px-4 py-2 font-medium">{u.name}{u.id === me?.id && <span className="ml-1.5 text-xs font-normal text-ink-500">(you)</span>}</td>
                    <td className="hidden px-4 py-2 text-xs md:table-cell"><SignInWays u={u} /></td>
                    <td className="whitespace-nowrap px-4 py-2">{ROLE_LABEL[u.role]}</td>
                    <td className="hidden whitespace-nowrap px-4 py-2 lg:table-cell">{u.person ? `${u.person.name}${u.person.code ? ` (${u.person.code})` : ''}${u.person.deleted ? ' — record deleted' : ''}` : '—'}</td>
                    <td className="whitespace-nowrap px-4 py-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${u.active ? 'bg-green-50 text-green-800 ring-green-200' : 'bg-canvas text-ink-500 ring-line'}`}>{u.active ? 'Active' : 'Switched off'}</span>
                      {u.active && u.devices !== undefined && <span className="block text-xs text-ink-500">{u.devices ? `Signed in on ${u.devices} device${u.devices === 1 ? '' : 's'}` : 'Not signed in'}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">
                      <span className="flex items-center justify-end gap-1">
                        <Button variant="secondary" className="!px-2.5 !py-1" onClick={() => setEditing(u)} aria-label={`Edit ${u.name}`}><Pencil className="size-4" aria-hidden /> Edit</Button>
                        <Menu label={`More for ${u.name}`} items={[
                          { label: 'Set a new password', icon: <KeyRound className="size-4" aria-hidden />, onSelect: () => setResetting(u) },
                          { label: 'Sign out everywhere…', icon: <LogOut className="size-4" aria-hidden />, onSelect: () => setSigningOut(u), disabled: !u.devices || u.id === me?.id },
                        ]} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {editing && <UserDialog user={editing === 'new' ? null : editing} officers={officers ?? []} isSelf={editing !== 'new' && editing.id === me?.id} onClose={() => setEditing(null)} onSaved={saved} />}
      {resetting && <PasswordDialog user={resetting} onClose={() => setResetting(null)} />}
      {uploading && <BulkUpload kind="users" title="Upload people" what="people with their sign-in, role, place and manager" onClose={() => setUploading(false)} onDone={() => setAttempt((a) => a + 1)} />}
      {signingOut && <SignOutDialog user={signingOut} onClose={() => setSigningOut(null)} onDone={() => { setSigningOut(null); setAttempt((a) => a + 1) }} />}
    </Page>
  )
}

/** Ends every session someone has (a lost phone, someone leaving); each device clears MITHRA's data when it next connects. */
function SignOutDialog({ user, onClose, onDone }: { user: User; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  async function go() {
    setBusy(true)
    try {
      const r = await papi<{ ended: number }>(`/auth/users/${user.id}/sign-out`, { method: 'POST' })
      toast.show(`${user.name} is signed out on ${r.ended} device${r.ended === 1 ? '' : 's'}.`)
      onDone()
    } catch (e) {
      setError(e)
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Sign ${user.name} out everywhere?`}
      description="Every device they are signed in on goes back to the sign-in page, and MITHRA clears what it kept on that device when it next connects. They can sign in again unless you also switch the account off."
      footer={<><Button variant="secondary" onClick={onClose}>Keep them signed in</Button><Button disabled={busy} onClick={() => void go()}><LogOut className="size-4" aria-hidden /> Sign out everywhere</Button></>}
    >
      {error ? <PlatformErrorNotice error={error} /> : <p className="text-sm text-ink-700">Signed in on {user.devices} device{user.devices === 1 ? '' : 's'} now.</p>}
    </Dialog>
  )
}

/** Username, Google email and mobile number: the ways this person can sign in. */
function SignInWays({ u }: { u: User }) {
  const ways = [
    u.sign_in?.password !== false ? <span key="u" className="font-mono">{u.username}</span> : null,
    u.email ? <span key="g">Google: {u.email}{u.sign_in?.google_linked ? '' : ' (not used yet)'}</span> : null,
    u.phone ? <span key="p">SMS: {u.phone}</span> : null,
  ].filter(Boolean)
  return <span className="flex flex-col gap-0.5">{ways}</span>
}

function useIssues() {
  const [fields, setFields] = useState<Record<string, string>>({})
  const [form, setForm] = useState<unknown>(null)
  return {
    fields,
    form,
    setFields,
    /** A field the person is correcting stops showing its old error. */
    drop: (key: string) => setFields((f) => (key in f ? Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)) : f)),
    clear: () => {
      setFields({})
      setForm(null)
    },
    take: (e: unknown) => {
      if (e instanceof PlatformApiError && e.issues.some((i) => i.path)) setFields(Object.fromEntries(e.issues.filter((i) => i.path).map((i) => [String(i.path), i.message])))
      else setForm(e)
    },
  }
}

function UserDialog({ user, officers, isSelf, onClose, onSaved }: { user: User | null; officers: Officer[]; isSelf: boolean; onClose: () => void; onSaved: (u: User) => void }) {
  const ROLE_LABEL = useRoleLabels()
  const uid = useId()
  const toast = useToast()
  const [name, setName] = useState(user?.name ?? '')
  const [username, setUsername] = useState(user?.username ?? '')
  const [role, setRole] = useState<Role>(user?.role ?? 'field_officer')
  const [person, setPerson] = useState(user?.person?.id ?? '')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState(user?.email ?? '')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [active, setActive] = useState(user?.active ?? true)
  const [busy, setBusy] = useState(false)
  const err = useIssues()
  const formId = `${uid}-form`

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    const missing: Record<string, string> = {}
    if (!name.trim()) missing.name = 'Enter a name.'
    if (!user && !username.trim()) missing.username = 'Choose a username.'
    if (!user && password && password.length < 8) missing.password = 'Use at least 8 characters.'
    if (!user && !password && !email.trim() && !phone.trim()) missing.password = 'Give them a password, a Google email or a mobile number to sign in with.'
    if (role === 'field_officer' && !person) missing.person_record_id = 'Choose the officer record this person signs in as.'
    if (Object.keys(missing).length) return err.setFields(missing)
    setBusy(true)
    try {
      const personId = role === 'field_officer' ? person : null
      const r = user
        ? await papi<{ user: User }>(`/auth/users/${user.id}`, { method: 'PATCH', body: { name: name.trim(), role, person_record_id: personId, active, email: email.trim(), phone: phone.trim() } })
        : await papi<{ user: User }>('/auth/users', { body: { name: name.trim(), username: username.trim(), role, password, person_record_id: personId, email: email.trim(), phone: phone.trim() } })
      onSaved(r.user)
      const where = PORTALS[homePortalOf(r.user.role)].title
      toast.show(user ? `Saved ${r.user.name}.` : `Added ${r.user.name}. ${password ? 'Give them their username and password' : 'Tell them to sign in with ' + [r.user.email && 'Google', r.user.phone && 'their mobile number'].filter(Boolean).join(' or ')} at ${where}: ${portalLink(homePortalOf(r.user.role))}`)
      onClose()
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }

  const aria = (key: string, id: string) => ({ 'aria-invalid': !!err.fields[key] || undefined, 'aria-describedby': err.fields[key] ? `${id}-err` : undefined })

  return (
    <Dialog
      open
      onClose={onClose}
      title={user ? `Edit ${user.name}` : 'Add person'}
      description={user ? `Username: ${user.username}` : 'Give them at least one way to sign in: their Google account, their mobile number (a code by SMS), or a password.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {user ? 'Save' : 'Add person'}</Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {err.form ? <PlatformErrorNotice error={err.form} /> : null}
        <Labelled label="Name" htmlFor={`${uid}-n`} error={err.fields.name}>
          <input id={`${uid}-n`} value={name} onChange={(e) => { setName(e.target.value); err.drop('name') }} className={inputCls} autoFocus {...aria('name', `${uid}-n`)} />
        </Labelled>
        {!user && (
          <Labelled label="Username" htmlFor={`${uid}-u`} error={err.fields.username} hint="3–40 letters, digits, dots, dashes or underscores. Cannot be changed later.">
            <input id={`${uid}-u`} value={username} onChange={(e) => { setUsername(e.target.value); err.drop('username') }} className={`${inputCls} font-mono`} autoCapitalize="none" spellCheck={false} autoComplete="off" {...aria('username', `${uid}-u`)} />
          </Labelled>
        )}
        <fieldset>
          <legend className="text-sm font-medium text-ink-900">Role</legend>
          <div className="mt-1.5 flex flex-col gap-2">
            {(['field_officer', 'branch_manager', 'head_office', 'hr', 'org_admin'] as CustomerRole[]).map((r) => (
              <label key={r} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${role === r ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
                <input type="radio" name={`${uid}-role`} value={r} checked={role === r} onChange={() => setRole(r)} className="mt-0.5 accent-brand-600" />
                <span>
                  <span className="block text-sm font-medium">{ROLE_LABEL[r]}</span>
                  <span className="block text-xs text-ink-500">{ROLE_HINT[r]} Uses a {r === 'field_officer' ? 'field' : 'full'} licence.</span>
                </span>
              </label>
            ))}
          </div>
          {err.fields.role && <p className="mt-1 text-xs font-medium text-status-overdue">{err.fields.role}</p>}
        </fieldset>
        {role === 'field_officer' && (
          <Labelled
            label="Signs in as officer"
            htmlFor={`${uid}-o`}
            error={err.fields.person_record_id}
            hint={officers.length ? 'They see only the records assigned to this officer.' : 'There are no officer records yet. Install the BFSI Field Collection template, or add officers under All records.'}
          >
            <select id={`${uid}-o`} value={person} onChange={(e) => { setPerson(e.target.value); err.drop('person_record_id') }} className={inputCls} {...aria('person_record_id', `${uid}-o`)}>
              <option value="">Choose an officer…</option>
              {officers.map((o) => (
                <option key={o.id} value={o.id}>{o.name}{o.code ? ` (${o.code})` : ''}</option>
              ))}
            </select>
          </Labelled>
        )}
        <Labelled label="Google account email" htmlFor={`${uid}-e`} error={err.fields.email} hint={user?.sign_in?.google_linked ? 'Linked to their Google account. Changing it unlinks it.' : 'Optional. They sign in with “Continue with Google” using this address.'}>
          <input id={`${uid}-e`} type="email" inputMode="email" value={email} onChange={(e) => { setEmail(e.target.value); err.drop('email') }} className={inputCls} autoComplete="off" spellCheck={false} placeholder="name@gmail.com" {...aria('email', `${uid}-e`)} />
        </Labelled>
        <Labelled label="Mobile number" htmlFor={`${uid}-m`} error={err.fields.phone} hint="Optional. They sign in with a code sent by SMS. 10 digits, or international with +.">
          <input id={`${uid}-m`} type="tel" inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); err.drop('phone') }} className={inputCls} autoComplete="off" placeholder="98765 43210" {...aria('phone', `${uid}-m`)} />
        </Labelled>
        {!user && (
          <Labelled label="Password (optional with Google or mobile)" htmlFor={`${uid}-p`} error={err.fields.password} hint="At least 8 characters. Leave empty if they will use Google or their mobile number. Give it to them privately.">
            <input id={`${uid}-p`} type="text" value={password} onChange={(e) => { setPassword(e.target.value); err.drop('password') }} className={`${inputCls} font-mono`} autoComplete="new-password" spellCheck={false} {...aria('password', `${uid}-p`)} />
          </Labelled>
        )}
        {user && !isSelf && (
          <Toggle id={`${uid}-a`} checked={active} onChange={setActive} label="Can sign in" hint="Switching this off signs them out everywhere at once. Their records stay." />
        )}
        {user && <p className="text-xs text-ink-500">Changing the role, officer, email or mobile number signs this person out, so their next sign-in uses the new access.</p>}
      </form>
    </Dialog>
  )
}

function PasswordDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const err = useIssues()
  const formId = `${uid}-form`

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    if (password.length < 8) return err.setFields({ password: 'Use at least 8 characters.' })
    setBusy(true)
    try {
      await papi(`/auth/users/${user.id}/password`, { body: { password } })
      toast.show(`New password set for ${user.name}. They have been signed out everywhere.`)
      onClose()
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`New password for ${user.name}`}
      description="Their current sessions end, and they sign in again with the new password."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Set password</Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {err.form ? <PlatformErrorNotice error={err.form} /> : null}
        <Labelled label="New password" htmlFor={`${uid}-p`} error={err.fields.password} hint="At least 8 characters.">
          <input id={`${uid}-p`} type="text" value={password} onChange={(e) => { setPassword(e.target.value); err.drop('password') }} className={`${inputCls} font-mono`} autoComplete="new-password" spellCheck={false} autoFocus aria-invalid={!!err.fields.password || undefined} />
        </Labelled>
      </form>
    </Dialog>
  )
}
