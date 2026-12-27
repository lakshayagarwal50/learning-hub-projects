// The folder with the photos. Later, this could be a storage service: only this file would change.
import { randomUUID } from 'node:crypto';
import { access, constants, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LogError } from '../errors.ts';

export type PhotoFolder = {
  path: string;
  save(photo: Buffer): Promise<string>; // the name it has got
  read(name: string): Promise<Buffer | undefined>; // undefined: there's no such photo
  remove(name: string): Promise<void>; // never fails: whoever deletes a dish needn't care about a leftover file
};

const PHOTO_NAME = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.webp$/;

export async function createPhotoFolder(folder: string, logError: LogError = console.error): Promise<PhotoFolder> {
  await mkdir(folder, { recursive: true });
  await access(folder, constants.R_OK | constants.W_OK | constants.X_OK); // better to find out now than with the first photo

  return {
    path: folder,
    async save(photo) {
      const name = `${randomUUID()}.webp`; // always a new name, and never the visitor's
      const unfinished = path.join(folder, `.${name}`);
      try {
        await writeFile(unfinished, photo, { flag: 'wx' });
        await rename(unfinished, path.join(folder, name)); // in one step: there's never half a photo under its real name
      } catch (err) {
        await rm(unfinished, { force: true });
        throw err;
      }
      return name;
    },
    async read(name) {
      if (!PHOTO_NAME.test(name)) return undefined; // also keeps everybody out of the other folders
      try {
        return await readFile(path.join(folder, name));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw err;
      }
    },
    async remove(name) {
      await rm(path.join(folder, name), { force: true }).catch(logError);
    },
  };
}
