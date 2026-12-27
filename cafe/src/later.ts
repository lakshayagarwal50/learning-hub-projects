// For work that a visitor doesn't have to wait for, such as sending a mail.
import type { LogError } from './errors.ts';

export type Later = (work: () => Promise<void>) => void;

export function createLater(logError: LogError) {
  const running = new Set<Promise<void>>();
  const later: Later = (work) => {
    const job = work().catch(logError).finally(() => running.delete(job)); // nobody else would notice the error
    running.add(job);
  };
  return { later, finished: () => Promise.all(running) };
}
