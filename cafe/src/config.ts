// The settings from the environment, checked once, before anything starts.
import { z } from 'zod';

// PORT= in the .env file gives an empty text. That counts as not set.
const setting = <T extends z.ZodType>(schema: T) => z.preprocess((text) => (text === '' ? undefined : text), schema);

// The messages never repeat the value: it may be a secret.
const PORT = 'PORT must be a number from 0 to 65535';
const MENU_KEY = 'MENU_KEY must have 20 to 200 visible characters, without spaces';

const settings = z.object({
  PORT: setting(z.string().regex(/^\d+$/, PORT).transform(Number).refine((port) => port <= 65535, PORT).default(3000)),
  HOST: setting(z.string().default('127.0.0.1')), // only this computer, until the café has a login
  MONGODB_URL: setting(z.string().default('mongodb://127.0.0.1:27017/cafe')),
  MENU_KEY: setting(z.string().regex(/^[!-~]{20,200}$/, MENU_KEY).optional()), // without it, the menu is read-only
});

export type Config = z.infer<typeof settings>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const result = settings.safeParse(env);
  if (result.success) return result.data;
  throw new Error(result.error.issues.map((issue) => issue.message).join('\n'));
}
