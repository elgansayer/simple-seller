import { generateListingDraftWithGemini } from './geminiListing.ts';
import {
  getEbayConnectionStatusForUser,
  isEbayConfigured,
  publishFixedPriceToEbay,
  uploadPhotosToEbay,
} from './marketplaces/adapters.ts';
import {
  checkAndIncrementDailyGenerationLimit,
  claimOrGetPublicationOperation,
  readPrivatePhoto,
  updatePublicationOperation,
} from './store.ts';
import type {
  GeneratedDraftProposal,
  ItemCondition,
  MarketplaceId,
  SellerItem,
  SellerSettings,
} from '../src/domain/types.ts';

export type ServerBackgroundJobStage =
  | 'queued'
  | 'generating'
  | 'publishing'
  | 'ready'
  | 'live'
  | 'failed';

export interface ServerBackgroundJob {
  itemId: string;
  uid: string;
  label: string;
  thumbnailUrl: string;
  stage: ServerBackgroundJobStage;
  autoPublish: boolean;
  message: string;
  listingUrl?: string;
  externalListingId?: string;
  operationId?: string;
  accountIdentity?: string;
  proposal?: GeneratedDraftProposal;
  filledItem?: SellerItem;
  startedAt: string;
  updatedAt: string;
  attempts: number;
}

interface InternalJobPayload {
  item: SellerItem;
  autoPublish: boolean;
  listingInstructions: string;
  instructionVersion: number;
  sellerDefaults?: Partial<SellerSettings>;
  clarifyingAnswers?: string;
  inlinePhotos?: Array<{ mimeType: string; base64Data: string }>;
}

interface InternalJobRecord {
  job: ServerBackgroundJob;
  payload: InternalJobPayload;
}

const MAX_CONCURRENT_SERVER_JOBS_PER_USER = 2;
const MAX_JOBS_RETAINED_PER_USER = 50;

const jobsByKey = new Map<string, InternalJobRecord>();
const runningKeysByUser = new Map<string, Set<string>>();

function jobKey(uid: string, itemId: string): string {
  return `${uid}:${itemId}`;
}

export function isTransientServerError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  return /fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|network|timeout|temporarily unavailable|502|503|504/i.test(
    msg,
  );
}

function sanitizeServerEbayHtml(raw: string | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
    .trim();
  return cleaned ? cleaned.slice(0, 12000) : undefined;
}

const VALID_CONDITIONS = new Set<ItemCondition>([
  'new_with_tags',
  'new_without_tags',
  'very_good',
  'good',
  'satisfactory',
  'for_parts',
]);

export function mergeProposalIntoItem(
  item: SellerItem,
  proposal: GeneratedDraftProposal,
  instructionVersion: number,
  clarifyingAnswers?: string,
): SellerItem {
  const suggestedCond =
    proposal.suggestedCondition && VALID_CONDITIONS.has(proposal.suggestedCondition)
      ? proposal.suggestedCondition
      : undefined;
  const suggestedPrice =
    proposal.pricingGuidance?.suggestedMarketAverageGbp ||
    proposal.pricingGuidance?.suggestedQuickSaleGbp ||
    0;

  const nextCondition: ItemCondition =
    item.conditionConfirmed && item.condition !== 'unset'
      ? item.condition
      : suggestedCond ?? 'good';
  const nextConditionConfirmed = true;

  const nextPriceGbp =
    item.priceConfirmed && item.priceGbp > 0
      ? item.priceGbp
      : suggestedPrice > 0
        ? Math.round(suggestedPrice * 100) / 100
        : item.priceGbp;
  const nextPriceConfirmed = item.priceConfirmed || nextPriceGbp > 0;

  const nextPostageType = proposal.suggestedPostageType || item.postageType || 'both';
  const nextPostageCostGbp =
    typeof proposal.suggestedPostageCostGbp === 'number' &&
    Number.isFinite(proposal.suggestedPostageCostGbp) &&
    proposal.suggestedPostageCostGbp >= 0
      ? Math.round(proposal.suggestedPostageCostGbp * 100) / 100
      : item.postageCostGbp;
  const nextPostageService =
    proposal.suggestedPostageService?.trim() || item.postageService || 'Royal Mail Tracked 48';

  const now = new Date().toISOString();
  const nextNotes = clarifyingAnswers?.trim()
    ? `${item.sellerNotes ? `${item.sellerNotes}\n` : ''}${clarifyingAnswers.trim()}`
    : item.sellerNotes;

  return {
    ...item,
    title: proposal.proposedTitle.slice(0, 80),
    description: proposal.proposedDescription.slice(0, 4000),
    category: proposal.suggestedCategory || item.category,
    ebayCategoryId: proposal.suggestedEbayCategoryId || item.ebayCategoryId,
    condition: nextCondition,
    conditionConfirmed: nextConditionConfirmed,
    priceGbp: nextPriceGbp,
    priceConfirmed: nextPriceConfirmed,
    postageType: nextPostageType,
    postageCostGbp: nextPostageCostGbp,
    postageService: nextPostageService,
    knownDefects: item.knownDefects || proposal.suggestedDefectsNote || '',
    observedFacts: proposal.observedFacts || [],
    uncertainSuggestions: proposal.uncertainSuggestions || [],
    missingQuestions: proposal.missingQuestions || [],
    sellerNotes: nextNotes,
    instructionVersionUsed: instructionVersion,
    updatedAt: now,
  };
}

function detectImageMagicBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

function loadPhotosForItem(
  uid: string,
  item: SellerItem,
  inlinePhotos?: Array<{ mimeType: string; base64Data: string }>,
): Array<{ buffer: Buffer; filename: string; mimeType: string; base64Data: string }> {
  const loaded: Array<{ buffer: Buffer; filename: string; mimeType: string; base64Data: string }> = [];

  for (let i = 0; i < (item.photos ?? []).slice(0, 12).length; i += 1) {
    const p = item.photos[i];
    if (p.id && p.id.startsWith('ph_')) {
      const found = readPrivatePhoto(uid, p.id);
      if (found) {
        loaded.push({
          buffer: found.buffer,
          filename: found.record.filename || `photo-${i + 1}.jpg`,
          mimeType: found.record.mimeType || 'image/jpeg',
          base64Data: found.buffer.toString('base64'),
        });
        continue;
      }
    }
    if (typeof p.url === 'string' && p.url.startsWith('data:image/')) {
      const commaIdx = p.url.indexOf(',');
      if (commaIdx > 0) {
        const b64 = p.url.slice(commaIdx + 1);
        const buf = Buffer.from(b64, 'base64');
        const detected = detectImageMagicBytes(buf);
        if (buf.length > 0 && buf.length <= 8 * 1024 * 1024 && detected) {
          loaded.push({
            buffer: buf,
            filename: `photo-${i + 1}.jpg`,
            mimeType: detected,
            base64Data: b64,
          });
        }
      }
    }
  }

  if (loaded.length === 0 && Array.isArray(inlinePhotos)) {
    for (let i = 0; i < inlinePhotos.slice(0, 6).length; i += 1) {
      const p = inlinePhotos[i];
      if (!p || typeof p.base64Data !== 'string') continue;
      const buf = Buffer.from(p.base64Data, 'base64');
      const detected = detectImageMagicBytes(buf);
      if (buf.length > 0 && buf.length <= 8 * 1024 * 1024 && detected) {
        loaded.push({
          buffer: buf,
          filename: `photo-${i + 1}.jpg`,
          mimeType: detected,
          base64Data: p.base64Data,
        });
      }
    }
  }

  return loaded;
}

function pruneOldUserJobs(uid: string): void {
  const userJobs = Array.from(jobsByKey.entries())
    .filter(([, rec]) => rec.job.uid === uid)
    .sort((a, b) => b[1].job.startedAt.localeCompare(a[1].job.startedAt));

  if (userJobs.length <= MAX_JOBS_RETAINED_PER_USER) return;
  for (const [key, rec] of userJobs.slice(MAX_JOBS_RETAINED_PER_USER)) {
    if (rec.job.stage === 'ready' || rec.job.stage === 'live' || rec.job.stage === 'failed') {
      jobsByKey.delete(key);
    }
  }
}

