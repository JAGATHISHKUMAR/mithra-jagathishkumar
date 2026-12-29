import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react'

// One switch for the whole website: whichever pause button is pressed, everything stops.
let paused = false
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }

export const useMotionPaused = () => useSyncExternalStore(subscribe, () => paused)
export function toggleMotion() {
  paused = !paused
  listeners.forEach((f) => f())
}

export const wantsLessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting))
    io.observe(ref.current)
    return () => io.disconnect()
  }, [ref])
  return seen
}
