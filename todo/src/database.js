// The connection to MongoDB.
import { MongoClient, MongoNetworkError, MongoServerSelectionError } from 'mongodb';

// How long to wait, in milliseconds. The defaults are 30 seconds for the first one, and for ever for the others.
// The driver tries once more by itself, so a visitor waits for up to about 10 seconds.
const LIMITS = {
  serverSelectionTimeoutMS: 3000, // to find a server that's up
  waitQueueTimeoutMS: 3000, //       for a free connection, if all are busy
  socketTimeoutMS: 3000, //          to get an answer to a question
};

export async function connect(url) {
  const client = new MongoClient(url, LIMITS);
  try {
    return await client.connect(); // one client for the whole program: it keeps a pool of connections
  } catch (err) {
    await client.close();
    throw err;
  }
}

// What went wrong while connecting. If the server's name can't be found, we don't repeat it: with a forgotten
// %40 for an @ in the password, that "name" is a piece of the password.
export function explain(err) {
  if (/getaddrinfo|querySrv|queryTxt/.test(err.message)) {
    return 'no server found under this name. Is the address right, and the password percent-encoded (@ is %40)?';
  }
  return err.message;
}

// Is it the database that's missing, and not a bug of ours?
export function isUnavailable(err) {
  return err instanceof MongoServerSelectionError
    || err instanceof MongoNetworkError
    || err?.name === 'MongoWaitQueueTimeoutError'; // the driver doesn't export this one
}
