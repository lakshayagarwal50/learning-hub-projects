// The photos of the dishes: sending, checking, showing, and tidying up.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createPhotoFolder } from '../src/photos/folder.ts';
import { createPhotos } from '../src/photos/photos.ts';
import { LIMITS, toPhoto } from '../src/photos/picture.ts';
import { createMenuStore } from '../src/menu/store.ts';
import { startAccounts } from './helpers.ts';
import { formWith, photoForm, picture } from './pictures.ts';

const MB = 1024 * 1024;
const code = (res: { status: number; body: any }) => [res.status, res.body?.error?.code];
const wrongKind = { photo: 'must be a photo: JPEG, PNG or WebP, with at most 64 megapixels, and 200 MB when unpacked' };

async function startCafe(t: TestContext) {
  const cafe = await startAccounts(t, { withMenu: true });
  const [asha, ravi, meera] = await Promise.all([cafe.hire('customer', 'asha'), cafe.hire('staff', 'ravi'), cafe.hire('manager', 'meera')]);
  const [tea, samosa] = cafe.dishes.map((dish) => `/dishes/${dish._id}`);
  const files = () => readdir(cafe.folder);
  const download = async (address: string) => {
    const res = await fetch(`http://127.0.0.1:${cafe.port}${address}`);
    return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  };
  return { ...cafe, asha, ravi, meera, tea: tea!, samosa: samosa!, files, download };
}

test('Meera gives the tea a photo, and everybody can see it', async (t) => {
  const { meera, asha, tea, files, download, changes, errors } = await startCafe(t);
  const before = (await asha.get(tea)).body;
  const res = await meera.put(`${tea}/photo`, formWith(await picture('jpeg', 2000, 1000)));
  assert.equal(res.status, 200);
  assert.match(res.body.photo, /^\/photos\/[0-9a-f-]{36}\.webp$/);
  assert.deepEqual(res.body, { ...before, photo: res.body.photo });
  assert.deepEqual((await asha.get(tea)).body, res.body);
  assert.deepEqual((await asha.get('/dishes')).body.filter((dish: any) => dish.photo).map((dish: any) => dish.photo), [res.body.photo]);
  assert.deepEqual((await files()).map((name) => `/photos/${name}`), [res.body.photo]);

  const { status, headers, bytes } = await download(res.body.photo);
  assert.deepEqual([status, headers.get('content-type'), headers.get('cache-control'), headers.get('x-content-type-options')], [200, 'image/webp', 'public, max-age=31536000, immutable', 'nosniff']);
  const { format, width, height } = await sharp(bytes).metadata();
  assert.deepEqual([format, width, height], ['webp', 800, 400]);
  assert.equal(changes.at(-1), `manager ${meera.id}: PUT ${tea}/photo`);
  assert.deepEqual(errors, []);
});

test('JPEG, PNG and WebP, whatever the file is called and says about itself. Small ones stay small', async (t) => {
  const { meera, tea, download } = await startCafe(t);
  for (const format of ['jpeg', 'png', 'webp'] as const) {
    const res = await meera.put(`${tea}/photo`, formWith(await picture(format, 60, 40), { name: '../../../etc/passwd', type: 'text/html' }));
    assert.match(res.body.photo, /^\/photos\/[0-9a-f-]{36}\.webp$/);
    const { width, height } = await sharp((await download(res.body.photo)).bytes).metadata();
    assert.deepEqual([width, height], [60, 40], format);
  }
});

