import type { Job } from '@/types/api';
import { isActiveJob } from './status';
type IntegrationState = Pick<Job, 'type' | 'status'>;
export function isProcessingIntegration(job: IntegrationState) {
  return job.type === 'integration' && isActiveJob(job.status);
}
export function isReviewableIntegration(job: IntegrationState) {
  return job.type === 'integration' && job.status === 'review';
}
