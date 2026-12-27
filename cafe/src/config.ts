// The settings from the environment, checked once, before anything starts.
import path from 'node:path';
import { z } from 'zod';

// PORT= in the .env file gives an empty text. That counts as not set.
const setting = <T extends z.ZodType>(schema: T) => z.preprocess((text) => (text === '' ? undefined : text), schema);

// The messages never repeat the value: there may be a password in it.
const PORT = 'PORT must be a number from 0 to 65535';
const APP_URL = 'APP_URL must be only the beginning of an address, such as https://cafe.example. Without https, only localhost is allowed';

const TIME_ZONE = 'TIME_ZONE must be the name of a time zone, such as Asia/Kolkata';

// Links in mails begin with this, and never with what a request says about itself: that can be faked.
function isAppUrl(text: string) {
  const url = URL.parse(text);
  return url !== null && url.origin === text && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
}

// Ask by using it. The list from Intl.supportedValuesOf() only has the old names: Asia/Calcutta, and not Asia/Kolkata.
function isTimeZone(name: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return /^[a-z]/i.test(name); // +05:30 would work, but it isn't a place, and knows nothing about summer time
  } catch {
    return false;
  }
}

const GOOGLE = 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET belong together: set both, or neither';
const ISSUER = 'GOOGLE_ISSUER must be the beginning of an address, such as https://accounts.google.com. Without https, only localhost is allowed';
const LEVELS = ['silent', 'error', 'warn', 'info', 'debug'] as const;

const settings = z.object({
  PORT: setting(z.string().regex(/^\d+$/, PORT).transform(Number).refine((port) => port <= 65535, PORT).default(3000)),
  HOST: setting(z.string().default('127.0.0.1')), // only this computer. Behind a proxy, it stays like that
  MONGODB_URL: setting(z.string().default('mongodb://127.0.0.1:27017/cafe')),
  TIME_ZONE: setting(z.string().refine(isTimeZone, TIME_ZONE).default('Asia/Kolkata')), // of the café, and not of the server
  LOG_LEVEL: setting(z.enum(LEVELS, `LOG_LEVEL must be one of: ${LEVELS.join(', ')}`).default('info')),
  PROXIES: setting(z.string().regex(/^\d$/, 'PROXIES must be the number of proxies in front of the café, from 0 to 9').transform(Number).default(0)),
  GOOGLE_ISSUER: setting(z.string().refine(isAppUrl, ISSUER).default('https://accounts.google.com')),
  GOOGLE_CLIENT_ID: setting(z.string().optional()),
  GOOGLE_CLIENT_SECRET: setting(z.string().optional()),
  STOLEN_PASSWORDS: setting(z.string().refine((text) => text === 'off' || isAppUrl(text), 'STOLEN_PASSWORDS must be the beginning of an address, or off').default('https://api.pwnedpasswords.com')),
  PHOTOS_FOLDER: setting(z.string().default('photos').transform((folder) => path.resolve(import.meta.dirname, '..', folder))), // seen from the project, wherever it's started
  APP_URL: setting(z.string().refine(isAppUrl, APP_URL).default('http://localhost:3000')),
}).refine((all) => Boolean(all.GOOGLE_CLIENT_ID) === Boolean(all.GOOGLE_CLIENT_SECRET), { message: GOOGLE, when: () => true });

export type Config = z.infer<typeof settings>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const result = settings.safeParse(env);
  if (result.success) return result.data;
  throw new Error(result.error.issues.map((issue) => issue.message).join('\n'));
}
