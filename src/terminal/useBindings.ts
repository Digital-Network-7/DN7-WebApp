import { useEffect, useState } from 'react'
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

  useEffect(() => {
    if (!catalog || !endpoints?.trim()) return
    let stale = false
    const owner = catalog
    async function load() {
      const [{ Gateway }, { policy }] = await Promise.all([import('./gateway'), import('./wire')])
      const permits = policy(endpoints!, window.location.hostname)
      const authority = new Gateway(session.csrf_token, () => {
        if (!stale) signOut(true)
      })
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
  }, [session, catalog, signOut])

  return {
    failed: data?.owner === catalog && data?.failed,
    candidate: (device: Device) =>
      data?.owner === catalog ? data?.links.get(device.id) : undefined,
  }
}
