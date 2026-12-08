import { defineView, type FeatureDefinition } from '../../app/feature';

/** Screen 1 — entering the store from the QR at its door. */
export const storeEntryFeature: FeatureDefinition = {
  id: 'store-entry',
  path: '/s/:storeCode',
  order: 10,
  access: 'buyer',
  audience: 'shopper',
  title: (strings) => strings.storeEntry.title,
  load: async () => {
    const [{ StoreEntryView }] = await Promise.all([
      import('./store-entry-view'),
      import('./store-entry.css'),
    ]);
    return defineView('at-store-entry', StoreEntryView);
  },
};
