import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  RotateCw,
  X,
} from 'lucide-react';
import {
  BackgroundJob,
  countActiveJobs,
  countFinishedJobs,
  getJobStageLabel,
} from '../domain/backgroundQueue';
import { PrivatePhotoImg } from './PrivatePhotoImg';

interface BackgroundQueueBarProps {
  jobs: BackgroundJob[];
  activeItemId: string;
  onOpenItem: (itemId: string) => void;
  onRetryJob: (itemId: string) => void;
  onRetryAllFailed: () => void;
  onDismissJob: (itemId: string) => void;
  onClearFinished: () => void;
}

export function BackgroundQueueBar({
  jobs,
  activeItemId,
  onOpenItem,
  onRetryJob,
  onRetryAllFailed,
  onDismissJob,
  onClearFinished,
}: BackgroundQueueBarProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (jobs.length === 0) return null;

  const activeCount = countActiveJobs(jobs);
  const finishedCount = countFinishedJobs(jobs);
  const liveCount = jobs.filter((j) => j.stage === 'live').length;
  const readyCount = jobs.filter((j) => j.stage === 'ready').length;
  const failedCount = jobs.filter((j) => j.stage === 'failed').length;

  const summaryParts: string[] = [];
  if (activeCount > 0) {
    summaryParts.push(`Working on ${activeCount} ${activeCount === 1 ? 'item' : 'items'}`);
  }
  if (liveCount > 0) summaryParts.push(`${liveCount} live`);
  if (readyCount > 0) summaryParts.push(`${readyCount} ready`);
  if (failedCount > 0) summaryParts.push(`${failedCount} need attention`);

  return (
    <section
      aria-label="Background item queue"
      className="mb-6 rounded-xl border border-[#D6D3CD] bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {activeCount > 0 ? (
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#14532D]" aria-hidden="true" />
          ) : (
            <Layers className="h-5 w-5 shrink-0 text-[#14532D]" aria-hidden="true" />
          )}
          <div>
            <p className="text-base font-bold text-[#111827]">
              Background queue ({jobs.length})
            </p>
            <p className="text-sm text-[#4B5563]">
              {summaryParts.join(' · ') || 'All caught up'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {failedCount > 0 && (
            <button
              type="button"
              onClick={onRetryAllFailed}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#14532D] px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Retry failed ({failedCount})
            </button>
          )}
          {finishedCount > 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              className="min-h-[40px] rounded-lg border border-[#D6D3CD] bg-white px-3 py-1.5 text-sm font-semibold text-[#374151] hover:bg-[#F3F2EE] whitespace-nowrap"
            >
              Clear done
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#D6D3CD] bg-white px-3 py-1.5 text-sm font-semibold text-[#374151] hover:bg-[#F3F2EE] whitespace-nowrap"
          >
            {collapsed ? (
              <>
                Show <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </>
            ) : (
              <>
                Hide <ChevronUp className="h-4 w-4" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {jobs.map((job) => {
            const isCurrent = job.itemId === activeItemId;
            const stageLabel = getJobStageLabel(job);

            return (
              <div
                key={job.itemId}
                className={`flex items-center gap-3 rounded-lg border p-2.5 ${
                  job.stage === 'failed'
                    ? 'border-[#DC2626] bg-[#FEF2F2]'
                    : job.stage === 'live'
                      ? 'border-[#BBF7D0] bg-[#F0FDF4]'
                      : isCurrent
                        ? 'border-[#14532D] bg-[#FAFAF8]'
                        : 'border-[#E5E3DD] bg-[#FAFAF8]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenItem(job.itemId)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-[#D6D3CD] bg-white">
                    {job.thumbnailUrl ? (
                      <PrivatePhotoImg
                        src={job.thumbnailUrl}
                        alt={job.label}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-[#6B7280]">
                        Photo
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-[#111827]">{job.label}</p>
                    <p
                      className={`mt-0.5 flex items-center gap-1.5 text-xs font-semibold ${
                        job.stage === 'failed'
                          ? 'text-[#991B1B]'
                          : job.stage === 'live' || job.stage === 'ready'
                            ? 'text-[#14532D]'
                            : 'text-[#374151]'
                      }`}
                    >
                      {job.stage === 'generating' || job.stage === 'publishing' ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                      ) : job.stage === 'queued' ? (
                        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : job.stage === 'failed' ? (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{stageLabel}</span>
                    </p>
                    {job.stage === 'failed' && job.message && (
                      <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-[#991B1B]">
                        {job.message}
                      </p>
                    )}
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  {job.stage === 'failed' && (
                    <button
                      type="button"
                      onClick={() => onRetryJob(job.itemId)}
                      aria-label={`Retry ${job.label}`}
                      title="Retry"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#14532D] bg-white text-[#14532D] hover:bg-[#F0FDF4]"
                    >
                      <RotateCw className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {job.stage === 'live' && job.listingUrl && (
                    <a
                      href={job.listingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${job.label} on eBay`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#14532D] bg-white text-[#14532D] hover:bg-[#F0FDF4]"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                  )}
                  {(job.stage === 'ready' || job.stage === 'live' || job.stage === 'failed') && (
                    <button
                      type="button"
                      onClick={() => onDismissJob(job.itemId)}
                      aria-label={`Dismiss ${job.label} from queue`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#4B5563] hover:bg-[#F3F2EE] hover:text-[#111827]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
