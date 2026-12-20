#!/usr/bin/env python3
"""Stdlib-only PNG/image -> transparent WebP converter using macOS `sips` and `cwebp`.

Zero external Python dependencies (no Pillow). Supports resizing (`--size` / `--width` `--height`),
lossless or quality-tuned WebP encoding, and optional edge flood-fill background removal (`--strip-bg`).

Examples:
  python3 scripts/to_webp.py raw.png public/assets/modes/write.webp --size 512
  python3 scripts/to_webp.py raw.png out.webp --size 768 --strip-bg --tol 28
  python3 scripts/to_webp.py *.png --out-dir public/assets/classes --size 768 --strip-bg
"""
from __future__ import annotations

import argparse
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from collections import deque
from pathlib import Path

PNG_SIG = b"\x89PNG\r\n\x1a\n"


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    return b if pb <= pc else c


def _read_png_rgba(path: Path) -> tuple[int, int, bytearray]:
    """Decode an 8-bit RGB/RGBA non-interlaced PNG into an RGBA bytearray."""
    data = path.read_bytes()
    if not data.startswith(PNG_SIG):
        raise ValueError(f"{path} is not a PNG")
    pos = len(PNG_SIG)
    width = height = bit_depth = color_type = interlace = 0
    idat = bytearray()
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break
    if bit_depth != 8 or color_type not in (2, 6) or interlace != 0:
        raise ValueError(f"Unsupported PNG format (depth={bit_depth}, color={color_type}, interlace={interlace})")

    bpp = 4 if color_type == 6 else 3
    stride = width * bpp
    raw = zlib.decompress(bytes(idat))
    rgba = bytearray(width * height * 4)
    prev = bytearray(stride)

    idx = 0
    for y in range(height):
        ftype = raw[idx]
        idx += 1
        row = bytearray(raw[idx : idx + stride])
        idx += stride
        if ftype == 1:
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif ftype == 2:
            for i in range(stride):
                row[i] = (row[i] + prev[i]) & 0xFF
        elif ftype == 3:
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif ftype == 4:
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + _paeth(a, b, c)) & 0xFF
        elif ftype != 0:
            raise ValueError(f"Unsupported PNG filter {ftype}")

        prev = row
        out_base = y * width * 4
        if bpp == 4:
            rgba[out_base : out_base + width * 4] = row
        else:
            for x in range(width):
                s = x * 3
                d = out_base + x * 4
                rgba[d : d + 4] = bytes((row[s], row[s + 1], row[s + 2], 255))
    return width, height, rgba


