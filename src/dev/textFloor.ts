import type { Plugin } from 'postcss';

const SIZE = /(?<![\w.-])(?:\d*\.)?\d+(?:rem|em|px)\b|\b(?:clamp|min|calc)\((?:[^()]|\([^()]*\))*\)/;

/** `0.8rem` becomes `max(var(--cs-text-min, 0px), 0.8rem)`. Words such as `inherit`, and sizes of nothing, stay. */
export function withFloor(value: string): string {
  if (value.includes('--cs-text-min')) return value;
  return value.replace(SIZE, (size) => (parseFloat(size) === 0 ? size : `max(var(--cs-text-min, 0px), ${size})`));
}

/**
 * The smallest text anywhere, held in one place: `--cs-text-min` in theme.css. Every stylesheet gets it as it is
 * loaded or built, so new styles are covered too. Where it is not set, as on the phone, nothing changes.
 */
export function textFloor(): Plugin {
  return {
    postcssPlugin: 'cs-text-floor',
    Declaration(decl) {
      if (decl.prop !== 'font-size' && decl.prop !== 'font') return;
      if (decl.parent?.type === 'atrule' && (decl.parent as { name?: string }).name === 'font-face') return;
      const next = withFloor(decl.value);
      if (next !== decl.value) decl.value = next;
    },
  };
}
