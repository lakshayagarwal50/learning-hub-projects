// The connection to MongoDB, through Mongoose.
import mongoose, { type Connection } from 'mongoose';

const { MongoNetworkError, MongoServerError, MongoServerSelectionError } = mongoose.mongo; // the driver inside Mongoose

// How long to wait, in milliseconds. The defaults are 30 seconds for the first one, and for ever for the others.
// The driver tries once more by itself, so a visitor waits for up to about 10 seconds.
const LIMITS = {
  serverSelectionTimeoutMS: 3000, // to find a server that's up
  waitQueueTimeoutMS: 3000, //       for a free connection, if all are busy
  socketTimeoutMS: 3000, //          to get an answer to a question
};

// The server does answer, but only to say that it's shutting down, or isn't the leader of its group any more.
const GOING_AWAY = [91, 189, 10107, 11600, 11602, 13435, 13436];

export function connect(url: string, limits = LIMITS): Promise<Connection> { // the tests are less patient
  return mongoose.createConnection(url, limits).asPromise(); // one for the whole program: it keeps a pool of connections
}

// Is it there right now?
export async function isReady(connection: Connection): Promise<boolean> {
  return connection.db!.command({ ping: 1 }).then(() => true, () => false);
}

// What went wrong at the start. If the server's name can't be found, we don't repeat it: with a forgotten
// %40 for an @ in the password, that "name" is a piece of the password.
export function explain(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/getaddrinfo|querySrv|queryTxt/.test(message)) {
    return 'no server found under this name. Is the address right, and the password percent-encoded (@ is %40)?';
  }
  return message;
}

// Does a unique index refuse it, because there's one already?
export function isTaken(err: unknown): boolean {
  return err instanceof MongoServerError && err.code === 11000;
}

// Is it the database that's missing, and not a bug of ours?
export function isUnavailable(err: unknown): boolean {
  return err instanceof MongoServerSelectionError
    || err instanceof MongoNetworkError
    || (err instanceof MongoServerError && GOING_AWAY.includes(Number(err.code)))
    || (err instanceof Error && err.name === 'MongoWaitQueueTimeoutError'); // the driver doesn't export this one
}
