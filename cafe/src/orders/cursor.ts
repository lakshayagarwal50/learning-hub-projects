// The bookmark between two pages: the last order of a page. Closed, so that nobody builds one, and checked when it comes back.
import { z } from 'zod';

const content = z.tuple([z.iso.datetime(), z.string().regex(/^[0-9a-f]{24}$/)]);

export const writeCursor = ({ placedAt, _id }: { placedAt: Date; _id: unknown }) =>
  Buffer.from(JSON.stringify([placedAt.toISOString(), String(_id)])).toString('base64url');

// null: that's not one of ours
export function readCursor(cursor: string): { placedAt: Date; id: string } | null {
  try {
    const [placedAt, id] = content.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
    return { placedAt: new Date(placedAt), id };
  } catch {
    return null;
  }
}
