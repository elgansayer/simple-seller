export type BackgroundJobStage =
  | 'queued'
  | 'generating'
  | 'publishing'
  | 'ready'
  | 'live'
  | 'failed';

export interface BackgroundJob {
  itemId: string;
  label: string;
  thumbnailUrl: string;
  stage: BackgroundJobStage;
  autoPublish: boolean;
  message: string;
  listingUrl?: string;
  startedAt: string;
  updatedAt: string;
}

export const MAX_CONCURRENT_BACKGROUND_JOBS = 4;

export function isJobActive(job: Pick<BackgroundJob, 'stage'>): boolean {
  return (
    job.stage === 'queued' ||
    job.stage === 'generating' ||
    job.stage === 'publishing'
  );
}

export function isJobRunning(job: Pick<BackgroundJob, 'stage'>): boolean {
  return job.stage === 'generating' || job.stage === 'publishing';
}

export function countActiveJobs(jobs: BackgroundJob[]): number {
  return jobs.filter(isJobActive).length;
}

export function countFinishedJobs(jobs: BackgroundJob[]): number {
  return jobs.filter((job) => !isJobActive(job)).length;
}

export function upsertBackgroundJob(
  jobs: BackgroundJob[],
  nextJob: BackgroundJob,
): BackgroundJob[] {
  const exists = jobs.some((job) => job.itemId === nextJob.itemId);
  if (exists) {
    return jobs.map((job) => (job.itemId === nextJob.itemId ? nextJob : job));
  }
  return [nextJob, ...jobs];
}

export function removeFinishedJobs(jobs: BackgroundJob[]): BackgroundJob[] {
  return jobs.filter(isJobActive);
}

export function getJobStageLabel(job: Pick<BackgroundJob, 'stage' | 'autoPublish'>): string {
  switch (job.stage) {
    case 'queued':
      return job.autoPublish ? 'Queued · Auto-post' : 'Queued';
    case 'generating':
      return 'Writing listing…';
    case 'publishing':
      return 'Posting to eBay…';
    case 'ready':
      return 'Ready to check';
    case 'live':
      return 'Live on eBay!';
    case 'failed':
      return 'Needs attention';
  }
}

export function pickNextQueuedJobIds(
  jobs: BackgroundJob[],
  maxConcurrent = MAX_CONCURRENT_BACKGROUND_JOBS,
): string[] {
  const runningCount = jobs.filter(isJobRunning).length;
  const availableSlots = Math.max(0, maxConcurrent - runningCount);
  if (availableSlots === 0) return [];

  // Process oldest queued jobs first (FIFO)
  const queuedOldestFirst = [...jobs]
    .filter((job) => job.stage === 'queued')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  return queuedOldestFirst.slice(0, availableSlots).map((job) => job.itemId);
}
