// What users, sessions and links look like in the database.
import { Schema, type Connection, type InferSchemaType } from 'mongoose';
import { ROLES } from './roles.ts';

const strictness = { strict: 'throw', strictQuery: 'throw' } as const;

const userSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, select: false }, // has to be asked for by name. Missing: this person only comes with Google
  googleId: { type: String, index: { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } } }, // Google's permanent number for this person
  role: { type: String, required: true, enum: ROLES, default: 'customer' }, // nobody can choose it when signing up
  // Goes up with every new password, every new role, and with "log out everywhere". Sessions and links remember the number
  // from when they were made. If it's a different one now, they're worthless.
  version: { type: Number, required: true, default: 0 },
}, strictness);

const sessionSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  version: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }, // MongoDB clears it away, up to a minute or so later
}, strictness);

const linkSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  purpose: { type: String, required: true, enum: ['signup', 'reset'] },
  email: { type: String, required: true, index: true },
  user: { type: Schema.Types.ObjectId, ref: 'User' }, // for a new password, if there's an account
  version: { type: Number, required: true }, //          the user's version when the link was made
  expiresAt: { type: Date, required: true, expires: 0 },
}, strictness);

export type UserDoc = InferSchemaType<typeof userSchema>;

export function accountModels(connection: Connection) {
  return {
    User: connection.model('User', userSchema),
    Session: connection.model('Session', sessionSchema),
    Link: connection.model('Link', linkSchema),
  };
}
