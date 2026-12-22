import { useEffect, useState } from 'react';

const cache = new Map<string, string>();
const ALPHA_MIN = 16;

// Left edge and square width as fractions of the full illustration.
// Leave room for the bouquet, bow or staff grip while cropping below the action.
const cardFrames: Record<string, [number, number]> = {
  '/assets/stock/260a3722225f05ae3527b5b53b64d2feebad6056bb8466797f8d467186f0044b.webp': [0.295, 0.51],
  '/assets/stock/b07721b8f3aad32b64588c3a07540476ccaaedcbdd5248b5b45140eeb488c116.webp': [0.38, 0.49],
  '/assets/stock/7eb00e1e041af6c3e743b051df130bc0c3261a4b1fc25bc018a4b8e6f3cacd65.webp': [0.43, 0.51],
  '/assets/stock/ca8fa4c5eef8f9741453f331e6f1db6cb3a05d06c6c59f1a8bf20ac5a3147a92.webp': [0.42, 0.52],
  '/assets/stock/6e3dac443caf3f89ba88b5d6f0c1a96db4f433e34442a584e4791ec751ab8c9e.webp': [0.36, 0.58],
  '/assets/stock/752bd32c31e9038dd5c3fa36bccb3f8a5618081da7b83e6d2467b82dff50bfc3.webp': [0.12, 0.71],
  '/assets/stock/f83ca76ea8bc3bc406428706896c288c093d670d7c2be17bba48a81eb7e0b10f.webp': [0.15, 0.655],
  '/assets/stock/2fcf87cd458caa814c8f3793482d057e496330e9f9eeb345c796ff85894fd0de.webp': [0.08, 0.755],
  '/assets/stock/3e52f49a1efb2860fa001fa816444c55ea556b9b5992df199d4329937bfce706.webp': [0.065, 0.835],
  '/assets/stock/7ed79473f917d2baefea8c93f68972e74c2379c6f4d765ac21577fbf18ff3087.webp': [0.06, 0.85],
  '/assets/stock/ad0c6b9488a1000242dee759b2d820381789d3118908105d1d07dd737b0b5b44.webp': [0.31, 0.66],
  '/assets/stock/a20d6b6b984051a5bb9ea09b072d397b219781d4e40d7e1c90cff8acfbd7d060.webp': [0.33, 0.59],
  '/assets/stock/265c21fca8ec6b6a6a032c2b3421fc89f03a4c458127967bd65ad3822685cab7.webp': [0.283, 0.63],
  '/assets/stock/4ba12bf721743672b02cd3b13ce045e8f82c8d10bc54f14da4b600d0cd367346.webp': [0.25, 0.75],
  '/assets/stock/269ea2e1966fc0178877df6a07dcca0a3048421f831a6967cd2487e03209b8ab.webp': [0.238, 0.58],
  '/assets/stock/42ee8996724f78c925136ba32a23276228d43e19aeb5913c739f2d66f1952d58.webp': [0.27, 0.45],
  '/assets/stock/55a91f5debc710fbf1d11375eeb858496d610526446f8c929acf74dcf7aa6576.webp': [0.275, 0.47],
  '/assets/stock/1849f035b7fcbe17bd7f5f7d54476de49caa3e6c234f42915dca5834fcf55cda.webp': [0.31, 0.47],
  '/assets/stock/63ce48bc8a70ce2660972554ae4ac17197e38c68a9636d592190ad0e619e1912.webp': [0.16, 0.68],
  '/assets/stock/00417ed03ac7d8f19aad698f05dc29d1d13708c630ccee55d2dca2bbe3bea41e.webp': [0.285, 0.45],
};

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
        const frame = cardFrames[src];
        if (frame && maxX >= 0) {
          minX = Math.round(frame[0] * c.width);
          const size = Math.round(frame[1] * c.width);
          maxX = minX + size - 1;
          maxY = Math.min(maxY, minY + size - 1);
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
        // A failed or interrupted crop must never replace a working portrait.
        const crop = new Image();
        crop.src = url;
        crop.decode().then(() => {
          cache.set(src, url);
          if (live) setOut(url);
        }).catch(() => cache.set(src, src));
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
