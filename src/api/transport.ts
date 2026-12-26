import { apiOrigin, appOrigin } from './origins'
import { ensure, uuid } from './wire'

type Options = Pick<RequestInit, 'method' | 'headers' | 'body' | 'signal' | 'keepalive'>

export async function fetchApi(path: string, options: Options) {
  // V1 uses literal route segments, UUIDs, and a cursor or usage window.
  // Never resolve a caller-supplied URL against a credentialed origin.
  if (/^agent\/(?:devices|routes)\?/.test(path)) {
    const query = path.slice(path.indexOf('?') + 1)
    const anchor = /^(?:after|from)=(.+)$/.exec(query)
    ensure(
      options.method === 'GET' &&
        (query === 'online=1' || (anchor && uuid.safeParse(anchor[1]).success)),
    )
  } else {
    const monitor =
      /^agent\/monitoring\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\?period=(hour|day|week)(&before=[1-9]\d{0,18})?$/
    ensure(
      /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*(?:\?(?:after|limit)=[a-z0-9_-]+)?$/i.test(path) ||
        (options.method === 'GET' && monitor.test(path)),
    )
  }
  const configured = import.meta.env.VITE_DN7_API_ORIGIN as string | undefined
  const direct = configured === apiOrigin
  const origin = globalThis.location?.origin
  ensure(direct ? origin === appOrigin : !configured && origin !== appOrigin)
  const response = await fetch((direct ? apiOrigin : '') + '/api/v1/' + path, {
    ...options,
    credentials: direct ? 'include' : 'same-origin',
    mode: direct ? 'cors' : 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    // Preserve Origin for Server validation on Firefox same-origin POSTs.
    referrerPolicy: 'strict-origin',
  })
  ensure(!response.redirected)
  return response
}
