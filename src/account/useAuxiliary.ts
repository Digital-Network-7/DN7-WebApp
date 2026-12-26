import { useCallback, useEffect, useRef, useState } from 'react'
import type { Session, SignOut } from '../api/models'
import { ApiProblem, type RefreshAddress } from '../api/client'
import {
  cancelAuxiliary,
  loadAuxiliary,
  startAuxiliary,
  submitAuxiliary,
  type AuxiliaryStatus,
  type Proof,
} from './auxiliary'
import { secondsLeft } from './verified'

export function useAuxiliary(session: Session, signOut: SignOut, refreshAddress: RefreshAddress) {
  const [status, setStatus] = useState<AuxiliaryStatus>()
  const [proof, setProof] = useState<Proof>()
  const [seconds, setSeconds] = useState(0)
  const [cancelled, setCancelled] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<unknown>()
  const active = useRef<AbortController | null>(null)
  const run = useCallback(
    async (action: (signal: AbortSignal) => Promise<void>) => {
      if (active.current) return
      const operation = new AbortController()
      active.current = operation
      setBusy(true)
      setCancelled(false)
      setError(undefined)
      try {
        await action(operation.signal)
      } catch (error) {
        if (operation.signal.aborted) return
        if (error instanceof ApiProblem && error.isExpired) signOut(true)
        else setError(error)
      } finally {
        if (active.current === operation) {
          active.current = null
          setBusy(false)
        }
      }
    },
    [signOut],
  )
  const read = useCallback(
    async (signal: AbortSignal, check?: RefreshAddress) => {
      setStatus(undefined)
      setProof(undefined)
      const reply = await loadAuxiliary(session, signal, check)
      if (!signal.aborted) setStatus(reply)
    },
    [session],
  )
  const refresh = useCallback(
    () => run((signal) => read(signal, refreshAddress)),
    [run, read, refreshAddress],
  )
  useEffect(() => {
    void refresh()
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [refresh])
  useEffect(() => {
    if (!proof) return
    const tick = () => {
      const left = secondsLeft(proof)
      setSeconds(left)
      if (!left && !active.current) {
        setProof(undefined)
        setError(new ApiProblem('proof_expired'))
      }
    }
    tick()
    const timer = window.setInterval(tick, 500)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [proof])
  function start(input: Parameters<typeof startAuxiliary>[1]) {
    if (!status || proof || (status.pending ? status.pending.stage !== 'review' : !status.eligible))
      return
    void run(async (signal) => {
      const attempt = await startAuxiliary(
        session,
        input,
        status.pending?.request_id ?? null,
        signal,
      )
      if (signal.aborted) return
      setSeconds(secondsLeft(attempt))
      setProof(attempt)
    })
  }
  // A lost final reply may have already invalidated this login. Re-read
  // once, never resend a mutating request or infer success from expiry.
  async function reconcile(error: unknown, signal: AbortSignal, final: boolean) {
    if (signal.aborted) return
    if (error instanceof ApiProblem) {
      if (error.isExpired) throw error
      if (['verification_invalid', 'invalid_input', 'rate_limited'].includes(error.code))
        throw error
      if (['proof_expired', 'operation_conflict', 'address_changed'].includes(error.code)) {
        setProof(undefined)
        setStatus(undefined)
        throw error
      }
    }
    try {
      await read(signal)
    } catch (check) {
      if (check instanceof ApiProblem && check.isExpired) {
        if (final && !signal.aborted) signOut(true, 'auxiliary_unknown')
        else throw check
        return
      }
    }
    throw new ApiProblem('auxiliary_unknown')
  }
  function submit(emailCode: string, recoveryCode?: string) {
    if (!proof) return
    void run(async (signal) => {
      try {
        const reply = await submitAuxiliary(session, proof, emailCode, recoveryCode, signal)
        if (signal.aborted) return
        setProof(undefined)
        if (reply) setStatus(reply)
        else signOut(false, 'auxiliary')
      } catch (error) {
        await reconcile(error, signal, proof.request_id !== null)
      }
    })
  }
  function cancel() {
    const id = status?.pending?.request_id
    if (!id) return
    void run(async (signal) => {
      try {
        await cancelAuxiliary(session, id, signal)
      } catch (error) {
        await reconcile(error, signal, false)
        return
      }
      if (signal.aborted) return
      setCancelled(true)
      await read(signal)
    })
  }
  return { busy, status, proof, seconds, error, cancelled, refresh, cancel, start, submit }
}
