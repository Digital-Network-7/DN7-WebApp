// Measure from before a request. A clock reversal cannot extend a grant.
export function stamp() {
  return { mono: performance.now(), wall: Date.now() }
}
export function elapsed(start: ReturnType<typeof stamp>) {
  const delta = Date.now() - start.wall
  const steady = performance.now() - start.mono
  return delta < 0 || steady < 0 ? Infinity : Math.max(delta, steady)
}
