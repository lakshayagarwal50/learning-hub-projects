// The settings from the environment, checked once, before anything starts.
import { z } from 'zod';

// PORT= in the .env file gives an empty text. That counts as not set.
const setting = <T extends z.ZodType>(schema: T) => z.preprocess((text) => (text === '' ? undefined : text), schema);

// The messages never repeat the value: it may be a secret.
const PORT = 'PORT must be a number from 0 to 65535';
const MENU_KEY = 'MENU_KEY must have 20 to 200 visible characters, without spaces';

const APP_URL = 'APP_URL must be only the beginning of an address, such as https://cafe.example. Without https, only localhost is allowed';

// Links in mails begin with this, and never with what a request says about itself: that can be faked.
function isAppUrl(text: string) {
  const url = URL.parse(text);
  return url !== null && url.origin === text && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
}

const settings = z.object({
  PORT: setting(z.string().regex(/^\d+$/, PORT).transform(Number).refine((port) => port <= 65535, PORT).default(3000)),
  HOST: setting(z.string().default('127.0.0.1')), // only this computer. Not for the open internet before café 7
  MONGODB_URL: setting(z.string().default('mongodb://127.0.0.1:27017/cafe')),
  APP_URL: setting(z.string().refine(isAppUrl, APP_URL).default('http://localhost:3000')),
  MENU_KEY: setting(z.string().regex(/^[!-~]{20,200}$/, MENU_KEY).optional()), // without it, the menu is read-only
});

export type Config = z.infer<typeof settings>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const result = settings.safeParse(env);
  if (result.success) return result.data;
  throw new Error(result.error.issues.map((issue) => issue.message).join('\n'));
}
