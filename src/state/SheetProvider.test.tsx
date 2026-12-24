import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MemoryStorageAdapter } from '../adapters/storage';
import { SheetProvider, useSheetStore } from './useSheetStore';

function Name() {
  return <button type="button">{useSheetStore().sheet.name}</button>;
}

it('shows nothing that can be changed until the saved sheet has loaded', () => {
  const html = renderToStaticMarkup(<SheetProvider storage={new MemoryStorageAdapter()} todayIso="2026-12-23"><Name /></SheetProvider>);
  expect(html).toContain('Opening your sheet');
  expect(html).not.toContain('<button');
});
