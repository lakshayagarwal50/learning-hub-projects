// One after the other, even if a hundred requests arrive at once. For work that first looks, and then acts on what it has seen.
// It only knows about this one program. With two servers, the database would have to do this.
export function createQueue() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(work);
    last = done.catch(() => {}); // an error is for whoever asked, and not for the next one
    return done;
  };
}

// A queue for each key. Whoever has a different key doesn't have to wait.
export function createQueues() {
  const queues = new Map<string, { add: ReturnType<typeof createQueue>; waiting: number }>();
  return async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const queue = queues.get(key) ?? { add: createQueue(), waiting: 0 };
    queues.set(key, queue);
    queue.waiting++;
    try {
      return await queue.add(work);
    } finally {
      if (--queue.waiting === 0) queues.delete(key); // or else, there'd be one more for every customer, for ever
    }
  };
}
