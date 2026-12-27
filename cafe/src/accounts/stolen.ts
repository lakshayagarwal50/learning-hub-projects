// Is this password on the list of stolen ones? The list has far too many entries for us, so we ask Have I Been Pwned.
// It never gets the password: only the first 5 of 40 characters of its hash. It answers with every ending it knows, and we look ourselves.
import { createHash } from 'node:crypto';
import type { LogError } from '../errors.ts';

export type IsStolen = (password: string) => Promise<boolean>;
export class StolenPassword extends Error {}

const PATIENCE = 2000; // milliseconds

export function createStolenCheck(url: string, logError: LogError): IsStolen {
  return async (password) => {
    const hash = createHash('sha1').update(password).digest('hex').toUpperCase(); // SHA-1, because the list is sorted by it. We never store it
    try {
      // With padding, the size of the answer doesn't give anything away either. Made-up endings have the count 0.
      const res = await fetch(`${url}/range/${hash.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(PATIENCE) });
      if (!res.ok) throw new Error(`status ${res.status}`);
      return (await res.text()).split('\n').some((line) => {
        const [ending, count] = line.trim().split(':');
        return ending === hash.slice(5) && Number(count) > 0;
      });
    } catch (err) {
      logError(new Error('The list of stolen passwords does not answer', { cause: err }));
      return false; // the café goes on without it: a missing list is no reason to turn people away
    }
  };
}
