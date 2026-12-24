/** The longest side of a picture that leaves the app. Enough to read a phone screen. */
const LONGEST = 1600;
/** The most the maker's page takes. A test keeps it equal to the one in scripts/feedback-inbox/worker.ts. */
export const MOST_PICTURE = 1_400_000;

/**
 * Draws the picture again, smaller. Only what can be seen survives: the place, time and device a photo
 * file carries are left behind. A very detailed one is made plainer, then smaller, until it fits. Throws if it
 * is not a picture this device can open.
 */
export async function cleanPicture(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file);
  try {
    for (const [longest, quality] of [[LONGEST, 0.85], [LONGEST, 0.6], [1200, 0.6], [800, 0.5]] as const) {
      const url = draw(picture, longest, quality);
      if (url.length <= MOST_PICTURE) return url;
    }
    throw new Error('Too big');
  } finally {
    picture.close();
  }
}

function draw(picture: ImageBitmap, longest: number, quality: number): string {
  const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('No canvas');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', quality);
  if (!url.startsWith('data:image/jpeg')) throw new Error('No picture');
  return url;
}
