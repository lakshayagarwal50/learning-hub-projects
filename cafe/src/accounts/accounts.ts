// Signing up, logging in, new passwords. Knows the database, but nothing about HTTP or cookies.
import type { Connection, Types } from 'mongoose';
import type { Later } from '../later.ts';
import { isTaken } from '../database.ts';
import { createQueue } from '../queue.ts';
import { mails, type SendMail } from './mails.ts';
import { accountModels, type UserDoc } from './models.ts';
import { hashPassword, isPassword } from './password.ts';
import type { Role } from './roles.ts';
import type { Login, NewAccount, User } from './schemas.ts';
import { StolenPassword, type IsStolen } from './stolen.ts';
import { hashToken, newToken } from './token.ts';

const DAY = 24 * 60 * 60 * 1000;
export const SESSION_LASTS = 30 * DAY;
const LINK_LASTS = DAY / 24;
const OPEN_LINKS = 3; // for one address and one purpose: nobody's mailbox gets flooded

export type Accounts = {
  requestSignup(email: string): Promise<void>;
  finishSignup(input: NewAccount): Promise<User | undefined>; // undefined: the link doesn't work
  logIn(input: Login): Promise<{ user: User; token: string } | undefined>;
  startSession(id: string): Promise<string>; // for somebody whom Google has already checked
  logOut(token: string): Promise<void>;
  whoHas(token: string): Promise<User | undefined>;
  changePassword(id: string, current: string, password: string): Promise<{ token: string } | { problem: 'wrong_password' | 'logged_out' }>;
  logOutEverywhere(id: string): Promise<void>;
  requestReset(email: string): Promise<void>;
  finishReset(token: string, password: string): Promise<boolean>;
};

type Parts = { connection: Connection; appUrl: string; sendMail: SendMail; later: Later; isStolen: IsStolen };

