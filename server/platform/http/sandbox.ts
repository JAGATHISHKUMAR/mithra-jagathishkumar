/** Sandbox (Bible §37.6): try changes on a copy, then promote them for review. */
import { Router } from 'express'
import { enterSandbox, makeSandbox, promoteSandbox, sandboxChanges, sandboxStatus } from '../sandbox.ts'
import { adminOnly } from './util.ts'

export const sandboxRoutes = Router()

// ---------- Sandbox (Bible §37.6) ----------

sandboxRoutes.get('/sandbox', adminOnly, (_req, res) => res.json(sandboxStatus()))
/** Make the sandbox, or reset it to live. */
sandboxRoutes.post('/sandbox', adminOnly, (_req, res) => res.status(201).json(makeSandbox()))
/** A session in the sandbox for this admin; the app keeps the live session to come back to. */
sandboxRoutes.post('/sandbox/enter', adminOnly, (_req, res) => res.json(enterSandbox()))
sandboxRoutes.get('/sandbox/changes', adminOnly, (_req, res) => res.json(sandboxChanges()))
/** From inside the sandbox: stage its changes in a live changeset for the normal review and publishing. */
sandboxRoutes.post('/sandbox/promote', adminOnly, (_req, res) => res.json(promoteSandbox()))
