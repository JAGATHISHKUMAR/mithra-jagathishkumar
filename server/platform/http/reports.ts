/** Reports (Bible Ch.21): run as the person viewing them. */
import { Router } from 'express'
import { parse } from '../auth.ts'
import { needScreen } from '../access.ts'
import { ComboBody, createCombo, deleteCombo, listCombos, runCombo } from '../reportCombos.ts'
import { listReports, previewReport, reportRecords, runReport } from '../reports.ts'
import { p, adminOnly } from './util.ts'

export const reportsRoutes = Router()

// ---------- Reports (Bible Ch.21): run as the person viewing them ----------
const Range = (q: Record<string, unknown>) => ({ from: typeof q.from === 'string' ? q.from : undefined, to: typeof q.to === 'string' ? q.to : undefined })
reportsRoutes.use('/reports', (_req, _res, next) => { needScreen('reports'); next() })
reportsRoutes.get('/reports', (_req, res) => res.json(listReports()))
// Combined charts: before /reports/:object/:name, which would otherwise take /reports/combined/:id.
reportsRoutes.get('/reports/combined', (_req, res) => res.json(listCombos()))
reportsRoutes.post('/reports/combined', adminOnly, (req, res) => res.status(201).json({ combo: createCombo(parse(ComboBody, req.body)) }))
reportsRoutes.get('/reports/combined/:id', (req, res) => res.json({ result: runCombo(p(req.params.id), Range(req.query as Record<string, unknown>)) }))
reportsRoutes.delete('/reports/combined/:id', adminOnly, (req, res) => res.json(deleteCombo(p(req.params.id))))
reportsRoutes.post('/reports/preview', adminOnly, (req, res) => res.json({ result: previewReport(req.body?.definition, Range(req.body ?? {})) }))
reportsRoutes.get('/reports/:object/:name/records', (req, res) => {
  const q = req.query as Record<string, unknown>
  res.json(reportRecords(p(req.params.object), p(req.params.name), Range(q), typeof q.row === 'string' ? q.row : null, typeof q.col === 'string' ? q.col : null))
})
reportsRoutes.get('/reports/:object/:name', (req, res) => res.json({ result: runReport(p(req.params.object), p(req.params.name), Range(req.query as Record<string, unknown>)) }))
