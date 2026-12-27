// A dish gets a photo, or loses it. A file and a document can't be saved in one step, so the order matters.
import type { Dish } from '../menu/schemas.ts';
import type { MenuStore } from '../menu/store.ts';
import { createQueue } from '../queue.ts';
import type { PhotoFolder } from './folder.ts';
import { toPhoto } from './picture.ts';

export type Photos = {
  read(name: string): Promise<Buffer | undefined>;
  put(dishId: string, bytes: Buffer): Promise<{ dish: Dish } | { problem: 'not_found' | 'not_a_photo' }>;
  remove(dishId: string): Promise<boolean>; // false: no such dish, or it has no photo
  forget(name: string | null): Promise<void>; // for a dish that has been deleted
};

export function createPhotos({ menu, folder }: { menu: MenuStore; folder: PhotoFolder }): Photos {
  const oneByOne = createQueue(); // a photo can need 200 MB of memory while we're working on it. Ten at once would be too much
  const forget = async (name: string | null) => { if (name !== null) await folder.remove(name); };

  return {
    read: folder.read,
    async put(dishId, bytes) {
      if (!await menu.getDish(dishId)) return { problem: 'not_found' };
      const photo = await oneByOne(() => toPhoto(bytes));
      if (!photo) return { problem: 'not_a_photo' };

      // First the file, then the dish: a dish never points to a photo that isn't there.
      // If the database fails now, we don't know whether it has saved the name. So the file stays: one too many is better than one too few.
      const name = await folder.save(photo);
      const saved = await menu.setPhoto(dishId, name);
      await forget(saved ? saved.old : name); // no dish any more: then nobody needs the new one
      return saved ? { dish: saved.dish } : { problem: 'not_found' };
    },
    async remove(dishId) {
      const saved = await menu.setPhoto(dishId, null);
      await forget(saved?.old ?? null);
      return Boolean(saved?.old);
    },
    forget,
  };
}
