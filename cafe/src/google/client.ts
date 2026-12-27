// Talks to Google. Or to anybody else who speaks OpenID Connect: only the address in the settings is different.
import { createHash, createPublicKey, verify, type webcrypto } from 'node:crypto';
import { z } from 'zod';

type JsonWebKey = webcrypto.JsonWebKey;
export type GoogleSettings = { issuer: string; clientId: string; clientSecret: string };
export type Person = { googleId: string; email: string; emailVerified: boolean; name: string };
export type Google = {
  loginUrl(secrets: { state: string; nonce: string; verifier: string }): Promise<string>;
  whoIs(answer: { code: string; nonce: string; verifier: string }): Promise<Person | undefined>; // undefined: Google doesn't accept the code
};

const PATIENCE = 5000; // milliseconds. A visitor is waiting

const addresses = z.object({ issuer: z.string(), authorization_endpoint: z.url(), token_endpoint: z.url(), jwks_uri: z.url() });
const keyList = z.object({ keys: z.array(z.looseObject({ kid: z.string().optional(), kty: z.string() })) });
const header = z.object({ alg: z.literal('RS256'), kid: z.string() }); // never let the token choose how it's checked
const claims = z.object({
  iss: z.string(), aud: z.string(), exp: z.number(), nonce: z.string(),
  sub: z.string().min(1).max(255), email: z.string(), email_verified: z.union([z.boolean(), z.literal('true').transform(() => true)]).default(false), name: z.string().default(''),
});

export class GoogleUnavailable extends Error {}

// The fingerprint of the secret. Google gets this one first, and the secret itself only together with the code (PKCE).
const fingerprint = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

export function createGoogle({ issuer, clientId, clientSecret }: GoogleSettings, redirectUri: string, now = Date.now): Google {
  async function ask(url: string, body?: URLSearchParams) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(PATIENCE), redirect: 'error', ...(body && { method: 'POST', body }) });
      if (res.status >= 500) throw new Error(`status ${res.status}`);
      return { ok: res.ok, body: await res.json() as unknown };
    } catch (err) {
      throw new GoogleUnavailable(`${new URL(url).origin} does not answer: ${(err as Error).message}`, { cause: err });
    }
  }

  // Google publishes all its addresses at one place. They hardly ever change, so once is enough.
  let known: Promise<z.infer<typeof addresses>> | undefined;
  const discover = () => known ??= ask(`${issuer}/.well-known/openid-configuration`).then(({ body }) => {
    const found = understood(addresses, body);
    if (found.issuer !== issuer) throw new GoogleUnavailable('Google sign-in: GOOGLE_ISSUER is not what this server calls itself');
    return found;
  }).catch((err) => { known = undefined; throw err; }); // next time, we try again

  // Google changes its keys every few days. If we don't know one, we fetch the list again.
  const keys = new Map<string, JsonWebKey>();
  async function keyFor(kid: string) {
    if (!keys.has(kid)) {
      const list = understood(keyList, (await ask((await discover()).jwks_uri)).body);
      keys.clear();
      for (const key of list.keys) if (key.kid && key.kty === 'RSA') keys.set(key.kid, key as JsonWebKey);
    }
    return keys.get(kid);
  }

  // The ID token is a signed ticket (a JWT). Every single one of these checks matters.
  async function readTicket(token: string, nonce: string): Promise<Person | undefined> {
    const parts = token.split('.');
    if (parts.length !== 3) return undefined;
    const [head, content, signature] = parts as [string, string, string];
    const about = header.safeParse(json(head));
    const said = claims.safeParse(json(content));
    if (!about.success || !said.success) return undefined;
    const key = await keyFor(about.data.kid);
    if (!key || !verify('RSA-SHA256', Buffer.from(`${head}.${content}`), createPublicKey({ key, format: 'jwk' }), Buffer.from(signature, 'base64url'))) return undefined;
    const { iss, aud, exp, nonce: theirs, sub, email, email_verified: emailVerified, name } = said.data;
    if (iss !== issuer || aud !== clientId || exp * 1000 <= now() || theirs !== nonce) return undefined;
    return { googleId: sub, email, emailVerified, name };
  }

  return {
    async loginUrl({ state, nonce, verifier }) {
      const url = new URL((await discover()).authorization_endpoint);
      url.search = String(new URLSearchParams({
        client_id: clientId, response_type: 'code', scope: 'openid email profile', redirect_uri: redirectUri,
        state, nonce, code_challenge: fingerprint(verifier), code_challenge_method: 'S256',
      }));
      return url.href;
    },
    async whoIs({ code, nonce, verifier }) {
      const { ok, body } = await ask((await discover()).token_endpoint, new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret, code_verifier: verifier,
      }));
      if (!ok) {
        const problem = z.object({ error: z.string() }).safeParse(body).data?.error ?? 'unknown';
        if (problem === 'invalid_grant') return undefined; // a wrong, old or used code
        throw new GoogleUnavailable(`Google refuses us: ${problem}`); // our own settings are wrong
      }
      const answer = z.object({ id_token: z.string() }).safeParse(body);
      return answer.success ? readTicket(answer.data.id_token, nonce) : undefined;
    },
  };
}

// "Too many requests" is JSON as well, but not what we've asked for.
function understood<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new GoogleUnavailable('Google answers something else than expected');
  return result.data;
}

function json(part: string): unknown {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString());
  } catch {
    return undefined;
  }
}
