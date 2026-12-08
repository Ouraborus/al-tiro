import { defineView, type FeatureDefinition } from '../../app/feature';

/** Screen 5 — the digital receipt staff scan at the exit. */
export const exitPassFeature: FeatureDefinition = {
  id: 'exit-pass',
  path: '/comprobante',
  order: 50,
  access: 'buyer',
  audience: 'shopper',
  title: (strings) => strings.exitPass.title,
  load: async () => {
    const [{ ExitPassView }] = await Promise.all([import('./exit-pass-view'), import('./exit-pass.css')]);
    return defineView('at-exit-pass', ExitPassView);
  },
};