test('what is not a photo: 400, and nothing is kept', async (t) => {
  const { meera, tea, files, asha } = await startCafe(t);
  const jpeg = await picture();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>';
  const manyPixels = await sharp({ create: { width: 8100, height: 8000, channels: 3, background: 'red' } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(manyPixels.length < MB); // small on the way, and huge when it's unpacked
  const tries = { text: Buffer.from('hello'), empty: Buffer.alloc(0), svg: Buffer.from(svg), gif: await picture('gif'), tiff: await picture('tiff'), 'half a photo': jpeg.subarray(0, jpeg.length / 2), 'only the beginning': jpeg.subarray(0, 3), 'a sound (RIFF, too)': Buffer.from('RIFF\0\0\0\0WAVEfmt '), manyPixels };
  for (const [what, bytes] of Object.entries(tries)) {
    const res = await meera.put(`${tea}/photo`, formWith(bytes));
    assert.deepEqual([res.status, res.body.error?.code, res.body.error?.fields], [400, 'invalid_photo', wrongKind], what);
  }
  assert.deepEqual(await files(), []);
  assert.equal((await asha.get(tea)).body.photo, null);
});

// With small pictures and small limits: it's the same calculation, and nobody has to paint 64 megapixels for it
const red = (width: number, height: number, channels: 3 | 4 = 3) => sharp({ create: { width, height, channels, background: 'red' } });

test('exactly at the limit is fine, and one line more is not', async () => {
  assert.deepEqual(LIMITS, { pixels: 64_000_000, unpacked: 200_000_000 });
  const limits = { pixels: 10_000, unpacked: 1_000_000 };
  assert.ok(await toPhoto(await red(100, 100).jpeg().toBuffer(), limits));
  assert.equal(await toPhoto(await red(100, 101).jpeg().toBuffer(), limits), undefined);
});

test('fewer pixels, if each of them needs more memory', async () => {
  const kinds = {
    3: (height: number) => red(100, height).jpeg(),
    4: (height: number) => red(100, height, 4).png(), //                          transparency, too
    6: (height: number) => red(100, height).jpeg({ progressive: true }), //       has to be there twice
    8: (height: number) => red(100, height, 4).toColourspace('rgb16').png(), //   16 bits for each colour
  };
  for (const [bytesPerPixel, make] of Object.entries(kinds)) {
    const limits = { pixels: 1_000_000, unpacked: 100 * 100 * Number(bytesPerPixel) };
    assert.ok(await toPhoto(await make(100).toBuffer(), limits), bytesPerPixel);
    assert.equal(await toPhoto(await make(101).toBuffer(), limits), undefined, bytesPerPixel);
  }
});

test('tall pictures, moving ones, transparent ones, and ones with a colour profile', async () => {
  const about = async (bytes: Buffer) => sharp((await toPhoto(bytes))!).metadata();
  const tall = await about(await picture('jpeg', 100, 1600));
  assert.deepEqual([tall.width, tall.height], [50, 800]);
  const large = await about(await picture('jpeg', 1000, 1000));
  assert.deepEqual([large.width, large.height], [800, 800]);
  const frames = await Promise.all(['red', 'blue'].map((background) => sharp({ create: { width: 50, height: 50, channels: 3, background } }).png().toBuffer()));
  const moving = await sharp(frames, { join: { animated: true } }).webp().toBuffer();
  assert.equal((await sharp(moving).metadata()).pages, 2);
  const still = await about(moving);
  assert.deepEqual([still.pages, still.height], [undefined, 50]);
  const profile = await sharp(await picture()).withIccProfile('p3').jpeg().toBuffer();
  assert.ok((await sharp(profile).metadata()).icc);
  assert.equal((await about(profile)).icc, undefined);
  const secret = await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const { data, info } = await sharp((await toPhoto(secret))!).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 3);
  assert.ok(data.every((value) => value > 250)); // white
});

test('nothing but the picture gets out: no place, no camera, no hidden text. And it is the right way up', async () => {
  const secret = 'made in the kitchen of Meera';
  const phone = await sharp(await picture('jpeg', 400, 200))
    .withExif({ IFD0: { Copyright: secret }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '26/1 55/1 0/1' } }).withMetadata({ orientation: 6 }).toBuffer();
  const sent = Buffer.concat([phone, Buffer.from('<script>alert(1)</script>')]);
  assert.ok(sent.includes(secret) && (await sharp(sent).metadata()).exif);
  const photo = (await toPhoto(sent))!;
  const { exif, xmp, iptc, orientation, width, height } = await sharp(photo).metadata();
  assert.deepEqual([exif, xmp, iptc, orientation, width, height], [undefined, undefined, undefined, undefined, 200, 400]);
  assert.ok(!photo.includes(secret) && !photo.includes('script'));
  const { data } = await sharp(photo).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0]! > 200 && data.at(-1)! > 200); // turned clockwise: red at the top, blue at the bottom
});

