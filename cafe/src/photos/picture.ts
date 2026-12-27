// Turns whatever somebody has sent into a photo that we can show to everybody. Or says that it isn't one.
import sharp from 'sharp';

export const LIMITS = {
  pixels: 64_000_000, // enough for a phone with 50 megapixels
  unpacked: 200_000_000, // bytes
};
const MAX_SIDE = 800; // on the menu, a photo is never wider than that

sharp.cache(false); // every photo comes only once, so there's no use in remembering it

// The first bytes of a file say what it is. Its name and its Content-Type only say what somebody claims.
// Without this, sharp would also open drawings (SVG), which can point to other files.
function isPhoto(bytes: Buffer) {
  const starts = (hex: string, at = 0) => bytes.subarray(at, at + hex.length / 2).toString('hex') === hex;
  return starts('ffd8ff') || starts('89504e470d0a1a0a') || (starts('52494646') && starts('57454250', 8)); // JPEG, PNG, WebP
}

// We never pass on the original. It's too large, it may say where it was taken, and something else could be hidden in it.
export async function toPhoto(bytes: Buffer, limits = LIMITS): Promise<Buffer | undefined> {
  if (!isPhoto(bytes)) return undefined;
  try {
    const picture = sharp(bytes, { limitInputPixels: limits.pixels });
    const { width, height, channels, depth, isProgressive } = await picture.metadata(); // only reads what it says at the beginning
    // Most photos are unpacked line by line. Those that get sharper while they're loading have to be in memory as a whole, and twice.
    const unpacked = width * height * channels * (depth === 'uchar' ? 1 : 2) * (isProgressive ? 2 : 1);
    if (unpacked > limits.unpacked) return undefined;

    return await picture
      .autoOrient() // a phone held sideways only writes "please turn" next to the picture, and we throw such notes away
      .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: 'white' }) // something could be hidden behind what's transparent
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    return undefined; // broken, cut off, or far too many pixels
  }
}
