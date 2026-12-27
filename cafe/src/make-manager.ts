// npm run make-manager -- meera@example.com: for the very first manager. Everybody after that is added through the API.
import { accountModels } from './accounts/models.ts';
import { email } from './accounts/schemas.ts';
import { readConfig } from './config.ts';
import { connect, explain } from './database.ts';

try {
  const address = email.safeParse(process.argv[2]);
  if (!address.success) throw new Error('say who, with the address of their account: npm run make-manager -- meera@example.com');
  const connection = await connect(readConfig(process.env).MONGODB_URL);
  try {
    const { User } = accountModels(connection);
    // All sessions end, as with every new role. But not if it isn't a new one
    const user = await User.findOneAndUpdate({ email: address.data, role: { $ne: 'manager' } }, { $set: { role: 'manager' }, $inc: { version: 1 } }).lean();
    if (!user && !await User.exists({ email: address.data })) throw new Error('there is no account with this address. Sign up first');
    console.log(user ? 'Done. Please log in again' : 'Already a manager. Nothing has changed');
  } finally {
    await connection.close();
  }
} catch (err) {
  console.error(`Can't make a manager: ${explain(err)}`);
  process.exitCode = 1;
}
