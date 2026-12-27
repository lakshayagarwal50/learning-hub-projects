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
