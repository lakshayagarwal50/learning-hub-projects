// What an order looks like on its way in and out.
import { z } from 'zod';
import { must, text } from '../fields.ts';
import { NEXT, STATUSES, type NewStatus } from './status.ts';

const quantity = z.int(must('must be a whole number')).min(1, 'must be at least 1').max(20, 'must be at most 20');
const wanted = z.strictObject({ dish: z.string(must('must be the id of a dish')).max(100, 'is not the id of a dish').toLowerCase(), quantity }, must('must be a list of dishes and quantities'));

export const idempotencyKey = z.string().min(1).max(100).regex(/^[!-~]+$/); // letters, digits and signs, without spaces
export const newOrder = z.strictObject({
  items: z.array(wanted, must('must be a list of dishes and quantities')).min(1, 'must not be empty').max(20, 'must have at most 20 dishes')
    .refine((items) => new Set(items.map(({ dish }) => dish)).size === items.length, 'must have each dish only once, with a quantity'),
  totalInPaise: z.int(must('must be a whole number')), // what the customer has seen. Only compared, never believed
  phone: z.string(must('must be a phone number')).trim().regex(/^\+?\d(?:[ -]?\d){6,14}$/, 'must be a phone number with 7 to 15 digits'),
  note: text(200).default(''),
});

const WANTED = Object.keys(NEXT) as [NewStatus, ...NewStatus[]];
export const statusChange = z.strictObject({ status: z.enum(WANTED, must(`must be one of ${WANTED.join(', ')}`)) });

export const orderFilter = z.strictObject({
  status: z.enum(STATUSES, { error: `must be one of ${STATUSES.join(', ')}` }).optional(),
  limit: z.string().regex(/^([1-9]\d?|100)$/, 'must be a whole number from 1 to 100').default('20').transform(Number),
  cursor: z.string().optional(),
});

const item = z.object({ dish: z.string(), name: z.string(), priceInPaise: z.int(), quantity: z.int() });
export const order = z.object({
  id: z.string(),
  status: z.enum(STATUSES),
  items: z.array(item),
  totalInPaise: z.int(),
  note: z.string(),
  placedAt: z.iso.datetime(),
  readyAt: z.iso.datetime().nullable(),
  customer: z.object({ name: z.string(), phone: z.string() }).optional(), // only for staff
});
export const orderPage = z.object({ orders: z.array(order), nextCursor: z.string().nullable() });
export const blockedCustomer = z.object({ id: z.string(), name: z.string(), notCollected: z.int() });

export type NewOrder = z.infer<typeof newOrder>;
export type OrderFilter = z.infer<typeof orderFilter>;
export type Order = z.infer<typeof order>;
export type OrderPage = z.infer<typeof orderPage>;
export type BlockedCustomer = z.infer<typeof blockedCustomer>;
