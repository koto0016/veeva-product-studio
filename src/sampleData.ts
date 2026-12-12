import seed from '../seed/quick-refund.json';
import v1Html from '../prototypes/quick-refund/v1/index.html?raw';
import v2Html from './samples/quick-refund-v2.html?raw';
import type { Feature } from './types';

export const SAMPLE_V1_HTML: string = v1Html;
export const SAMPLE_V2_HTML: string = v2Html;

/** Seed shared with the Rust backend (seed/quick-refund.json). */
export function createSampleFeature(): Feature {
  const base = structuredClone(seed) as unknown as Omit<Feature, 'versions' | 'e2eResults'>;
  return {
    ...base,
    versions: [
      {
        version: 1,
        label: 'v1',
        kind: 'static-html',
        title: 'Quick Refund Flow v1',
        summary: 'Initial interactive refund selector with store credit bonus.',
        createdAt: '2026-12-10T22:30:00Z',
        author: 'creator-demo',
        htmlContent: SAMPLE_V1_HTML,
      },
    ],
    e2eResults: {},
  };
}
