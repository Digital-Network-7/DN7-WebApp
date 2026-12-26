import type { Catalog } from '../api/models'
import { memoryLimit } from './download'
import { Task, type Selection, type Control } from './task'
import { current, type Target } from './wire'

interface State {
  links: Map<string, Target>
  failed: boolean
  visible: boolean
  view: 'browser' | 'tasks'
  focus?: Target
  listing?: Task
  jobs: Task[]
}

function empty(): State {
  return { links: new Map(), failed: false, visible: false, view: 'browser', jobs: [] }
}

export function matches(a: Target, b: Target) {
  return (
    a.device_id === b.device_id &&
    a.device_version === b.device_version &&
    a.identity_id === b.identity_id &&
    a.identity_version === b.identity_version &&
    a.relay_origin === b.relay_origin
  )
}

type FileInput = Exclude<Selection, { operation: 'list' }>

// The authenticated workspace owns the queue. Closing the file view, switching
// devices or closing an SSH tab must not dispose an authorized file transfer.
export class FileQueue {
  private state = empty()
  private destinations = new Set<FileSystemFileHandle>()
  private listeners = new Set<() => void>()
  private timer?: ReturnType<typeof setTimeout>
  private live = false
  constructor(private readonly api: Control) {}
  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  attach() {
    this.live = true
  }
  shutdown = () => {
    this.live = false
    clearTimeout(this.timer)
    this.timer = undefined
    const { listing, jobs } = this.state
    this.state = empty()
    listing?.cancel('cleanup')
    for (const job of jobs) job.cancel('cleanup')
  }
  private send(data: Partial<State> = {}) {
    if (!this.live) return
    this.state = { ...this.state, ...data }
    for (const listener of this.listeners) listener()
  }
  private update = (job: Task) => {
    if (!this.live || (this.state.listing !== job && !this.state.jobs.includes(job))) return
    if (job.phase === 'streaming' && job.transferred > 0n) {
      if (!this.timer)
        this.timer = setTimeout(() => {
          this.timer = undefined
          this.send()
        }, 100)
    } else this.send()
  }
  invalidate(catalog: Catalog) {
    const { listing, focus, jobs } = this.state
    const lost = focus && !current(focus, catalog)
    const retained = jobs.filter((job) => !job.blob || current(job.target, catalog))
    this.send({
      jobs: retained,
      links: new Map(),
      failed: false,
      ...(lost ? { focus: undefined, listing: undefined, view: 'tasks' } : {}),
    })
    if (lost) listing?.cancel('cleanup')
    for (const job of jobs) if (!current(job.target, catalog)) job.cancel('cleanup')
  }
  invalidateDevice(id: string) {
    const { links, focus, listing, jobs, visible } = this.state
    const selected = focus?.device_id === id
    const matching = jobs.filter((job) => job.target.device_id === id)
    if (!selected && !links.has(id) && !matching.length) return
    const remaining = new Map(links)
    remaining.delete(id)
    // Drop staged bytes, retain uncertain outcomes for read-only reconciliation.
    const retained = jobs.filter((job) => job.target.device_id !== id || !job.blob)
    this.send({
      jobs: retained,
      links: remaining,
      ...(selected
        ? {
            focus: undefined,
            listing: undefined,
            view: 'tasks',
            visible: visible && retained.length > 0,
          }
        : {}),
    })
    if (selected) listing?.cancel('cleanup')
    for (const job of matching) if (job.active) job.cancel('cleanup')
  }
  discover(links: Map<string, Target>, failed = false) {
    this.send({ links, failed })
  }
  get access() {
    const { links, focus } = this.state
    if (!focus) return
    const fresh = links.get(focus.device_id)
    if (fresh && matches(fresh, focus)) return fresh
  }
  get available() {
    return this.state.jobs.reduce((left, j) => left - j.reserved, BigInt(memoryLimit))
  }
  open(target: Target) {
    if (this.state.links.get(target.device_id) !== target) return
    const same = this.state.focus && matches(this.state.focus, target)
    if (same && (this.state.listing || !target.operations.includes('list'))) {
      this.show('browser')
      return
    }
    this.state.listing?.cancel('cleanup')
    this.send({ visible: true, view: 'browser', focus: target, listing: undefined })
    if (target.operations.includes('list')) this.browse(target, '')
  }
  show(view: State['view']) {
    this.send({ visible: true, view })
  }
  minimize = () => this.send({ visible: false })
  browse(target: Target, path: string) {
    if (this.access !== target || !target.operations.includes('list')) return
    const listing = new Task(target, { operation: 'list', path }, this.api, this.update)
    this.state.listing?.cancel('cleanup')
    this.send({ listing })
    void listing.start()
  }
  blocked(target: Target, path: string, operation: FileInput['operation']) {
    return this.state.jobs.some((job) => {
      if (!matches(target, job.target) || job.path !== path) return false
      // A separately authorized read can help inspect a possible publication.
      // It cannot resolve that upload or remove its protection against replay.
      if (
        operation === 'download' &&
        job.operation === 'upload' &&
        job.phase === 'uncertain' &&
        job.record?.phase === 'uncertain'
      )
        return false
      return job.active || job.canCheck || !!job.blob
    })
  }
  async start(target: Target, selection: FileInput) {
    if (selection.operation !== 'download' || !selection.handle)
      return this.accept(target, selection)
    const handle = selection.handle
    if (this.destinations.has(handle)) return 'localBusy'
    const earlier = [...this.destinations]
    this.destinations.add(handle)
    const release = () => {
      this.destinations.delete(handle)
    }
    try {
      for (const other of earlier)
        if (await handle.isSameEntry(other)) {
          release()
          return 'localBusy'
        }
      const result = this.accept(target, selection, release)
      if (result) release()
      return result
    } catch {
      release()
      return 'picker'
    }
  }
  private accept(target: Target, selection: FileInput, release?: () => void) {
    if (this.access !== target || !target.operations.includes(selection.operation)) return 'stale'
    if (this.blocked(target, selection.path, selection.operation)) return 'busy'
    if (selection.operation === 'download' && !selection.handle) {
      selection = { ...selection, available: this.available }
      if (selection.bytes && BigInt(selection.bytes) > this.available) return 'memory'
    }
    let job: Task
    try {
      job = new Task(target, selection, this.api, this.update)
    } catch {
      return 'invalid'
    }
    this.send({ jobs: [job, ...this.state.jobs], view: 'tasks' })
    void job.start().finally(release)
  }
  dismiss(task: Task) {
    if (task.active || task.canCheck) return
    this.send({ jobs: this.state.jobs.filter((job) => job !== task) })
  }
}
