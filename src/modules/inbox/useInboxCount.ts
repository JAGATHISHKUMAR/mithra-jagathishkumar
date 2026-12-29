import { useEffect, useState } from 'react'
import { papi } from '../../services/platform/api'

export type InboxCount = { unread: number; urgent: number }

const EVENT = 'mithra:inbox'

/** Tell every bell on the page that the counts changed (after reading messages). */
export const announceInbox = (c: InboxCount) => window.dispatchEvent(new CustomEvent<InboxCount>(EVENT, { detail: c }))

/** Unread messages for the signed-in person: read on load, every minute while the page is visible, and on return to the tab. */
export function useInboxCount(enabled: boolean): InboxCount | null {
  const [count, setCount] = useState<InboxCount | null>(null)
  useEffect(() => {
    if (!enabled) return
    let stop = false
    const read = () => {
      if (document.visibilityState !== 'visible') return
      papi<InboxCount>('/notifications/count').then((c) => !stop && setCount(c), () => {})
    }
    const onEvent = (e: Event) => setCount((e as CustomEvent<InboxCount>).detail)
    read()
    const timer = window.setInterval(read, 60_000)
    document.addEventListener('visibilitychange', read)
    window.addEventListener(EVENT, onEvent)
    return () => {
      stop = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener(EVENT, onEvent)
    }
  }, [enabled])
  return enabled ? count : null
}
