/** Field evidence: photos and signatures (Bible §13.2). */
import express, { Router } from 'express'
import { fileBytes, fileInfo, MAX_FILE_BYTES, saveFile } from '../files.ts'
import { PlatformError } from '../registry.ts'
import { p } from './util.ts'

export const filesRoutes = Router()

// ---------- Field evidence: photos and signatures (Bible §13.2) ----------
// The image is the request body; where and when it was taken ride in the query (kind, lat, lng, accuracy, captured_at).
filesRoutes.post('/files', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_FILE_BYTES + 1 }), (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new PlatformError(415, 'FILE_TYPE', 'Send the image itself as the body, as image/jpeg, image/png or image/webp.')
  res.status(201).json({ file: saveFile(req.body, req.query as Record<string, unknown>) })
})
filesRoutes.get('/files/:id/info', (req, res) => res.json({ file: fileInfo(p(req.params.id)) }))
filesRoutes.get('/files/:id', (req, res) => {
  const f = fileBytes(p(req.params.id))
  res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" })
  res.send(Buffer.from(f.bytes))
})
