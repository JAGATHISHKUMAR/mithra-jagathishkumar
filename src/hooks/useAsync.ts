import { useEffect, useState } from 'react'

export type AsyncState<T> = { status: 'idle' } | { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; error: unknown }

/**
 * Runs `run` whenever `key` changes (pass `null` to stay idle). Ignores answers to superseded keys.
 * `retry()` runs it again for the same key.
 */
export function useAsync<T>(key: string | null, run: () => Promise<T>): AsyncState<T> & { retry: () => void } {
  const [state, setState] = useState<{ key: string | null; attempt: number; value: AsyncState<T> }>({ key: null, attempt: 0, value: { status: 'idle' } })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (key === null) return
    let live = true
    // Promise.resolve().then: a synchronous throw inside `run` also ends up as an error state.
    Promise.resolve().then(run).then(
      (data) => live && setState({ key, attempt, value: { status: 'ok', data } }),
      (error) => live && setState({ key, attempt, value: { status: 'error', error } }),
    )
    return () => {
      live = false
    }
    // `run` is a new function every render; `key` is what identifies the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  const value: AsyncState<T> = key === null ? { status: 'idle' } : state.key === key && state.attempt === attempt ? state.value : { status: 'loading' }
  return { ...value, retry: () => setAttempt((a) => a + 1) }
}
