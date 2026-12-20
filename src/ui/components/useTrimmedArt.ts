import { useEffect, useState } from 'react';

const cache = new Map<string, string>();
const ALPHA_MIN = 16;

/**
 * Painted portraits come framed very differently (tight head crops beside small full figures on
 * big transparent canvases). This trims each to its visible pixels once, so every card can fill
 * its frame with the character itself. Same-origin art only; anything else is returned as is.
 */
export function useTrimmedArt(src: string): string {
  const [out, setOut] = useState(() => cache.get(src) ?? src);
  useEffect(() => {
    const hit = cache.get(src);
    if (hit) {
      setOut(hit);
      return;
    }
    setOut(src);
    let live = true;
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const x = c.getContext('2d');
        if (!x) return;
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data;
        let minX = c.width, minY = c.height, maxX = -1, maxY = -1;
        for (let y = 0; y < c.height; y++) {
          for (let k = 0; k < c.width; k++) {
            if (d[(y * c.width + k) * 4 + 3] < ALPHA_MIN) continue;
            if (k < minX) minX = k;
            if (k > maxX) maxX = k;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        if (maxX < 0 || (minX === 0 && minY === 0 && maxX === c.width - 1 && maxY === c.height - 1)) {
          cache.set(src, src);
          return;
        }
        const w = maxX - minX + 1;
        const h = maxY - minY + 1;
        const t = document.createElement('canvas');
        t.width = w;
        t.height = h;
        t.getContext('2d')?.drawImage(c, minX, minY, w, h, 0, 0, w, h);
        const url = t.toDataURL('image/webp', 0.92);
        cache.set(src, url);
        if (live) setOut(url);
      } catch {
        cache.set(src, src);
      }
    };
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return out;
}
