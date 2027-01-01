/**
 * Mappls InTouch: for the organisations listed in INTOUCH_ORGS, the Android app also shares the work day with the
 * InTouch dashboard, through the InTouch SDK (android/app/.../Intouch.java). MITHRA's own tracking does not depend on it.
 *
 * The SDK needs the InTouch client ID and secret on the phone. They stay out of the APK: the phone gets them from here,
 * and only while its user has a work day open that a phone records. One InTouch account serves the whole server and
 * anyone can sign up for MITHRA, so no organisation gets them unless it is listed.
 */
import { Router } from 'express'
import { currentActor, tenantId } from '../db.ts'
import { currentDay } from './workday.ts'

function config() {
  const client_id = process.env.INTOUCH_CLIENT_ID?.trim()
  const client_secret = process.env.INTOUCH_CLIENT_SECRET?.trim()
  const orgs = (process.env.INTOUCH_ORGS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return client_id && client_secret && orgs.includes(tenantId()) ? { client_id, client_secret } : null
}

/** Whether this organisation's phones share the work day with InTouch (people are told before they start the day). */
export const sharesWithIntouch = () => config() !== null

export const intouchRouter = Router()

intouchRouter.get('/day/intouch', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  const c = config()
  const me = currentActor().id
  const day = c ? currentDay(me) : undefined
  if (!c || !day || day.ended_at || day.source !== 'phone') return void res.json({ enabled: false })
  // The user id, not the name: InTouch does not need to know who it is.
  res.json({ enabled: true, ...c, device: me })
})
