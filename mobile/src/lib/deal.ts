import type { Transaction } from './types'

/** Index of the furthest step reached: 0 agreed · 1 planned · 2 plan confirmed · 3 exchanged (one side) · 4 complete. */
export function stepIndex(t: Pick<Transaction, 'status' | 'exchange' | 'seller_confirmed_at' | 'buyer_confirmed_at'>): number {
  if (t.status === 'completed') return 4
  if (t.seller_confirmed_at || t.buyer_confirmed_at) return 3
  if (t.exchange.confirmed_at) return 2
  if (t.exchange.proposed_by) return 1
  return 0
}
