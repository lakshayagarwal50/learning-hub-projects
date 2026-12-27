// Photos to send, made on the spot.
import sharp from 'sharp';

type Format = 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff';

// Left half red, right half blue: so we can see whether it's been turned.
export const picture = (format: Format = 'jpeg', width = 400, height = 200) =>
  sharp({ create: { width, height, channels: 3, background: 'red' } })
    .composite([{ input: { create: { width: width / 2, height, channels: 3, background: 'blue' } }, left: width / 2, top: 0 }])
    .toFormat(format).toBuffer();

export function formWith(bytes: Buffer, { field = 'photo', name = 'IMG_1.jpg', type = 'image/jpeg' } = {}) {
  const form = new FormData();
  form.append(field, new Blob([new Uint8Array(bytes)], { type }), name);
  return form;
}

export const photoForm = async () => formWith(await picture());
