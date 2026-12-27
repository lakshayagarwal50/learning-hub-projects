// What goes in and what comes out, in one place. The checks, the types and /openapi.json are all made from this.
import { z } from 'zod';

// One message if the field isn't there, and another if it's the wrong kind of thing.
const must = (message: string) => ({ error: (issue: { input?: unknown }) => (issue.input === undefined ? 'is missing' : message) });

// trim and normalize come first, so that the limits count what's really saved. é becomes one character.
const text = (max: number) => z.string(must('must be text')).trim().normalize('NFC')
  .max(max, `must have at most ${max} characters`)
  .refine((value) => value.isWellFormed() && !/\p{Cc}/u.test(value), 'must not contain control characters or half an emoji')
  .describe('No control characters, such as line breaks'); // JSON Schema has no word for the rule above, so it's said in a sentence

const fields = {
  name: text(80).min(1, 'must not be empty').regex(/[\p{L}\p{N}]/u, 'must contain a letter or a digit'),
  description: text(300),
  priceInPaise: z.int(must('must be a whole number')).min(1, 'must be at least 1').max(1_000_000, 'must be at most 1000000'),
  vegetarian: z.boolean(must('must be true or false')),
  soldOut: z.boolean(must('must be true or false')),
  category: z.string(must('must be text, such as "snacks"')),
};

// The defaults are only here. A change with defaults would quietly put a sold-out dish back on sale.
export const newDish = z.strictObject({
  ...fields,
  description: fields.description.default(''),
  soldOut: fields.soldOut.default(false),
});
export const dishChange = z.strictObject(fields).partial().refine((change) => Object.keys(change).length > 0, 'Send at least one field');

const flag = z.enum(['true', 'false'], { error: 'must be true or false' }).transform((value) => value === 'true');
export const dishFilter = z.strictObject({
  vegetarian: flag,
  soldOut: flag,
  category: z.string(),
  search: z.string().normalize('NFC').trim() // the same spelling as in the database
    .min(1, 'must not be empty')
    .max(50, 'must have at most 50 characters')
    .regex(/^\P{Cc}*$/u, 'must not contain control characters'), // MongoDB can't search for \0
}).partial();

export const category = z.object({ slug: z.string(), name: z.string() });
export const dish = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  priceInPaise: z.int(),
  vegetarian: z.boolean(),
  soldOut: z.boolean(),
  category: category.nullable(), // null if its category is gone
});

export type NewDish = z.infer<typeof newDish>;
export type DishChange = z.infer<typeof dishChange>;
export type DishFilter = z.infer<typeof dishFilter>;
export type Category = z.infer<typeof category>;
export type Dish = z.infer<typeof dish>;
