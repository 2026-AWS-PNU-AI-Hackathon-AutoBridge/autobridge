import { describe, it, expect } from 'vitest';
import { isProcessingIntegration, isReviewableIntegration } from './integrationJobs';
import type { Job } from '@/types/api';
describe('workflow menu eligibility', () => {
  it('only processing integrations belong to progress', () => {
    for (const status of [
      'queued',
      'running',
      'repairing',
      'review',
      'approved',
      'done',
      'failed',
      'needs_human',
    ] as Job['status'][]) {
      expect(isProcessingIntegration({ type: 'integration', status })).toBe(
        ['queued', 'running', 'repairing'].includes(status),
      );
      expect(isReviewableIntegration({ type: 'integration', status })).toBe(status === 'review');
      for (const type of ['chat', 'fault_test'] as const) {
        expect(isProcessingIntegration({ type, status })).toBe(false);
        expect(isReviewableIntegration({ type, status })).toBe(false);
      }
    }
  });
});