test('forms that do not fit', async (t) => {
  const { meera, tea, port, files } = await startCafe(t);
  const jpeg = await picture();
  const put = (body: unknown, headers?: Record<string, string>) => meera.put(`${tea}/photo`, body, headers);
  const two = formWith(jpeg);
  two.append('photo', new Blob([new Uint8Array(jpeg)]), 'two.jpg');
  const more = formWith(jpeg);
  more.append('name', 'Tea');
  const onlyText = new FormData();
  onlyText.append('photo', 'tea.jpg');
  for (const [what, body] of Object.entries({ two, more, onlyText, other: formWith(jpeg, { field: 'picture' }) })) assert.deepEqual(code(await put(body)), [400, 'invalid_photo'], what);
  assert.deepEqual((await put(new FormData())).body.error, { code: 'invalid_photo', message: '1 field is wrong', fields: { photo: 'is missing' } });
  assert.deepEqual(code(await put(undefined)), [400, 'invalid_photo']);
  assert.deepEqual(code(await put({ photo: 'tea.jpg' })), [415, 'unsupported_media_type']);

  const raw = async (type: string, body: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${tea}/photo`, { method: 'PUT', body, headers: { cookie: meera.jar.cookie, 'content-type': type } });
    return [res.status, (await res.json() as any).error.code];
  };
  assert.deepEqual(await raw('image/jpeg', 'x'), [415, 'unsupported_media_type']);
  assert.deepEqual(await raw('multipart/form-data', 'x'), [400, 'invalid_photo']); // without its boundary
  assert.deepEqual(await raw('multipart/form-data; boundary=x', '--x\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\n\r\nabc'), [400, 'invalid_photo']); // it just stops
  assert.deepEqual(await files(), []);
});

test('10 MB is fine, and one byte more is not', async (t) => {
  const { meera, tea, port, files } = await startCafe(t);
  const jpeg = await picture();
  const filled = (size: number) => formWith(Buffer.concat([jpeg, Buffer.alloc(size - jpeg.length)]));
  assert.equal((await meera.put(`${tea}/photo`, filled(10 * MB))).status, 200);
  assert.deepEqual(code(await meera.put(`${tea}/photo`, filled(10 * MB + 1))), [413, 'body_too_large']);

  // Says at the beginning that it'll be a gigabyte: gets its answer without sending a byte of it
  const socket = net.connect(port, '127.0.0.1');
  t.after(() => socket.destroy());
  socket.write(`PUT ${tea}/photo HTTP/1.1\r\nHost: localhost\r\nCookie: ${meera.jar.cookie}\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: ${1024 * MB}\r\n\r\n`);
  assert.match(String((await once(socket, 'data'))[0]), /^HTTP\/1\.1 413 /);

  // Doesn't say how much it is, and simply goes on
  const endless = new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('--x\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\n\r\n'));
    for (let i = 0; i < 12; i++) controller.enqueue(new Uint8Array(MB));
    controller.enqueue(new TextEncoder().encode('\r\n--x--\r\n'));
    controller.close();
  } });
  const res = await fetch(`http://127.0.0.1:${port}${tea}/photo`, { method: 'PUT', body: endless, duplex: 'half', headers: { cookie: meera.jar.cookie, 'content-type': 'multipart/form-data; boundary=x' } } as RequestInit);
  assert.equal(res.status, 413);
  assert.equal((await files()).length, 1);
});

test('a new photo has a new address, and the old file is gone. So is the photo of a deleted dish', async (t) => {
  const { meera, tea, samosa, files, download, changes } = await startCafe(t);
  const put = async (dish: string) => (await meera.put(`${dish}/photo`, await photoForm())).body.photo as string;
  const first = await put(tea);
  const second = await put(tea);
  assert.notEqual(first, second);
  assert.equal((await download(first)).status, 404);
  assert.equal((await download(second)).status, 200);
  const other = await put(samosa);
  assert.equal((await meera.delete(`${tea.toUpperCase().replace('/DISHES', '/dishes')}/photo`)).status, 204);
  assert.equal(changes.at(-1), `manager ${meera.id}: DELETE ${tea}/photo`);
  assert.equal((await meera.get(tea)).body.photo, null);
  assert.deepEqual(code(await meera.delete(`${tea}/photo`)), [404, 'not_found']);
  assert.deepEqual((await files()).map((name) => `/photos/${name}`), [other]);
  assert.equal((await meera.patch(samosa, { priceInPaise: 2600 })).body.photo, other); // other changes leave it alone
  assert.equal((await meera.delete(samosa.toUpperCase().replace('/DISHES', '/dishes'))).status, 204);
  assert.deepEqual(await files(), []);
});

test('five photos for one dish at the same moment: one stays, and no file is left over', async (t) => {
  const { meera, tea, files } = await startCafe(t);
  const answers = await Promise.all(Array.from({ length: 5 }, async () => meera.put(`${tea}/photo`, await photoForm())));
  assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200, 200, 200]);
  assert.deepEqual((await files()).map((name) => `/photos/${name}`), [(await meera.get(tea)).body.photo]);
});

