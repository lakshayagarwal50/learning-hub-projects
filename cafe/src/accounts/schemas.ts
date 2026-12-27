// What goes in and what comes out, for accounts.
import { z } from 'zod';
import { must, text } from '../fields.ts';
import { ROLES } from './roles.ts';

export const email = z.string(must('must be text')).trim().toLowerCase()
  .max(254, 'must have at most 254 characters')
  .meta({ format: 'email' }) // for /openapi.json
  .pipe(z.email('must be an email address'));

// Long, and otherwise free. Rules such as "one digit and one capital letter" only lead to Password1.
const newPassword = z.string(must('must be text')).normalize('NFC') // no trim: a space is a character like any other
  .min(15, 'must have at least 15 characters. A short sentence is easy to remember')
  .max(200, 'must have at most 200 characters')
  .refine((value) => value.isWellFormed(), 'must not contain half an emoji')
  .refine((value) => new Set(value).size >= 5, 'must have at least 5 different characters')
  .describe('At least 5 different characters');

// When logging in, we don't explain what a password must look like. It's right, or it isn't.
const password = z.string(must('must be text')).max(1000, 'must have at most 1000 characters').normalize('NFC');
const token = z.string(must('must be text'));

export const emailOnly = z.strictObject({ email }); // for signing up, and for a forgotten password
export const personName = text(80).min(1, 'must not be empty').regex(/[\p{L}\p{N}]/u, 'must contain a letter or a digit');
// The name comes here, and not with the address: what a stranger types in never gets into the account.
export const newAccount = z.strictObject({
  token,
  name: personName,
  password: newPassword,
});
export const reset = z.strictObject({ token, password: newPassword });
export const login = z.strictObject({ email, password });
export const googleConnect = z.strictObject({ password });
export const passwordChange = z.strictObject({ current: password, password: newPassword });

export const user = z.object({ id: z.string(), name: z.string(), email: z.string(), role: z.enum(ROLES) });

export type NewAccount = z.infer<typeof newAccount>;
export type Login = z.infer<typeof login>;
export type User = z.infer<typeof user>;
