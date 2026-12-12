import { defineView, type FeatureDefinition } from '../../app/feature';

/** Screen 2 — scanning products with the camera (or typing their code). */
export const scannerFeature: FeatureDefinition = {
  id: 'scanner',
  path: '/escanear',
  order: 20,
  access: 'buyer',
  audience: 'shopper',
  // The camera is the screen: the notice starts folded so it never covers the viewfinder (#398).
  demoNotice: 'collapsed',
  title: (strings) => strings.scanner.title,
  load: async () => {
    const [{ ScannerView }] = await Promise.all([import('./scanner-view'), import('./scanner.css')]);
    return defineView('at-scanner', ScannerView);
  },
};