async function runWithTransientRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 2,
  delayMs = 2000,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isTransientServerError(err)) {
        await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function executeServerJob(key: string): Promise<void> {
  const rec = jobsByKey.get(key);
  if (!rec) return;

  const { uid, itemId } = rec.job;
  const setStage = (
    stage: ServerBackgroundJobStage,
    message: string,
    extra?: Partial<ServerBackgroundJob>,
  ) => {
    const current = jobsByKey.get(key);
    if (!current) return;
    current.job = {
      ...current.job,
      ...extra,
      stage,
      message,
      updatedAt: new Date().toISOString(),
    };
  };

  try {
    rec.job.attempts += 1;
    const loadedPhotos = loadPhotosForItem(uid, rec.payload.item, rec.payload.inlinePhotos);
    if (loadedPhotos.length === 0) {
      setStage(
        'failed',
        'Photos for this item could not be found on the server. Please open it and re-add the photo.',
      );
      return;
    }

    // Step 1: Generate listing with Gemini (skip if a retry already has a valid proposal!)
    let proposal = rec.job.proposal;
    let filledItem = rec.job.filledItem;

    if (!proposal || !filledItem) {
      const quota = checkAndIncrementDailyGenerationLimit(uid, 200);
      if (!quota.allowed) {
        setStage('failed', 'Daily drafting limit reached. Please try again tomorrow.');
        return;
      }

      setStage('generating', 'Checking UK prices and writing your listing on the server…');
      proposal = await runWithTransientRetry(
        () =>
          generateListingDraftWithGemini({
            photos: loadedPhotos.slice(0, 6).map((p) => ({
              mimeType: p.mimeType,
              base64Data: p.base64Data,
            })),
            sellerNotes: rec.payload.item.sellerNotes || '',
            clarifyingAnswers: rec.payload.clarifyingAnswers || '',
            listingInstructions: rec.payload.listingInstructions || '',
            itemOnlyInstructions: rec.payload.item.itemOnlyInstructions || '',
            selectedMarketplaces:
              Array.isArray(rec.payload.item.selectedMarketplaces) &&
              rec.payload.item.selectedMarketplaces.length > 0
                ? rec.payload.item.selectedMarketplaces
                : (['ebay'] as MarketplaceId[]),
            sellerDefaults: rec.payload.sellerDefaults as Record<string, never> | undefined,
            existingKnownDefects: rec.payload.item.knownDefects || '',
          }),
        2,
        2000,
      );

      filledItem = mergeProposalIntoItem(
        rec.payload.item,
        proposal,
        rec.payload.instructionVersion,
        rec.payload.clarifyingAnswers,
      );

      setStage('generating', 'Listing drafted.', {
        label: filledItem.title.trim() || rec.job.label,
        proposal,
        filledItem,
      });
    }

    // Step 2: Optional Auto-Post directly to eBay UK on the server
    const ebayStatus = getEbayConnectionStatusForUser(uid);
    const shouldAutoPublish =
      rec.payload.autoPublish && isEbayConfigured() && ebayStatus.connected;

    if (!shouldAutoPublish) {
      setStage('ready', 'Listing ready to check and post.', {
        label: filledItem.title.trim() || rec.job.label,
        proposal,
        filledItem,
      });
      return;
    }

    if (!filledItem.title.trim() || !filledItem.priceConfirmed || filledItem.priceGbp <= 0) {
      setStage(
        'failed',
        'Could not estimate a confident price for this item. Tap to check and enter a price.',
        {
          label: filledItem.title.trim() || rec.job.label,
          proposal,
          filledItem,
        },
      );
      return;
    }

    setStage('publishing', 'Uploading photos & posting to eBay UK…', {
      label: filledItem.title.trim() || rec.job.label,
      proposal,
      filledItem,
    });

    const reviewedHash =
      filledItem.reviewedHash ||
      filledItem.materialRevisionHash ||
      `srv_${filledItem.id}_${filledItem.priceGbp}`;
    const reviewedItem: SellerItem = {
      ...filledItem,
      reviewedHash,
      reviewedRevisionId: filledItem.reviewedRevisionId || `rev_${Date.now()}`,
      updatedAt: new Date().toISOString(),
    };

    const { operation, alreadyActiveOrDone } = claimOrGetPublicationOperation({
      uid,
      itemId: reviewedItem.id,
      marketplace: 'ebay',
      accountIdentity: ebayStatus.accountIdentity,
      reviewedRevisionHash: reviewedHash,
    });

    if (alreadyActiveOrDone && operation.status === 'succeeded' && operation.listingUrl) {
      setStage('live', 'Posted live on eBay UK!', {
        label: reviewedItem.title.trim() || rec.job.label,
        listingUrl: operation.listingUrl,
        externalListingId: operation.externalListingId,
        operationId: operation.operationId,
        accountIdentity: operation.accountIdentity || ebayStatus.accountIdentity,
        proposal,
        filledItem: { ...reviewedItem, status: 'listed' },
      });
      return;
    }

    updatePublicationOperation(operation.operationId, {
      status: 'running',
      attempts: operation.attempts + 1,
    });

    const uploadRes = await runWithTransientRetry(
      () =>
        uploadPhotosToEbay(
          uid,
          loadedPhotos.map((p) => ({
            buffer: p.buffer,
            filename: p.filename,
            mimeType: p.mimeType,
          })),
        ),
      2,
      1500,
    );

    if (!uploadRes.success || uploadRes.urls.length === 0) {
      const msg = uploadRes.error || 'Could not upload photos to eBay UK.';
      updatePublicationOperation(operation.operationId, { status: 'failed', lastError: msg });
      setStage('failed', msg, {
        label: reviewedItem.title.trim() || rec.job.label,
        operationId: operation.operationId,
        proposal,
        filledItem: reviewedItem,
      });
      return;
    }

    const ebayDescriptionHtml = sanitizeServerEbayHtml(proposal.ebayHtml?.htmlBody);
    const publishRes = await publishFixedPriceToEbay({
      uid,
      item: reviewedItem,
      ebayUuid: operation.ebayUuid,
      uploadedPictureUrls: uploadRes.urls,
      ebayDescriptionHtml,
    });

    if (publishRes.success && publishRes.externalListingId && publishRes.listingUrl) {
      updatePublicationOperation(operation.operationId, {
        status: 'succeeded',
        externalListingId: publishRes.externalListingId,
        listingUrl: publishRes.listingUrl,
        lastError: '',
      });
      setStage('live', 'Posted live on eBay UK!', {
        label: reviewedItem.title.trim() || rec.job.label,
        listingUrl: publishRes.listingUrl,
        externalListingId: publishRes.externalListingId,
        operationId: operation.operationId,
        accountIdentity: ebayStatus.accountIdentity,
        proposal,
        filledItem: { ...reviewedItem, status: 'listed' },
      });
      return;
    }

    const failMsg = publishRes.error || 'Posting to eBay UK did not succeed. Tap to check or retry.';
    updatePublicationOperation(operation.operationId, {
      status: publishRes.ambiguousTimeout ? 'reconciling_unknown' : 'failed',
      lastError: failMsg,
    });
    setStage('failed', failMsg, {
      label: reviewedItem.title.trim() || rec.job.label,
      operationId: operation.operationId,
      proposal,
      filledItem: reviewedItem,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Could not finish this item right now.';
    const friendlyMsg =
      rawMsg === 'GEMINI_NOT_CONFIGURED'
        ? 'Automatic listing drafter is not configured on the server.'
        : /429|RESOURCE_EXHAUSTED/i.test(rawMsg)
          ? 'Busy right now — tap Retry in a moment.'
          : rawMsg;
    setStage('failed', friendlyMsg);
  } finally {
    const userRunning = runningKeysByUser.get(uid);
    userRunning?.delete(key);
    pumpUserQueue(uid);
  }
}

function pumpUserQueue(uid: string): void {
  let userRunning = runningKeysByUser.get(uid);
  if (!userRunning) {
    userRunning = new Set<string>();
    runningKeysByUser.set(uid, userRunning);
  }

  if (userRunning.size >= MAX_CONCURRENT_SERVER_JOBS_PER_USER) return;

  const queuedForUser = Array.from(jobsByKey.entries())
    .filter(([, rec]) => rec.job.uid === uid && rec.job.stage === 'queued')
    .sort((a, b) => a[1].job.startedAt.localeCompare(b[1].job.startedAt));

  for (const [key] of queuedForUser) {
    if (userRunning.size >= MAX_CONCURRENT_SERVER_JOBS_PER_USER) break;
    if (userRunning.has(key)) continue;
    userRunning.add(key);
    void executeServerJob(key);
  }
}

export function enqueueServerItemJob(
  uid: string,
  payload: InternalJobPayload,
): ServerBackgroundJob {
  const key = jobKey(uid, payload.item.id);
  const existing = jobsByKey.get(key);
  const now = new Date().toISOString();

  // If already actively running, return current state without duplicating
  if (
    existing &&
    (existing.job.stage === 'queued' ||
      existing.job.stage === 'generating' ||
      existing.job.stage === 'publishing')
  ) {
    return existing.job;
  }

  const photoCount = payload.item.photos?.length || 0;
  const label =
    payload.item.title.trim() ||
    `Item (${photoCount} ${photoCount === 1 ? 'photo' : 'photos'})`;

  const job: ServerBackgroundJob = {
    itemId: payload.item.id,
    uid,
    label,
    thumbnailUrl: payload.item.photos?.[0]?.url || '',
    stage: 'queued',
    autoPublish: payload.autoPublish,
    message: payload.autoPublish
      ? 'Queued on server · Auto-post to eBay UK'
      : 'Queued on server · Writing listing…',
    startedAt: existing?.job.startedAt || now,
    updatedAt: now,
    attempts: existing?.job.attempts || 0,
    // Keep previously generated proposal if retrying a failed publish step for the same item
    proposal: existing?.job.proposal,
    filledItem: existing?.job.filledItem,
  };

  jobsByKey.set(key, { job, payload });
  pruneOldUserJobs(uid);
  pumpUserQueue(uid);
  return jobsByKey.get(key)?.job || job;
}

export function retryServerItemJob(uid: string, itemId: string): ServerBackgroundJob | null {
  const key = jobKey(uid, itemId);
  const rec = jobsByKey.get(key);
  if (!rec) return null;
  if (rec.job.stage === 'queued' || rec.job.stage === 'generating' || rec.job.stage === 'publishing') {
    return rec.job;
  }

  rec.job = {
    ...rec.job,
    stage: 'queued',
    message: rec.job.autoPublish
      ? 'Retrying on server · Auto-post to eBay UK…'
      : 'Retrying on server…',
    updatedAt: new Date().toISOString(),
  };
  pumpUserQueue(uid);
  return rec.job;
}

export function listServerItemJobs(uid: string): ServerBackgroundJob[] {
  return Array.from(jobsByKey.values())
    .filter((rec) => rec.job.uid === uid)
    .map((rec) => rec.job)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function dismissServerItemJob(uid: string, itemId: string): boolean {
  const key = jobKey(uid, itemId);
  const rec = jobsByKey.get(key);
  if (!rec) return false;
  if (rec.job.stage === 'queued' || rec.job.stage === 'generating' || rec.job.stage === 'publishing') {
    return false;
  }
  return jobsByKey.delete(key);
}

export function clearFinishedServerItemJobs(uid: string): number {
  let removed = 0;
  for (const [key, rec] of jobsByKey.entries()) {
    if (
      rec.job.uid === uid &&
      (rec.job.stage === 'ready' || rec.job.stage === 'live' || rec.job.stage === 'failed')
    ) {
      jobsByKey.delete(key);
      removed += 1;
    }
  }
  return removed;
}

export function deleteAllServerJobsForUser(uid: string): number {
  let removed = 0;
  for (const [key, rec] of jobsByKey.entries()) {
    if (rec.job.uid === uid) {
      jobsByKey.delete(key);
      removed += 1;
    }
  }
  runningKeysByUser.delete(uid);
  return removed;
}

