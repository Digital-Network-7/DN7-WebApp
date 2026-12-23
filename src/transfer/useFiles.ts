import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react'
import type { Catalog, Session } from '../api/models'
import { TransferApi } from './api'
import { FileQueue } from './queue'
import { allowedOrigins, targets } from './wire'

const configured = (import.meta.env.VITE_DN7_TRANSFER_ALLOWLIST as string | undefined)?.trim()

export function useFiles(
  session: Session,
  catalog: Catalog | null,
  signOut: (expired: boolean) => void,
) {
  const owner = useMemo(() => {
    let live = false
    const api = new TransferApi(session.csrf_token, () => {
      if (live) signOut(true)
    })
    const queue = new FileQueue(api)
    const detach = () => {
      live = false
      queue.shutdown()
    }
    return {
      api,
      queue,
      detach,
      attach() {
        live = true
        queue.attach()
      },
    }
  }, [session, signOut])
  const { api, queue } = owner
  const state = useSyncExternalStore(queue.subscribe, queue.snapshot)

  useLayoutEffect(() => {
    owner.attach()
    window.addEventListener('pagehide', owner.detach)
    return () => {
      window.removeEventListener('pagehide', owner.detach)
      owner.detach()
    }
  }, [owner])
  useLayoutEffect(() => {
    if (configured && catalog) queue.invalidate(catalog)
  }, [catalog, queue])
  useEffect(() => {
    if (!catalog || !configured) return
    const request = new AbortController()
    const load = async () => {
      const permits = allowedOrigins(configured, window.location.hostname)
      const items = await api.capabilities(request.signal)
      if (!request.signal.aborted) queue.discover(targets(items, catalog, permits))
    }
    void load().catch(() => {
      if (!request.signal.aborted) queue.discover(new Map(), true)
    })
    return () => request.abort()
  }, [queue, api, catalog])
  return { queue, state }
}
