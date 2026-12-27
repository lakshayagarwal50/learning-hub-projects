// The life of an order. Everything about it is in this one table.
export const STATUSES = ['placed', 'cooking', 'ready', 'collected', 'not_collected', 'cancelled', 'refused', 'expired'] as const;
export type Status = (typeof STATUSES)[number];
export const OPEN: Status[] = ['placed', 'cooking', 'ready']; // one of these per customer

const MINUTE = 60 * 1000;
export const EXPIRES_AFTER = 15 * MINUTE; //  if nobody accepts it
export const NOT_COLLECTED_AFTER = 30 * MINUTE; // counted from ready
export const MISSED_LIMIT = 2; // orders that weren't collected, and then no more ordering ahead

// Where an order may come from, to get there. Nobody can ask for placed or expired.
export const NEXT = {
  cooking: { staff: ['placed'], customer: [] },
  ready: { staff: ['cooking'], customer: [] },
  collected: { staff: ['ready', 'not_collected'], customer: [] },
  not_collected: { staff: ['ready'], customer: [] },
  cancelled: { staff: ['placed', 'cooking', 'ready'], customer: ['placed'] },
  refused: { staff: ['placed'], customer: [] },
} as const satisfies Partial<Record<Status, Record<'staff' | 'customer', readonly Status[]>>>;

export type NewStatus = keyof typeof NEXT;