def _write_png_rgba(path: Path, width: int, height: int, rgba: bytearray) -> None:
    def chunk(ctype: bytes, payload: bytes) -> bytes:
        return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", zlib.crc32(ctype + payload) & 0xFFFFFFFF)

    rows = bytearray()
    row_bytes = width * 4
    for y in range(height):
        rows.append(0)
        start = y * row_bytes
        rows.extend(rgba[start : start + row_bytes])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = PNG_SIG + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), level=6)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def _strip_border_bg(png_path: Path, tol: int) -> None:
    """Flood-fill border-connected background + enclosed white pockets to transparent, with white-matte de-haloing."""
    w, h, rgba = _read_png_rgba(png_path)
    if w == 0 or h == 0:
        return

    def px_rgb(x: int, y: int) -> tuple[int, int, int]:
        i = (y * w + x) * 4
        return rgba[i], rgba[i + 1], rgba[i + 2]

    corners = [px_rgb(0, 0), px_rgb(w - 1, 0), px_rgb(w // 2, 0), px_rgb(0, h - 1), px_rgb(w - 1, h - 1)]
    # Pick the background cluster rather than averaging all corners, so bust portraits touching bottom corners keep true bg.
    bg = max(
        corners,
        key=lambda c: (
            sum(1 for o in corners if all(abs(o[k] - c[k]) <= tol for k in range(3))),
            sum(c),
        ),
    )
    is_white_bg = min(bg) >= 240

    def matches_bg(i: int) -> bool:
        return (
            abs(rgba[i] - bg[0]) <= tol
            and abs(rgba[i + 1] - bg[1]) <= tol
            and abs(rgba[i + 2] - bg[2]) <= tol
        )

    visited = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        q.append((x, 0))
        if h > 1:
            q.append((x, h - 1))
    for y in range(1, h - 1):
        q.append((0, y))
        if w > 1:
            q.append((w - 1, y))

    while q:
        x, y = q.popleft()
        pos = y * w + x
        if visited[pos]:
            continue
        visited[pos] = 1
        i = pos * 4
        if rgba[i + 3] == 0 or matches_bg(i):
            rgba[i + 3] = 0
            if x > 0 and not visited[pos - 1]:
                q.append((x - 1, y))
            if x + 1 < w and not visited[pos + 1]:
                q.append((x + 1, y))
            if y > 0 and not visited[pos - w]:
                q.append((x, y - 1))
            if y + 1 < h and not visited[pos + w]:
                q.append((x, y + 1))

    if is_white_bg:
        # 1. Strip enclosed pure-white background pockets surrounded by dark ink outlines
        enc_vis = bytearray(w * h)
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                pos = y * w + x
                if enc_vis[pos]:
                    continue
                i = pos * 4
                if rgba[i + 3] == 0:
                    enc_vis[pos] = 1
                    continue
                r, g, b = rgba[i], rgba[i + 1], rgba[i + 2]
                if min(r, g, b) >= 242 and (max(r, g, b) - min(r, g, b)) <= 10:
                    cq: deque[tuple[int, int]] = deque([(x, y)])
                    comp: list[tuple[int, int]] = []
                    enc_vis[pos] = 1
                    pure_white = 0
                    while cq:
                        cx, cy = cq.popleft()
                        comp.append((cx, cy))
                        ci = (cy * w + cx) * 4
                        if min(rgba[ci], rgba[ci + 1], rgba[ci + 2]) >= 248:
                            pure_white += 1
                        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                            if 0 <= nx < w and 0 <= ny < h:
                                np = ny * w + nx
                                if not enc_vis[np]:
                                    ni = np * 4
                                    if rgba[ni + 3] > 0:
                                        nr, ng, nb = rgba[ni], rgba[ni + 1], rgba[ni + 2]
                                        if min(nr, ng, nb) >= 232 and (max(nr, ng, nb) - min(nr, ng, nb)) <= 16:
                                            enc_vis[np] = 1
                                            cq.append((nx, ny))
                    if len(comp) >= 60 and pure_white >= 15:
                        comp_set = set(comp)
                        dark_border = 0
                        total_border = 0
                        for cx, cy in comp:
                            for dx, dy in ((-2, 0), (2, 0), (0, -2), (0, 2), (-1, -1), (1, 1), (-1, 1), (1, -1)):
                                nx, ny = cx + dx, cy + dy
                                if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in comp_set:
                                    ni = (ny * w + nx) * 4
                                    if rgba[ni + 3] > 0:
                                        total_border += 1
                                        lum = (rgba[ni] * 299 + rgba[ni + 1] * 587 + rgba[ni + 2] * 114) // 1000
                                        if lum < 120:
                                            dark_border += 1
                        if total_border > 0 and (dark_border / total_border) >= 0.42:
                            for cx, cy in comp:
                                rgba[(cy * w + cx) * 4 + 3] = 0

        # 2. Clean soft painterly white bottom-fade (bottom 14% of image) & white-matte edge halos
        bottom_y = int(h * 0.86)
        for pass_idx in range(14):
            updates: list[tuple[int, int, int, int, int]] = []
            y_start = 0 if pass_idx < 3 else bottom_y
            for y in range(y_start, h):
                in_bottom = y >= bottom_y
                for x in range(w):
                    i = (y * w + x) * 4
                    a = rgba[i + 3]
                    if a == 0:
                        continue
                    # Check if touching a transparent or semi-transparent pixel
                    touches_t = False
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                        if 0 <= nx < w and 0 <= ny < h and rgba[(ny * w + nx) * 4 + 3] < 200:
                            touches_t = True
                            break
                    if not touches_t:
                        continue
                    r, g, b = rgba[i], rgba[i + 1], rgba[i + 2]
                    mn, mx = min(r, g, b), max(r, g, b)
                    chroma = mx - mn
                    lum = (r * 299 + g * 587 + b * 114) // 1000
                    if in_bottom and mn >= 175 and chroma <= 28:
                        # Smoothly melt pale bottom fade into transparent
                        if lum >= 220:
                            updates.append((i, r, g, b, 0))
                        else:
                            new_a = max(0, min(a, int((225 - lum) / 55.0 * 255)))
                            if new_a <= 12:
                                updates.append((i, r, g, b, 0))
                            else:
                                af = new_a / 255.0
                                nr = max(0, min(255, int((r - (1.0 - af) * 255.0) / af)))
                                ng = max(0, min(255, int((g - (1.0 - af) * 255.0) / af)))
                                nb = max(0, min(255, int((b - (1.0 - af) * 255.0) / af)))
                                updates.append((i, nr, ng, nb, new_a))
                    elif pass_idx < 3 and mn >= 195 and chroma <= 24:
                        # De-halo outer 2-3px white anti-aliased fringe
                        if lum >= 232:
                            updates.append((i, r, g, b, 0))
                        else:
                            new_a = max(0, min(a, int((235 - lum) / 45.0 * 255)))
                            if new_a <= 16:
                                updates.append((i, r, g, b, 0))
                            else:
                                af = new_a / 255.0
                                nr = max(0, min(255, int((r - (1.0 - af) * 255.0) / af)))
                                ng = max(0, min(255, int((g - (1.0 - af) * 255.0) / af)))
                                nb = max(0, min(255, int((b - (1.0 - af) * 255.0) / af)))
                                updates.append((i, nr, ng, nb, new_a))
            if not updates:
                break
            for i, nr, ng, nb, na in updates:
                rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3] = nr, ng, nb, na

    _write_png_rgba(png_path, w, h, rgba)


def convert_to_webp(
    src: Path,
    dst: Path,
    *,
    size: int | None = None,
    width: int | None = None,
    height: int | None = None,
    quality: int = 90,
    lossless: bool = False,
    strip_bg: bool = False,
    tol: int = 24,
) -> None:
    if not shutil.which("sips") or not shutil.which("cwebp"):
        raise RuntimeError("Both macOS `sips` and Homebrew `cwebp` are required")
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        work_png = Path(td) / "work.png"
        sips_cmd = ["sips", "-s", "format", "png"]
        if size is not None:
            sips_cmd += ["-Z", str(size)]
        elif width is not None and height is not None:
            sips_cmd += ["-z", str(height), str(width)]
        sips_cmd += [str(src), "--out", str(work_png)]
        subprocess.run(sips_cmd, check=True, capture_output=True)

        if strip_bg:
            _strip_border_bg(work_png, tol=tol)

        cwebp_cmd = ["cwebp", "-quiet", "-alpha_q", "100", "-m", "6"]
        if lossless:
            cwebp_cmd.append("-lossless")
        else:
            cwebp_cmd += ["-q", str(quality)]
        cwebp_cmd += [str(work_png), "-o", str(dst)]
        subprocess.run(cwebp_cmd, check=True, capture_output=True)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("inputs", nargs="+", type=Path, help="Input image(s), or `<src> <dst>` when 2 args and 2nd ends in .webp")
    ap.add_argument("-o", "--out", type=Path, help="Output .webp path (single input)")
    ap.add_argument("--out-dir", type=Path, help="Output directory (one or more inputs)")
    ap.add_argument("--size", type=int, help="Max dimension in px (preserves aspect ratio via sips -Z)")
    ap.add_argument("--width", type=int, help="Exact width (requires --height)")
    ap.add_argument("--height", type=int, help="Exact height (requires --width)")
    ap.add_argument("-q", "--quality", type=int, default=90, help="WebP quality 0-100 (default: 90)")
    ap.add_argument("--lossless", action="store_true", help="Encode lossless WebP")
    ap.add_argument("--strip-bg", action="store_true", help="Flood-fill edge-connected background to transparent")
    ap.add_argument("--tol", type=int, default=24, help="RGB tolerance for --strip-bg (default: 24)")
    args = ap.parse_args(argv)

    if (args.width is None) != (args.height is None):
        ap.error("--width and --height must be passed together")

    inputs = args.inputs
    out = args.out
    if out is None and args.out_dir is None and len(inputs) == 2 and inputs[1].suffix.lower() == ".webp":
        inputs, out = [inputs[0]], inputs[1]

    if out is not None and len(inputs) != 1:
        ap.error("--out only supports a single input file; use --out-dir for batches")

    for src in inputs:
        if out is not None:
            dst = out
        elif args.out_dir is not None:
            dst = args.out_dir / f"{src.stem}.webp"
        else:
            dst = src.with_suffix(".webp")
        convert_to_webp(
            src,
            dst,
            size=args.size,
            width=args.width,
            height=args.height,
            quality=args.quality,
            lossless=args.lossless,
            strip_bg=args.strip_bg,
            tol=args.tol,
        )
        print(f"{src} -> {dst} ({dst.stat().st_size} B)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
