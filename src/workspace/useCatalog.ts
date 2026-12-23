import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem, catalog } from '../api/client'
import type { Catalog, Device, Identity, Session } from '../api/models'
import type { Selection } from './util'

function upsert<T extends Device | Identity>(all: T[], updated: T) {
  return all.some((item) => item.id === updated.id)
    ? all.map((item) => (item.id === updated.id ? updated : item))
    : [...all, updated]
}

export function useCatalog(session: Session, signOut: (expired: boolean) => void) {
  const [snapshot, setSnapshot] = useState<Catalog | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [refreshing, setRefreshing] = useState(true)
  const request = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    request.current?.abort()
    const current = new AbortController()
    request.current = current
    setRefreshing(true)
    setError(null)
    try {
      const data = await catalog(session, current.signal)
      if (!current.signal.aborted) setSnapshot(data)
    } catch (e) {
      if (current.signal.aborted) return
      if (e instanceof ApiProblem && e.isExpired) signOut(true)
      else setError(e)
    } finally {
      if (!current.signal.aborted) setRefreshing(false)
    }
  }, [session, signOut])
  useEffect(() => {
    void refresh()
    return () => request.current?.abort()
  }, [refresh])

  // Never let a slow list request overwrite a confirmed mutation.
  function commit(change: Selection, remove: boolean) {
    request.current?.abort()
    setRefreshing(false)
    setError(null)
    setSnapshot((previous) => {
      if (!previous) return previous
      if (change.kind === 'devices')
        return {
          ...previous,
          devices: remove
            ? previous.devices.filter((device) => device.id !== change.item.id)
            : upsert(previous.devices, change.item),
        }
      return {
        ...previous,
        identities: remove
          ? previous.identities.filter((identity) => identity.id !== change.item.id)
          : upsert(previous.identities, change.item),
      }
    })
  }
  return { snapshot, error, refreshing, refresh, commit }
}
