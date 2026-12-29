/**
 * Where the MITHRA API is. Empty for the web app (same origin; Vite proxies /api). The Android app sets
 * VITE_API_BASE (e.g. http://192.168.1.20:8787) because its pages are not served by Vite.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')
