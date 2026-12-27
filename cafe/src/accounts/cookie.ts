// The cookie that holds the session's token.
import type { CookieOptions, Request, Response } from 'express';
import { SESSION_LASTS } from './accounts.ts';

export function sessionCookie(appUrl: string) {
  const secure = appUrl.startsWith('https:');
  // __Host- is a promise that the browser checks: only over HTTPS, and set by exactly this address.
  const name = secure ? '__Host-session' : 'session';
  const options: CookieOptions = { httpOnly: true, sameSite: 'lax', secure, path: '/' };
  return {
    read(req: Request): string | undefined {
      const pair = req.get('Cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
      return pair?.slice(name.length + 1);
    },
    set: (res: Response, token: string) => { res.cookie(name, token, { ...options, maxAge: SESSION_LASTS }); },
    clear: (res: Response) => { res.clearCookie(name, options); },
  };
}
