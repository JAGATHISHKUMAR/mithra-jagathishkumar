/** Inbox and how each person is reached: channels, quiet hours, push devices, a test message, the delivery log. */
import { Router } from 'express'
import { currentActor } from '../db.ts'
import { deliver, inbox, inboxCount, markAllRead, markRead, templateStats } from '../notifications.ts'
import { DeviceBody, forgetDevice, registerDevice } from '../fcm.ts'
import { CHANNEL_KEYS, deliveryLog, myPreferences, PrefsBody, setPreferences, subscribe, SubscriptionBody, unsubscribe } from '../channels.ts'
import { p, invalid, adminOnly } from './util.ts'

export const notificationsRoutes = Router()

// ---------- Inbox (Bible Ch.19): the signed-in person's own messages ----------
notificationsRoutes.get('/notifications', (req, res) => res.json(inbox(req.query as Record<string, string>)))
notificationsRoutes.get('/notifications/count', (_req, res) => res.json(inboxCount()))
notificationsRoutes.post('/notifications/read-all', (_req, res) => res.json(markAllRead()))
notificationsRoutes.post('/notifications/:id/read', (req, res) => res.json(markRead(p(req.params.id))))
notificationsRoutes.get('/notifications/stats/:key', adminOnly, (req, res) => res.json(templateStats(p(req.params.key))))

// Each person's channels, quiet hours and digest; their devices for push; a test message; the delivery log for admins.
notificationsRoutes.get('/notifications/preferences', (_req, res) => res.json(myPreferences()))
notificationsRoutes.put('/notifications/preferences', (req, res) => {
  const body = PrefsBody.safeParse(req.body ?? {})
  if (!body.success) throw invalid('Send { channels, quiet, digest_hour }.', body.error)
  res.json(setPreferences(body.data))
})
notificationsRoutes.post('/notifications/push', (req, res) => {
  const body = SubscriptionBody.safeParse(req.body ?? {})
  if (!body.success) throw invalid('Send the browser push subscription { endpoint, keys: { p256dh, auth } }.', body.error)
  res.json(subscribe(body.data, req.headers['user-agent']))
})
notificationsRoutes.delete('/notifications/push', (req, res) => res.json(unsubscribe(String(req.body?.endpoint ?? ''))))
// The Android app registers its Firebase token after sign-in, and forgets it on sign-out.
notificationsRoutes.post('/notifications/app-device', (req, res) => {
  const body = DeviceBody.safeParse(req.body)
  if (!body.success) throw invalid('Send the app’s Firebase registration { token }.', body.error)
  res.json(registerDevice(body.data))
})
notificationsRoutes.delete('/notifications/app-device', (req, res) => res.json(forgetDevice(String(req.body?.token ?? ''))))
notificationsRoutes.post('/notifications/test', (_req, res) => {
  const at = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  res.json(deliver([currentActor().id], { title: `Test message (${at})`, body: 'If you can read this, MITHRA can reach you here.', urgency: 'urgent', source: 'system:test', link: '/inbox', channels: CHANNEL_KEYS }))
})
notificationsRoutes.get('/notifications/deliveries', adminOnly, (req, res) => res.json(deliveryLog(Number(req.query.limit ?? 100) || 100)))
