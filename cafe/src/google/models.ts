// What we have to remember while somebody is on their way to Google and back.
import { Schema, type Connection } from 'mongoose';

const stepSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  kind: { type: String, required: true, enum: ['login', 'connect'] },
  nonce: String, //    login: must come back inside the ticket
  verifier: String, // login: the secret that only we know (PKCE)
  googleId: String, // connect: this Google account…
  user: Schema.Types.ObjectId, // …would like to belong to this account
  version: Number,
  tries: Number, //    …and this many passwords have been tried
  expiresAt: { type: Date, required: true, expires: 0 },
}, { strict: 'throw', strictQuery: 'throw' });

export const googleModels = (connection: Connection) => ({ GoogleStep: connection.model('GoogleStep', stepSchema) });
