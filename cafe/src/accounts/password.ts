// Passwords are never stored, only a slow hash of them.
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const slowHash = promisify(argon2); // a helper of the thread pool does it, so everybody else can go on

// The least that OWASP recommends (December 2026): 19 MiB of memory, 2 rounds, 1 lane.
const COST = { memory: 19 * 1024, passes: 2, parallelism: 1 };

const encode = (bytes: Buffer) => bytes.toString('base64').replaceAll('=', '');

// Everything that's needed to check it later is in the text itself: $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
// So the cost can be raised one day, and the old ones still work.
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16); // different each time: two people with the same password don't have the same hash
  const hash = await slowHash('argon2id', { ...COST, message: password, nonce: salt, tagLength: 32 });
  return `$argon2id$v=19$m=${COST.memory},t=${COST.passes},p=${COST.parallelism}$${encode(salt)}$${encode(hash)}`;
}

export async function isPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.match(/^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/);
  if (!parts) throw new Error('A stored password hash cannot be read');
  const [memory, passes, parallelism] = parts.slice(1, 4).map(Number) as [number, number, number];
  const [salt, expected] = parts.slice(4).map((part) => Buffer.from(part, 'base64')) as [Buffer, Buffer];
  const hash = await slowHash('argon2id', { memory, passes, parallelism, message: password, nonce: salt, tagLength: expected.length });
  return timingSafeEqual(hash, expected);
}
