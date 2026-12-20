#!/usr/bin/env python3
"""Curate salvaged stock and painted art from character-sheet-legacy into public/assets/
and emit typed manifest src/assets/artManifest.ts.
Preserves assets/stock/ untouched as the salvage archive.
"""

import base64
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_STOCK = ROOT / "public" / "assets" / "stock"
PUBLIC_PAINTED = ROOT / "public" / "assets" / "painted"
MANIFEST_PATH = ROOT / "src" / "assets" / "artManifest.ts"


def read_legacy_html() -> str:
    return subprocess.check_output(
        ["git", "show", "character-sheet-legacy:character-sheet.html"],
        cwd=ROOT,
        text=True,
    )


def extract_stock_assets(html: str) -> list[dict]:
    for m in re.finditer(r"<script[^>]*>(.*?)</script>", html, re.DOTALL):
        body = m.group(1).strip()
        if '"DogGolden"' not in body:
            continue
        data = json.loads(body)
        assets = data.get("assets", [])
        if assets:
            return assets
    raise RuntimeError("Could not find DogGolden stock assets JSON block")


def extract_painted_art_files(html: str) -> list[dict]:
    m = re.search(
        r"<script[^>]*id=[\"']cs-painted-art-files[\"'][^>]*>(.*?)</script>",
        html,
        re.DOTALL,
    )
    if not m:
        raise RuntimeError("Could not find cs-painted-art-files JSON block")
    data = json.loads(m.group(1).strip())
    assets = data.get("assets", [])
    if not assets:
        raise RuntimeError("No assets found in cs-painted-art-files")
    return assets


def extract_painted_assets(html: str) -> dict[str, bytes]:
    m = re.search(r"window\.CSPaintedAssets\s*=\s*\{", html)
    if not m:
        raise RuntimeError("Could not find window.CSPaintedAssets")
    brace_start = html.find("{", m.start())
    end = html.find("};", brace_start)
    obj_str = html[brace_start : end + 1]
    entries = re.findall(
        r'(["\']?)([A-Za-z0-9_]+)\1\s*:\s*(["\'])data:image/webp;base64,([^"\']+)\3',
        obj_str,
    )
    if not entries:
        raise RuntimeError("No base64 webp entries found in window.CSPaintedAssets")
    return {key: base64.b64decode(b64) for _, key, _, b64 in entries}


def copy_stock_file(src_rel: str, copied: set[str]) -> str:
    src_path = ROOT / src_rel
    if not src_path.is_file():
        raise FileNotFoundError(f"Missing referenced stock file: {src_path}")
    filename = os.path.basename(src_rel)
    if filename not in copied:
        shutil.copy2(src_path, PUBLIC_STOCK / filename)
        copied.add(filename)
    return f"/assets/stock/{filename}"


