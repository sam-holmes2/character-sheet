import { useMemo } from 'react';
import { catalogueView } from '../domain/catalogueView';
import { useSheetStore } from './useSheetStore';

// Read-only view for character cards. Keep all operations on the original store.
export function useCatalogueView() {
  const store = useSheetStore();
  const sheet = useMemo(() => catalogueView(store.sheet), [store.sheet]);
  return { ...store, sheet, original: store.sheet };
}
