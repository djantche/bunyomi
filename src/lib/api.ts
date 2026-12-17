'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Api, ApiMethod, ApiResponse, AppError, AppEvent } from '../../shared/types'
import { t } from '../../shared/i18n'

interface Bridge {
  invoke(method: string, args: unknown[]): Promise<ApiResponse<unknown>>
  on(listener: (event: AppEvent, payload: unknown) => void): () => void
}

declare global {
  interface Window {
    bunyomi?: Bridge
  }
}

export class ApiError extends Error {
  constructor(readonly info: AppError) {
    super(info.message)
  }
}

export async function call<M extends ApiMethod>(method: M, ...args: Parameters<Api[M]>): Promise<ReturnType<Api[M]>> {
  if (!window.bunyomi) throw new ApiError({ type: 'error', message: t('Open the app with Electron.') })
  const response = await window.bunyomi.invoke(method, args)
  if (!response.ok) throw new ApiError(response.error)
  return response.value as ReturnType<Api[M]>
}

export const toAppError = (error: unknown): AppError =>
  error instanceof ApiError ? error.info : { type: 'error', message: (error as Error).message }

export function useEvent(event: AppEvent, listener: (payload: any) => void): void {
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => window.bunyomi?.on((name, payload) => name === event && latest.current(payload)), [event])
}

export interface Query<T> {
  data: T | undefined
  error: AppError | null
  loading: boolean
  reload: () => void
  setData: (value: T) => void
}

const REFRESH = 'bunyomi:refresh'
/** Recharge toutes les données affichées. */
export const refreshQueries = () => window.dispatchEvent(new Event(REFRESH))

/** Charge des données et recharge quand [deps] changent ou sur les évènements donnés. */
export function useQuery<T>(load: () => Promise<T>, deps: unknown[], events: AppEvent[] = []): Query<T> {
  const [state, setState] = useState<{ data?: T; error: AppError | null; loading: boolean }>({
    error: null,
    loading: true,
  })
  const [version, setVersion] = useState(0)
  const key = JSON.stringify(deps)
  const previousKey = useRef(key)
  const loader = useRef(load)
  loader.current = load

  useEffect(() => {
    let alive = true
    // Un simple rechargement garde l'affichage ; changer de sujet l'efface
    const same = previousKey.current === key
    previousKey.current = key
    setState((s) => ({ data: same ? s.data : undefined, error: null, loading: true }))
    loader.current().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error) => alive && setState((s) => ({ data: s.data, error: toAppError(error), loading: false })),
    )
    return () => {
      alive = false
    }
  }, [key, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  useEffect(() => {
    window.addEventListener(REFRESH, reload)
    return () => window.removeEventListener(REFRESH, reload)
  }, [reload])
  const eventKey = events.join()
  useEffect(() => {
    if (!eventKey) return
    return window.bunyomi?.on((name) => eventKey.split(',').includes(name) && reload())
  }, [eventKey, reload])

  const setData = useCallback((data: T) => setState({ data, error: null, loading: false }), [])
  return { data: state.data, error: state.error, loading: state.loading, reload, setData }
}
