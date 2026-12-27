// From "Sign in with Google" to a session. Knows the database, but nothing about HTTP or cookies.
import type { Connection } from 'mongoose';
import type { Later } from '../later.ts';
import { mails, type SendMail } from '../accounts/mails.ts';
import { accountModels } from '../accounts/models.ts';
import { email as emailSchema, personName, type User } from '../accounts/schemas.ts';
import type { Accounts } from '../accounts/accounts.ts';
import { hashToken, newToken } from '../accounts/token.ts';
import { isTaken } from '../database.ts';
import type { Google, Person } from './client.ts';
import { googleModels } from './models.ts';

const TRIES = 10; // for the password, on one way to Google and back
export const STEP_LASTS = 10 * 60 * 1000; // enough to find the Google password

// What travels through the address bar is only the fingerprint. Whoever sees the address can't make our cookie from it.
export const stateFor = hashToken;

export type GoogleLogins = {
  begin(): Promise<{ url: string; token: string }>;
  finish(token: string, code: string): Promise<{ session: string } | { connect: string } | { problem: 'failed' | 'unverified_email' }>;
  connect(token: string, password: string): Promise<{ user: User; session: string } | { problem: 'expired' | 'wrong_password' }>;
};

type Parts = { connection: Connection; appUrl: string; sendMail: SendMail; later: Later; accounts: Accounts; google: Google };

export function createGoogleLogins({ connection, appUrl, sendMail, later, accounts, google }: Parts): GoogleLogins {
  const { User } = accountModels(connection);
  const { GoogleStep } = googleModels(connection);
  const write = mails(appUrl);
  const stillValid = () => ({ expiresAt: { $gt: new Date() } });
  const expiresAt = () => new Date(Date.now() + STEP_LASTS);

  // The permanent number decides, and never the address: people change that one.
  async function known({ googleId }: Person) {
    const user = await User.findOne({ googleId }).lean();
    return user ? { session: await accounts.startSession(String(user._id)) } : undefined;
  }

  return {
    async begin() {
      const [token, nonce, verifier] = [newToken(), newToken(), newToken()];
      const url = await google.loginUrl({ state: stateFor(token), nonce, verifier });
      await GoogleStep.create({ tokenHash: hashToken(token), kind: 'login', nonce, verifier, expiresAt: expiresAt() });
      return { url, token };
    },

    async finish(token, code) {
      // Taken out in one step, so that it only works once
      const step = await GoogleStep.findOneAndDelete({ tokenHash: hashToken(token), kind: 'login', ...stillValid() }).lean();
      if (!step) return { problem: 'failed' };
      const person = await google.whoIs({ code, nonce: step.nonce!, verifier: step.verifier! });
      if (!person) return { problem: 'failed' };

      const session = await known(person);
      if (session) return session;
      const email = emailSchema.safeParse(person.email);
      if (!person.emailVerified || !email.success) return { problem: 'unverified_email' };

      const there = await User.findOne({ email: email.data }).lean();
      if (!there) {
        const name = personName.safeParse(person.name);
        try {
          const user = await User.create({ name: name.success ? name.data : 'Guest', email: email.data, googleId: person.googleId });
          return { session: await accounts.startSession(String(user._id)) };
        } catch (err) {
          if (!isTaken(err)) throw err; // two tabs at once: the other one has just made the account
          return await known(person) ?? { problem: 'failed' };
        }
      }
      // There's an account with this address already. The same address isn't proof enough: its password is.
      const next = newToken();
      await GoogleStep.create({ tokenHash: hashToken(next), kind: 'connect', googleId: person.googleId, user: there._id, version: there.version, tries: 0, expiresAt: expiresAt() });
      return { connect: next };
    },

    async connect(token, password) {
      const step = await GoogleStep.findOneAndUpdate({ tokenHash: hashToken(token), kind: 'connect', tries: { $lt: TRIES }, ...stillValid() }, { $inc: { tries: 1 } }).lean();
      const there = step && await User.findById(step.user!).lean();
      if (!there) return { problem: 'expired' };
      const entered = await accounts.logIn({ email: there.email, password });
      if (!entered) return { problem: 'wrong_password' };
      // Only if nobody has changed the password or logged out everywhere in the meantime
      const saved = await User.findOneAndUpdate({ _id: there._id, version: step.version! }, { $set: { googleId: step.googleId! } }).lean().catch((err: unknown) => {
        if (isTaken(err)) return null; // in the meantime, this Google account has got a café account of its own
        throw err;
      });
      await GoogleStep.deleteOne({ _id: step._id });
      if (saved) {
        later(() => sendMail(write.googleConnected(there.email)));
        return { user: entered.user, session: entered.token };
      }
      await accounts.logOut(entered.token);
      return { problem: 'expired' };
    },
  };
}
