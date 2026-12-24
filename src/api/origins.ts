export const appOrigin = 'https://app.dn7.cn'
export const apiOrigin = 'https://api.dn7.cn'

const reservedHosts = new Set([new URL(apiOrigin).hostname, new URL(appOrigin).hostname])

// Cookies are scoped by host, not port. In particular a WebSocket handshake
// can carry cookies for its destination even though the app supplies no headers.
export function sessionHost(hostname: string, webHostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return host === webHostname.toLowerCase().replace(/\.$/, '') || reservedHosts.has(host)
}
