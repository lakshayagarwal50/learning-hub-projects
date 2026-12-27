// npm run seed: fills an empty database with Meera's menu.
import { databaseUrl } from './config.ts';
import { connect, explain } from './database.ts';
import { seedMenu } from './menu/sample.ts';

try {
  const connection = await connect(databaseUrl);
  try {
    console.log(`${await seedMenu(connection)} dishes are on the menu`);
  } finally {
    await connection.close();
  }
} catch (err) {
  console.error(`Can't fill the menu: ${explain(err)}`);
  process.exitCode = 1;
}
