import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * `/impacto` (#24): the public impact case as a calculator. Static and reachable without a
 * session, because it is the page a judge or a merchant reads before signing up.
 */
export const impactCalculatorFeature: FeatureDefinition = {
  id: 'impact-calculator',
  path: '/impacto',
  order: 2,
  title: (strings) => strings.impact.title,
  load: async () => {
    const [{ ImpactCalculatorView }] = await Promise.all([
      import('./impact-calculator-view'),
      import('./impact-calculator.css'),
    ]);
    return defineView('at-impact-calculator', ImpactCalculatorView);
  },
};