test('photos are unpacked one after the other, because each of them needs a lot of memory', async (t) => {
  const { connection, dishes, folder } = await startCafe(t);
  const photos = createPhotos({ menu: await createMenuStore(connection), folder: await createPhotoFolder(folder) });
  const large = await picture('jpeg', 3000, 2000);
  let most = 0;
  const watch = setInterval(() => { const { queue, process } = sharp.counters(); most = Math.max(most, queue + process); }, 1);
  await Promise.all(Array.from({ length: 5 }, () => photos.put(String(dishes[0]!._id), large)));
  clearInterval(watch);
  assert.equal(most, 1);
});

test('only managers, and only from our own website', async (t) => {
  const { meera, asha, ravi, browser, tea, files } = await startCafe(t);
  for (const [person, answer] of [[browser(), [401, 'not_logged_in']], [asha, [403, 'not_allowed']], [ravi, [403, 'not_allowed']]] as const) {
    assert.deepEqual(code(await person.put(`${tea}/photo`, await photoForm())), answer);
    assert.deepEqual(code(await person.delete(`${tea}/photo`)), answer);
  }
  assert.deepEqual(code(await meera.put(`${tea}/photo`, await photoForm(), { 'sec-fetch-site': 'cross-site' })), [403, 'foreign_site']);
  assert.deepEqual(await files(), []);
  assert.deepEqual(code(await meera.patch(tea, { photo: '/photos/x.webp' })), [400, 'invalid_dish']);
});

test('whoever logs out while the photo is on its way, changes nothing', async (t) => {
  const { meera, tea, port, files } = await startCafe(t);
  const jpeg = await picture();
  const start = '--x\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\n\r\n';
  const end = '\r\n--x--\r\n';
  const socket = net.connect(port, '127.0.0.1');
  socket.write(`PUT ${tea}/photo HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nCookie: ${meera.jar.cookie}\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: ${start.length + jpeg.length + end.length}\r\n\r\n${start}`);
  await new Promise((done) => setTimeout(done, 100));
  await meera.post('/logout');
  socket.write(jpeg);
  socket.write(end);
  assert.match(String((await once(socket, 'data'))[0]), /^HTTP\/1\.1 401 /);
  assert.deepEqual(await files(), []);
});

test('a dish that does not exist, or is deleted in the meantime: 404, and no file is left', async (t) => {
  const { meera, connection, dishes, files, folder } = await startCafe(t);
  for (const id of ['0'.repeat(24), 'x']) {
    assert.deepEqual(code(await meera.put(`/dishes/${id}/photo`, await photoForm())), [404, 'not_found']);
    assert.deepEqual(code(await meera.put(`/dishes/${id}/photo`, formWith(Buffer.from('hello')))), [404, 'not_found']); // the photo isn't even looked at
    assert.deepEqual(code(await meera.delete(`/dishes/${id}/photo`)), [404, 'not_found']);
  }
  const menu = await createMenuStore(connection);
  const id = String(dishes[0]!._id);
  const slow = await createPhotoFolder(folder);
  const photos = createPhotos({ menu, folder: { ...slow, async save(photo) { await menu.deleteDish(id); return slow.save(photo); } } });
  assert.deepEqual(await photos.put(id, await picture()), { problem: 'not_found' });
  assert.deepEqual(await files(), []);
});

test('the database fails after the file has been saved: the file stays, because the dish may point to it', async (t) => {
  const { connection, dishes, files, folder } = await startCafe(t);
  const menu = await createMenuStore(connection);
  const photos = createPhotos({ menu: { ...menu, setPhoto: async () => { throw new Error('the line is dead'); } }, folder: await createPhotoFolder(folder) });
  await assert.rejects(photos.put(String(dishes[0]!._id), await picture()), /the line is dead/);
  assert.equal((await files()).length, 1);
});

