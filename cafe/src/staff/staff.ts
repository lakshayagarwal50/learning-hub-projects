// Who works here, and as what. Knows the database, but nothing about HTTP.
import { isValidObjectId, type Connection, type Types } from 'mongoose';
import { mails, type SendMail } from '../accounts/mails.ts';
import { accountModels } from '../accounts/models.ts';
import { may, type Role } from '../accounts/roles.ts';
import type { Later } from '../later.ts';
import { createQueue } from '../queue.ts';
import type { Colleague, NewColleague, StaffRole } from './schemas.ts';

export type Refused = { problem: 'not_allowed' | 'own_role' | 'no_account' | 'works_here' | 'not_found' };

export type Staff = {
  list(): Promise<Colleague[]>;
  add(by: string, input: NewColleague): Promise<{ colleague: Colleague } | Refused>;
  change(by: string, id: string, role: StaffRole): Promise<{ colleague: Colleague; changed: boolean } | Refused>; // changed: false if they had this role already
  remove(by: string, id: string): Promise<{ removed: string } | Refused>; // their id
};

type Parts = { connection: Connection; appUrl: string; sendMail: SendMail; later: Later };
const WORK_HERE = { role: { $in: ['staff', 'manager'] satisfies Role[] as Role[] } };

export function createStaff({ connection, appUrl, sendMail, later }: Parts): Staff {
  const { User } = accountModels(connection);
  const write = mails(appUrl);
  const oneByOne = createQueue();

  // A new role makes all sessions and links worthless. Otherwise, a cookie that was stolen from a customer would be a manager's cookie now.
  async function setRole(id: Types.ObjectId, role: Role) {
    const user = await User.findByIdAndUpdate(id, { $set: { role }, $inc: { version: 1 } }, { returnDocument: 'after' }).lean();
    if (user) later(() => sendMail(write.newRole(user.email, role)));
    if (user && role === 'manager') later(() => tellManagers(user.email, id));
    return user;
  }

  // With a stolen cookie, a thief could make their own account a manager. Then the real ones have to hear of it.
  async function tellManagers(newOne: string, id: Types.ObjectId) {
    const managers = await User.find({ role: 'manager', _id: { $ne: id } }).lean();
    await Promise.all(managers.map(({ email }) => sendMail(write.newManager(email, newOne))));
  }

  // Two managers may take each other's role away at the same moment. Then both were allowed to when they knocked. So we ask again
  // when it's their turn: the second one isn't a manager any more. And as nobody can change their own role, one manager always stays.
  const asManager = <T>(by: string, work: () => Promise<T | Refused>) => oneByOne(async () => {
    const manager = await User.findById(by).lean();
    return manager && may(manager.role, 'manage staff') ? work() : { problem: 'not_allowed' as const };
  });

  const findColleague = async (id: string) => (isValidObjectId(id) ? User.findOne({ _id: id, ...WORK_HERE }).lean() : null);

  return {
    async list() {
      const people = await User.find(WORK_HERE).sort({ role: 1, name: 1, _id: 1 }).collation({ locale: 'en' }).lean(); // m comes before s
      return people.map(toColleague);
    },

    add: (by, { email, role }) => asManager(by, async () => {
      const user = await User.findOne({ email }).lean();
      if (!user) return { problem: 'no_account' };
      if (user.role !== 'customer' && user.role !== undefined) return { problem: 'works_here' };
      const changed = await setRole(user._id, role);
      return changed ? { colleague: toColleague(changed) } : { problem: 'no_account' };
    }),

    change: (by, id, role) => asManager(by, async () => {
      const user = await findColleague(id);
      if (!user) return { problem: 'not_found' };
      if (String(user._id) === by) return { problem: 'own_role' }; // the id that was found: in the address, it may be in capitals
      if (user.role === role) return { colleague: toColleague(user), changed: false }; // nothing new, so nobody is logged out
      const changed = await setRole(user._id, role);
      return changed ? { colleague: toColleague(changed), changed: true } : { problem: 'not_found' };
    }),

    remove: (by, id) => asManager(by, async () => {
      const user = await findColleague(id);
      if (!user) return { problem: 'not_found' };
      if (String(user._id) === by) return { problem: 'own_role' };
      await setRole(user._id, 'customer');
      return { removed: String(user._id) };
    }),
  };
}

function toColleague({ _id, name, email, role }: { _id: unknown; name: string; email: string; role: Role }): Colleague {
  return { id: String(_id), name, email, role: role as StaffRole };
}
