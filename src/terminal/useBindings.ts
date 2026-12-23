import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiProblem } from '../api/client'
import { readKey } from '../hostkeys/api'
import { sameReview } from '../hostkeys/model'
import { reselect } from './actions'
import type { Catalog, Device, Session } from '../api/models'
import type { Launch } from './Tabs'
import { endpoint } from '../workspace/util'

interface Bindings {
  owner: Catalog
  links: Map<string, Launch>
  failed: boolean
}
const endpoints = import.meta.env.VITE_DN7_RELAY_ALLOWLIST as string | undefined

export function useBindings(
  session: Session,
  catalog: Catalog | null,
  signOut: (expired: boolean) => void,
) {
  const [data, setData] = useState<Bindings | null>(null)
  // A granted tab outlives its discovery request and the reconnect button.
  // Expiration must still close this workspace, never a later login.
  const ownerSession = useRef<Session | undefined>(undefined)
  useEffect(() => {
    ownerSession.current = session
    return () => {
      ownerSession.current = undefined
    }
  }, [session])
  const expired = useCallback(() => {
    if (ownerSession.current === session) signOut(true)
  }, [session, signOut])

  useEffect(() => {
    if (!catalog || !endpoints?.trim()) return
    let stale = false
    const owner = catalog
    async function load() {
      const [{ Gateway }, { policy }] = await Promise.all([import('./gateway'), import('./wire')])
      const permits = policy(endpoints!, window.location.hostname)
      const authority = new Gateway(session.csrf_token, expired)
      const grants = await authority.capabilities()
      if (stale) return
      const links = new Map<string, Launch>()
      const identities = new Map(owner.identities.map((item) => [item.id, item]))
      const hosts = new Map(owner.devices.map((item) => [item.id, item]))
      for (const grant of grants) {
        const device = hosts.get(grant.device_id)
        const profile = identities.get(grant.identity_id)
        if (
          !device ||
          !profile ||
          device.identity_id !== profile.id ||
          device.version !== grant.device_version ||
          profile.version !== grant.identity_version ||
          !permits(grant.relay_url)
        )
          continue
        links.set(device.id, {
          title: device.name,
          subtitle: profile.username + '@' + endpoint(device),
          deviceId: device.id,
          identityId: profile.id,
          approval: grant,
          endpoint: grant.relay_url,
          permits,
          authority,
        })
      }
      setData({ owner, links, failed: false })
    }
    void load().catch(() => {
      if (!stale) setData({ owner, links: new Map(), failed: true })
    })
    return () => {
      stale = true
    }
  }, [session, catalog, expired])

  async function reconnect(source: Launch, stop: AbortSignal): Promise<Launch> {
    const { approval, permits } = source
    const device = catalog?.devices.find((item) => item.id === source.deviceId)
    const identity = catalog?.identities.find((item) => item.id === source.identityId)
    if (
      !approval ||
      !device ||
      !identity ||
      device.identity_id !== identity.id ||
      device.version !== approval.device_version ||
      identity.version !== approval.identity_version
    )
      throw new ApiProblem('session_denied')
    const { Gateway } = await import('./gateway')
    stop.throwIfAborted()
    const authority = new Gateway(session.csrf_token, expired)
    const grants = await authority.capabilities(stop)
    const endpoint = reselect(approval, grants, permits)
    if (!endpoint) throw new ApiProblem('session_denied')
    try {
      // The review may have been withdrawn and reissued in another tab.
      // The last read also verifies that the login has not been replaced.
      const current = await readKey(session, { device, identity }, stop)
      if (!sameReview(source.review, current)) throw new ApiProblem('session_denied')
    } catch (error) {
      if (!stop.aborted && error instanceof ApiProblem && error.isExpired) expired()
      throw error
    }
    stop.throwIfAborted()
    return {
      title: source.title,
      subtitle: source.subtitle,
      deviceId: source.deviceId,
      identityId: source.identityId,
      approval,
      review: source.review,
      endpoint,
      permits,
      authority,
    }
  }
  return {
    reconnect,
    failed: data?.owner === catalog && data?.failed,
    candidate: (device: Device) =>
      data?.owner === catalog ? data?.links.get(device.id) : undefined,
  }
}
