import type { Membership } from '../src/account/membership'
import type { Session } from '../src/api/models'

export const profile: Session = {
  user: {
    id: 'fe477152-60a1-4acb-8f1e-795f379f6d54',
    email: 'reader@example.invalid',
    plan: 'free',
  },
  csrf_token: 'test-only-session',
}
export function example(plan: Session['user']['plan'] = 'free'): Membership {
  const start = Date.UTC(2026, 10, 1) / 1000
  const end = Date.UTC(2026, 11, 1) / 1000
  return {
    plan,
    revision: 1,
    starts_at: start,
    ends_at: plan === 'free' ? null : end,
    period: { starts_at: start, ends_at: end },
    usage: null,
    plans: [
      {
        plan: 'ultra',
        monthly_fen: 990,
        yearly_fen: 9900,
        speed_mbps: 30,
        priority: 1,
        monthly_high_speed_bytes: null,
        overage_kbps: null,
      },
      {
        plan: 'free',
        monthly_fen: 0,
        yearly_fen: 0,
        speed_mbps: 10,
        priority: 3,
        monthly_high_speed_bytes: null,
        overage_kbps: null,
      },
      {
        plan: 'pro',
        monthly_fen: 99,
        yearly_fen: 990,
        speed_mbps: 30,
        priority: 2,
        monthly_high_speed_bytes: null,
        overage_kbps: null,
      },
    ],
  }
}
export function measured(): Membership {
  const v = example('pro')
  v.plans[2]!.monthly_high_speed_bytes = '8388608'
  v.plans[2]!.overage_kbps = 1024
  v.usage = {
    uploaded_bytes: '1048576',
    downloaded_bytes: '5242880',
    high_speed_bytes: '4194304',
    reserved_bytes: '131072',
    as_of: v.starts_at + 1234,
  }
  return v
}