def main() -> None:
    html = read_legacy_html()
    stock_assets = extract_stock_assets(html)
    painted_art_files = extract_painted_art_files(html)
    painted_assets = extract_painted_assets(html)

    PUBLIC_STOCK.mkdir(parents=True, exist_ok=True)
    PUBLIC_PAINTED.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)

    copied_files: set[str] = set()
    class_art: dict[str, dict] = {}
    class_animal_art: dict[str, dict] = {}
    creature_art: dict[str, dict] = {}
    ally_art: dict[str, dict] = {}

    for item in stock_assets:
        public_url = copy_stock_file(item["file"], copied_files)
        kind = item["kind"]
        key = item["key"]
        framing = item["framing"]

        if kind == "class":
            entry = class_art.setdefault(key, {"ranks": {}})
            if framing == "icon":
                entry["icon"] = public_url
            else:
                rank_key = str(item["rank"])
                body_key = str(item["bodyType"])
                rank_bucket = entry["ranks"].setdefault(rank_key, {})
                body_bucket = rank_bucket.setdefault(body_key, {})
                body_bucket[framing] = public_url
        elif kind == "creature":
            entry = creature_art.setdefault(key, {"ranks": {}})
            if framing == "icon":
                entry["icon"] = public_url
            else:
                rank_key = str(item["rank"])
                rank_bucket = entry["ranks"].setdefault(rank_key, {})
                rank_bucket[framing] = public_url
        elif kind == "ally":
            entry = ally_art.setdefault(key, {})
            entry[framing] = public_url
            for meta_key in ("stockId", "style", "variantId"):
                if meta_key in item and item[meta_key] is not None:
                    entry[meta_key] = item[meta_key]
        else:
            raise ValueError(f"Unknown asset kind: {kind}")

    # Copy all cs-painted-art-files and build CLASS_ANIMAL_ART
    for item in painted_art_files:
        src_rel = item.get("file")
        if not src_rel:
            continue
        public_url = copy_stock_file(src_rel, copied_files)
        if item.get("kind") == "class" and item.get("style") == "animal":
            key = item["key"]
            rank_key = str(item["rank"])
            framing = item["framing"]
            entry = class_animal_art.setdefault(key, {"ranks": {}})
            rank_bucket = entry["ranks"].setdefault(rank_key, {})
            rank_bucket[framing] = public_url

    # Write decoded painted webps
    painted_map: dict[str, str] = {}
    for key, raw_bytes in sorted(painted_assets.items()):
        out_file = PUBLIC_PAINTED / f"{key}.webp"
        out_file.write_bytes(raw_bytes)
        painted_map[key] = f"/assets/painted/{key}.webp"
    # Keep hand-added painted webps (e.g. logo, inventorySatchel) that the source bundle lacks.
    for extra in PUBLIC_PAINTED.glob("*.webp"):
        painted_map.setdefault(extra.stem, f"/assets/painted/{extra.name}")
    painted_map = dict(sorted(painted_map.items()))

    # Sort dictionaries deterministically
    sorted_class = {k: class_art[k] for k in sorted(class_art)}
    sorted_class_animal = {k: class_animal_art[k] for k in sorted(class_animal_art)}
    sorted_creature = {k: creature_art[k] for k in sorted(creature_art)}
    sorted_ally = {k: ally_art[k] for k in sorted(ally_art)}

    ts_content = f"""// Auto-generated by scripts/curate_art.py from character-sheet-legacy.
// Do not edit by hand.

export type ArtFraming = 'full' | 'portrait' | 'compact-portrait' | 'icon';
export type AllyFraming = 'full' | 'portrait' | 'thumbnail';
export type ClassRank = 0 | 1 | 2 | 3 | 4;
export type BodyType = 1 | 2;
export type ClassArtStyle = 'animal' | 'human';

export interface FramingPair {{
  full?: string;
  portrait?: string;
  'compact-portrait'?: string;
}}

export interface ClassArtEntry {{
  icon?: string;
  ranks: Partial<Record<ClassRank, Partial<Record<BodyType, FramingPair>>>>;
}}

export interface AnimalClassArtEntry {{
  ranks: Partial<Record<ClassRank, FramingPair>>;
}}

export interface CreatureArtEntry {{
  icon?: string;
  ranks: Partial<Record<ClassRank, FramingPair>>;
}}

export interface AllyArtEntry {{
  full?: string;
  portrait?: string;
  thumbnail?: string;
  stockId?: string;
  style?: string;
  variantId?: string;
}}

export const EMBLEMS = {{
  scrollLogo: '/assets/painted/logo.webp',
  levelCrest: '/assets/emblems/warlock-flame-2.webp',
}} as const;

export const PAINTED_ART = {json.dumps(painted_map, indent=2)} as const;

export type PaintedArtKey = keyof typeof PAINTED_ART;

export const CLASS_ART: Record<string, ClassArtEntry> = {json.dumps(sorted_class, indent=2)};

export const CLASS_ANIMAL_ART: Record<string, AnimalClassArtEntry> = {json.dumps(sorted_class_animal, indent=2)};

export const CREATURE_ART: Record<string, CreatureArtEntry> = {json.dumps(sorted_creature, indent=2)};

export const ALLY_ART: Record<string, AllyArtEntry> = {json.dumps(sorted_ally, indent=2)};

function clampRank(rank: number): ClassRank {{
  const rounded = Math.round(rank);
  if (rounded <= 0) return 0;
  if (rounded >= 4) return 4;
  return rounded as ClassRank;
}}

function pickFromPair(
  pair: FramingPair | undefined,
  framing: 'full' | 'portrait' | 'compact-portrait',
): string | undefined {{
  if (!pair) return undefined;
  return pair[framing] ?? pair.portrait ?? pair['compact-portrait'] ?? pair.full;
}}

export function getClassArt(
  key: string,
  rank: number = 0,
  framing: ArtFraming = 'portrait',
  bodyType: BodyType = 1,
  style: ClassArtStyle = 'animal',
): string | undefined {{
  const targetRank = clampRank(rank);
  const rankCandidates: ClassRank[] = [targetRank, 0, 1, 2, 3, 4];

  if (style === 'animal') {{
    const animalEntry = CLASS_ANIMAL_ART[key];
    if (animalEntry) {{
      if (framing === 'icon') {{
        for (const r of rankCandidates) {{
          const hit =
            animalEntry.ranks[r]?.['compact-portrait'] ??
            animalEntry.ranks[r]?.portrait;
          if (hit) return hit;
        }}
      }} else {{
        for (const r of rankCandidates) {{
          const hit = pickFromPair(animalEntry.ranks[r], framing);
          if (hit) return hit;
        }}
      }}
    }}
  }}

  const entry = CLASS_ART[key];
  if (!entry) return undefined;
  const humanFraming: 'full' | 'portrait' = framing === 'full' ? 'full' : 'portrait';
  if (framing === 'icon') {{
    return entry.icon ?? pickFromPair(entry.ranks[0]?.[bodyType], 'portrait');
  }}

  const altBody: BodyType = bodyType === 1 ? 2 : 1;
  for (const r of rankCandidates) {{
    const bucket = entry.ranks[r];
    if (!bucket) continue;
    const hit =
      pickFromPair(bucket[bodyType], humanFraming) ??
      pickFromPair(bucket[altBody], humanFraming);
    if (hit) return hit;
  }}
  return entry.icon;
}}

export function getSkillCardArt(key: string, rank: number = 0): string | undefined {{
  return getClassArt(key, rank, 'portrait');
}}

export function getCreatureArt(
  key: string,
  rank: number = 0,
  framing: ArtFraming = 'portrait',
): string | undefined {{
  const entry = CREATURE_ART[key];
  if (!entry) return undefined;
  if (framing === 'icon') {{
    return entry.icon ?? pickFromPair(entry.ranks[0], 'portrait');
  }}

  const targetRank = clampRank(rank);
  const rankCandidates: ClassRank[] = [targetRank, 0, 1, 2, 3, 4];
  const creatureFraming: 'full' | 'portrait' = framing === 'full' ? 'full' : 'portrait';
  for (const r of rankCandidates) {{
    const hit = pickFromPair(entry.ranks[r], creatureFraming);
    if (hit) return hit;
  }}
  return entry.icon;
}}

export function getAllyArt(
  key: string,
  framing: AllyFraming = 'portrait',
): string | undefined {{
  const entry = ALLY_ART[key];
  if (!entry) return undefined;
  return entry[framing] ?? entry.portrait ?? entry.full ?? entry.thumbnail;
}}
"""

    MANIFEST_PATH.write_text(ts_content, encoding="utf-8")
    print(
        f"Curated {len(copied_files)} stock files ({len(sorted_class)} human classes, "
        f"{len(sorted_class_animal)} animal classes, "
        f"{len(sorted_creature)} creatures, {len(sorted_ally)} allies) "
        f"and {len(painted_map)} painted webp files."
    )


if __name__ == "__main__":
    main()
