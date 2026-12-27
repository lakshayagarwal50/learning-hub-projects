// Pieces that several schemas are made of.
import { z } from 'zod';

// One message if the field isn't there, and another if it's the wrong kind of thing.
export const must = (message: string) => ({ error: (issue: { input?: unknown }) => (issue.input === undefined ? 'is missing' : message) });

// trim and normalize come first, so that the limits count what's really saved. é becomes one character.
export const text = (max: number) => z.string(must('must be text')).trim().normalize('NFC')
  .max(max, `must have at most ${max} characters`)
  .refine((value) => value.isWellFormed() && !/\p{Cc}/u.test(value), 'must not contain control characters or half an emoji')
  .describe('No control characters, such as line breaks'); // JSON Schema has no word for the rule above, so it's said in a sentence