test('the photos are the only files that get out', async (t) => {
  const { port, folder, download, meera, tea, send } = await startCafe(t);
  const { photo } = (await meera.put(`${tea}/photo`, await photoForm())).body;
  const name = photo.slice('/photos/'.length);
  await writeFile(path.join(folder, 'secret.txt'), 'secret');
  for (const other of [`.${name}`, `x${name}`, `${name}x`]) await writeFile(path.join(folder, other), 'half a photo');
  for (const address of ['secret.txt', `.${name}`, '..%2Fpackage.json', '%2e%2e%2f%2e%2e%2fetc%2fpasswd', `${name}%00`, `x${name}`, `${name}x`, name.replace('.webp', ''), '0'.repeat(8) + name.slice(8)]) {
    const { status, bytes } = await download(`/photos/${address}`);
    assert.deepEqual([status, JSON.parse(String(bytes)).error.code], [404, 'not_found'], address);
  }
  for (const address of ['/photos', '/photos/', '/Photos/' + name, `${photo}/`]) assert.equal((await download(address)).status, 404, address);
  assert.equal((await send(photo, 'HEAD')).status, 200);
  // Parts of a photo, or conditions, aren't worth the trouble for 100 KB. There's simply the whole photo
  for (const headers of [{ range: 'bytes=9999999-' }, { range: 'bytes=0-3' }, { 'if-match': '"x"' }, { 'if-unmodified-since': 'Mon, 01 Jan 2001 00:00:00 GMT' }] as Record<string, string>[]) {
    const res = await fetch(`http://127.0.0.1:${port}${photo}`, { headers });
    assert.deepEqual([res.status, (await res.arrayBuffer()).byteLength], [200, (await download(photo)).bytes.length]);
  }
  const refused = await send(photo, 'DELETE');
  assert.deepEqual([...code(refused), refused.headers.get('allow')], [405, 'method_not_allowed', 'GET, HEAD']);
  // Not with fetch: it adds "no-cache" as soon as it sees an If-None-Match
  const request = http.get(`http://127.0.0.1:${port}${photo}`, { headers: { 'if-none-match': (await download(photo)).headers.get('etag')! } });
  const [again] = await once(request, 'response');
  assert.equal(again.resume().statusCode, 304);
});

test('a file that cannot be deleted is written into the log, and is no problem for the visitor', { skip: process.getuid?.() === 0 && 'root may do everything' }, async (t) => {
  const { meera, tea, folder, errors, files, download } = await startCafe(t);
  await meera.put(`${tea}/photo`, await photoForm());
  const { photo } = (await meera.get(tea)).body;
  await chmod(path.join(folder, photo.slice('/photos/'.length)), 0);
  const unreadable = await download(photo);
  assert.deepEqual([unreadable.status, unreadable.headers.get('cache-control'), unreadable.headers.get('content-type')], [500, null, 'application/json; charset=utf-8']); // and nobody keeps that for a year
  await chmod(folder, 0o500);
  try {
    assert.deepEqual(code(await meera.put(`${tea}/photo`, await photoForm())), [500, 'internal_error']); // a new one can't be saved
    assert.equal((await meera.delete(`${tea}/photo`)).status, 204);
    assert.equal((await meera.get(tea)).body.photo, null);
    assert.deepEqual([errors.length, (await files()).length], [3, 1]);
    for (const mode of [0o500, 0o200, 0o300, 0o600]) {
      await chmod(folder, mode);
      await assert.rejects(createPhotoFolder(folder), { code: 'EACCES' }, mode.toString(8));
    }
  } finally {
    await chmod(folder, 0o700); // or else, it couldn't be tidied up
  }
});

test('a photo is complete before it gets its name', async (t) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'cafe-photos-'));
  t.after(() => rm(folder, { recursive: true }));
  const photos = await createPhotoFolder(path.join(folder, 'new', 'one')); // it's created
  const photo = randomBytes(20 * MB);
  let saved = false;
  const saving = photos.save(photo).finally(() => { saved = true; });
  while (!saved) {
    for (const name of await readdir(photos.path)) if (!name.startsWith('.')) assert.equal((await readFile(path.join(photos.path, name))).length, photo.length);
    await new Promise((done) => setImmediate(done));
  }
  assert.deepEqual(await readdir(photos.path), [await saving]);

  async function* stops() { yield Buffer.from('half a'); throw new Error('the disk is full'); }
  await assert.rejects(photos.save(stops() as any), /the disk is full/);
  assert.equal((await readdir(photos.path)).length, 1); // the half file is gone
});
