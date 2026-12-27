// Tokens are for cookies and links: whoever has one, is let in. So the database only gets their hashes.
import { createHash, randomBytes } from 'node:crypto';

export const newToken = () => randomBytes(32).toString('base64url');

// A fast hash is enough here. Nobody can guess 32 random bytes, unlike a password.
export const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');
