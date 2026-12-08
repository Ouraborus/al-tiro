import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * `/panel`: the merchant dashboard with the store's sales, peak hours and exit-check results
 * (issue #35), read from the API for a window of local days.
 */
export const merchantMetricsFeature: FeatureDefinition = {
  id: 'merchant-metrics',
  path: '/panel',
  order: 7,
  access: 'seller',
  audience: 'merchant',
  title: (strings) => strings.merchantMetrics.title,
  load: async () => {
    const [{ MerchantMetricsView }] = await Promise.all([
      import('./merchant-metrics-view'),
      import('./merchant-metrics.css'),
    ]);
    return defineView('at-merchant-metrics', MerchantMetricsView);
  },
};