export async function createAccounts({ connection, appUrl, sendMail, later, isStolen }: Parts): Promise<Accounts> {
  const { User, Session, Link } = accountModels(connection);
  await Promise.all([User.init(), Session.init(), Link.init()]);
  const write = mails(appUrl);
  const oneByOne = createQueue();
  const nobody = await hashPassword(newToken()); // for comparing with, if there's no such account

  const stillValid = () => ({ expiresAt: { $gt: new Date() } }); // MongoDB clears away late, so we look ourselves

  // One by one. Otherwise, a hundred requests at once would all count before the first one has saved.
  // Used-up links of an older version don't count: they'd keep the owner from getting a new one.
  const makeLink = (link: { purpose: 'signup' | 'reset'; email: string; user?: Types.ObjectId | undefined; version: number }) => oneByOne(async () => {
    const { purpose, email, version } = link;
    if (await Link.countDocuments({ purpose, email, version, user: link.user ?? null, ...stillValid() }) >= OPEN_LINKS) return undefined;
    const token = newToken();
    await Link.create({ ...link, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + LINK_LASTS) });
    return token;
  });

  // Always before the slow hash, and only for somebody who may really set a password.
  async function newHash(password: string) {
    if (await isStolen(password)) throw new StolenPassword();
    return hashPassword(password);
  }

  async function startSession(user: { _id: Types.ObjectId; version: number }) {
    const token = newToken();
    await Session.create({ tokenHash: hashToken(token), user: user._id, version: user.version, expiresAt: new Date(Date.now() + SESSION_LASTS) });
    return token;
  }

  // One step in the database, and only if nobody was faster: the version must still be the one we know.
  async function setPassword(id: Types.ObjectId, version: number, password: string, also: object = {}) {
    const passwordHash = await newHash(password);
    const user = await User.findOneAndUpdate({ _id: id, version }, { $set: { passwordHash }, $inc: { version: 1 }, ...also }, { returnDocument: 'after' }).lean();
    if (user) later(() => sendMail(write.passwordChanged(user.email)));
    return user;
  }

  return {
    // The visitor gets the answer after one question to the database, which is the same for everybody.
    // The rest happens later, so that the time doesn't give away whether there's an account.
    async requestSignup(email) {
      const user = await User.findOne({ email }).lean();
      later(async () => {
        const token = await makeLink(user ? { purpose: 'reset', email, user: user._id, version: user.version } : { purpose: 'signup', email, version: 0 });
        if (token) await sendMail(user ? write.alreadyThere(email, token) : write.finishSignup(email, token));
      });
    },

    async finishSignup({ token, name, password }) {
      const link = await Link.findOne({ tokenHash: hashToken(token), purpose: 'signup', ...stillValid() }).lean();
      if (!link) return undefined; // before the slow hash: a made-up token shouldn't cost us anything
      try {
        const user = await User.create({ name, email: link.email, passwordHash: await newHash(password) });
        await Link.deleteMany({ purpose: 'signup', email: link.email });
        return toUser(user);
      } catch (err) {
        if (isTaken(err)) return undefined; // the unique index: the link has just been used
        throw err;
      }
    },

    async logIn({ email, password }) {
      const user = await User.findOne({ email }).select('+passwordHash').lean();
      // Without an account, we calculate as well. Otherwise, a fast "no" would mean: nobody here has this address.
      const right = await isPassword(password, user?.passwordHash ?? nobody);
      return user && right ? { user: toUser(user), token: await startSession(user) } : undefined;
    },

    async startSession(id) {
      const user = await User.findById(id).orFail().lean();
      return startSession(user);
    },

    async logOut(token) {
      await Session.deleteOne({ tokenHash: hashToken(token) });
    },

    async whoHas(token) {
      const session = await Session.findOne({ tokenHash: hashToken(token), ...stillValid() }).populate<{ user: FoundUser | null }>('user').lean();
      return session?.user && session.version === session.user.version ? toUser(session.user) : undefined;
    },

    async changePassword(id, current, password) {
      const user = await User.findById(id).select('+passwordHash').lean();
      if (!user) return { problem: 'logged_out' };
      if (!await isPassword(current, user.passwordHash ?? nobody)) return { problem: 'wrong_password' };
      const changed = await setPassword(user._id, user.version, password);
      // Somebody was faster: a new password, or "log out everywhere" on another device. Then this one is logged out as well.
      return changed ? { token: await startSession(changed) } : { problem: 'logged_out' };
    },

    async logOutEverywhere(id) {
      await User.updateOne({ _id: id }, { $inc: { version: 1 } });
    },

    async requestReset(email) {
      const user = await User.findOne({ email }).lean();
      later(async () => {
        // Without an account, there's the same work for the database, or else a busy one would answer us more slowly only for real accounts.
        const token = await makeLink({ purpose: 'reset', email, user: user?._id, version: user?.version ?? 0 });
        if (token && user) await sendMail(write.resetPassword(email, token));
      });
    },

    async finishReset(token, password) {
      const link = await Link.findOne({ tokenHash: hashToken(token), purpose: 'reset', ...stillValid() }).lean();
      if (!link) return false;
      // The address may belong to somebody new by now. So whoever came in with Google before has to show this password once.
      // The link knows an old version? Then it's been used.
      const user = await setPassword(link.user!, link.version, password, { $unset: { googleId: 1 } });
      if (!user) return false;
      await Link.deleteMany({ purpose: 'reset', user: user._id, version: { $lt: user.version } }); // a newer link stays
      return true;
    },
  };
}

type FoundUser = Pick<UserDoc, 'name' | 'email' | 'role' | 'version'> & { _id: unknown };

// Field by field, so that nothing gets out by accident.
// Accounts from café 3 have no role yet: those are customers.
function toUser({ _id, name, email, role }: { _id: unknown; name: string; email: string; role?: Role }): User {
  return { id: String(_id), name, email, role: role ?? 'customer' };
}
