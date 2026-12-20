import 'dotenv/config';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { type VerifiedUser, verifyFirebaseIdToken } from './server/authVerify.ts';
import {
  generateListingDraftWithGemini,
  getConfiguredListingModel,
} from './server/geminiListing.ts';
import {
  buildEbayAuthorizeUrl,
  checkEbayListingStatus,
  endEbayFixedPriceListing,
  exchangeEbayCodeForTokens,
  getEbayConnectionStatusForUser,
  getMarketplaceCapabilities,
  isEbayConfigured,
  publishFixedPriceToEbay,
  uploadPhotosToEbay,
} from './server/marketplaces/adapters.ts';
import {
  STATE_COOKIE_NAME,
  consumeEbayOAuthState,
  createEbayOAuthState,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
} from './server/oauthHelpers.ts';
import {
  cancelQueuedOperationsForItem,
  checkAndIncrementDailyGenerationLimit,
  claimOrGetPublicationOperation,
  deleteAllServerDataForUser,
  deleteEbayConnection,
  deleteEbayConnectionByAccountIdentity,
  deletePrivatePhoto,
  getLatestPublicationOperationForItem,
  getPublicationOperation,
  readPrivatePhoto,
  savePrivatePhoto,
  updatePublicationOperation,
} from './server/store.ts';
import {
  computeEbayChallengeResponse,
  resolveDeletionEndpointUrl,
  verifyEbayNotificationSignature,
} from './server/ebayAccountDeletion.ts';
import {
  clearFinishedServerItemJobs,
  deleteAllServerJobsForUser,
  dismissServerItemJob,
  enqueueServerItemJob,
  listServerItemJobs,
  retryServerItemJob,
} from './server/jobRunner.ts';
import type { MarketplaceId, SellerItem, SellerSettings } from './src/domain/types.ts';

interface AuthedRequest extends Request {
  verifiedUser?: VerifiedUser;
  rawBody?: Buffer;
}

const app = express();
app.set('trust proxy', 1);
app.use(
  express.json({
    limit: '16mb',
    verify: (req, _res, buf) => {
      (req as AuthedRequest).rawBody = buf;
    },
  }),
);
app.use(cookieParser());

// Prevent caching of private API responses in browsers or service workers
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  next();
});

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) {
    res.status(401).json({ error: 'Please sign in with Google first.' });
    return;
  }
  try {
    req.verifiedUser = await verifyFirebaseIdToken(match[1].trim());
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Sign-in verification failed.',
    });
  }
}

async function optionalAuth(
  req: AuthedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (match) {
    try {
      req.verifiedUser = await verifyFirebaseIdToken(match[1].trim());
    } catch {
      // Unverified optional token treated as anonymous
    }
  }
  next();
}

// 1. Capabilities & honest readiness summary (no secrets ever returned)
app.get('/api/capabilities', optionalAuth, (req: AuthedRequest, res) => {
  const uid = req.verifiedUser?.uid ?? null;
  const geminiConfigured = Boolean(
    process.env['GEMINI_API_KEY'] && process.env['GEMINI_API_KEY'] !== 'MY_GEMINI_API_KEY',
  );
  res.json({
    geminiConfigured,
    geminiModel: getConfiguredListingModel(),
    ebay: getEbayConnectionStatusForUser(uid),
    marketplaces: getMarketplaceCapabilities(uid),
  });
});

// 2. eBay Official OAuth 2.0 Flow (browser-bound CSRF state + popup callback)
app.get('/api/auth/ebay/url', requireAuth, (req: AuthedRequest, res) => {
  if (!isEbayConfigured()) {
    res.status(503).json({
      error:
        'eBay connection is not set up yet by the person who looks after this app. You can still prepare listings and copy them into eBay.',
    });
    return;
  }
  const uid = req.verifiedUser!.uid;
  const { state, nonce } = createEbayOAuthState(uid);
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });
  const url = buildEbayAuthorizeUrl(state);
  res.json({ url });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const errorDesc =
    typeof req.query['error_description'] === 'string'
      ? req.query['error_description']
      : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error) {
    res
      .status(400)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          `eBay returned an error: ${error}${errorDesc ? ` — ${errorDesc}` : ''}`,
        ),
      );
    return;
  }

  if (!code) {
    res
      .status(400)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          'eBay did not return an authorisation code. In eBay Developer Portal, make sure OAuth (new security) is selected on your RuName.',
        ),
      );
    return;
  }

  const check = consumeEbayOAuthState(state, stateNonce);
  if (!check.valid || !check.uid) {
    const reasonMsg =
      check.reason === 'missing_cookie'
        ? 'Your browser blocked the sign-in cookie inside the preview window. Try allowing third-party cookies for this site, or connect eBay from your published Cloud Run web address instead of the AI Studio preview frame.'
        : 'The eBay sign-in session expired or did not match. Please close this window and click Connect eBay UK again.';
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, reasonMsg));
    return;
  }

  try {
    await exchangeEbayCodeForTokens(check.uid, code);
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('eBay OAuth callback error:', err instanceof Error ? err.message : 'unknown');
    // Return 500 (never 502/503/504 which Nginx intercepts)
    res
      .status(500)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          err instanceof Error ? err.message : 'Could not complete eBay connection.',
        ),
      );
  }
});

app.get(['/privacy', '/privacy/'], (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Simple Seller Privacy Policy</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; font-size: 18px; line-height: 1.6; max-width: 720px; margin: 0 auto; padding: 32px 20px; color: #111827; background: #FAFAF8; }
      h1 { font-size: 28px; margin-bottom: 12px; }
      h2 { font-size: 20px; margin-top: 28px; }
      a { color: #14532D; font-weight: 600; }
      .nav { margin-top: 32px; display: flex; gap: 20px; flex-wrap: wrap; }
    </style>
  </head>
  <body>
    <h1>Simple Seller Privacy Policy</h1>
    <p>Simple Seller helps you draft and publish second-hand item listings to your own eBay UK account and prepare ready-to-paste copy for UK marketplaces.</p>
    <h2>Strict per-profile privacy</h2>
    <p>Every item draft, uploaded photograph, eBay UK connection, background queue job, and device preference is isolated to your signed-in Google profile. Other users cannot access your photos, drafts, or connected accounts.</p>
    <h2>What we store</h2>
    <ul>
      <li>Your Google sign-in ID and email address, used strictly to authenticate you and keep your drafts and settings private to your profile.</li>
      <li>Item photos you upload (with EXIF GPS/location metadata stripped on your device before upload) and listing drafts you create.</li>
      <li>Encrypted eBay OAuth tokens if you choose to connect your eBay UK account, used only when you explicitly publish, check, or end a listing.</li>
    </ul>
    <h2>Your control &amp; account deletion</h2>
    <p>You can disconnect your eBay account at any time in Settings. You can also permanently delete all Simple Seller data for your profile (drafts, saved links, photos, preferences, and eBay tokens) directly inside the app under <strong>Settings → Help and privacy → Delete my account &amp; data</strong>. Simple Seller also honours eBay Marketplace Account Deletion notifications.</p>
    <div class="nav">
      <a href="/">Back to Simple Seller</a>
      <a href="/terms">Terms of Use</a>
    </div>
  </body>
</html>`);
});

app.get(['/terms', '/terms/'], (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Simple Seller Terms of Use</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; font-size: 18px; line-height: 1.6; max-width: 720px; margin: 0 auto; padding: 32px 20px; color: #111827; background: #FAFAF8; }
      h1 { font-size: 28px; margin-bottom: 12px; }
      h2 { font-size: 20px; margin-top: 28px; }
      a { color: #14532D; font-weight: 600; }
      .nav { margin-top: 32px; display: flex; gap: 20px; flex-wrap: wrap; }
    </style>
  </head>
  <body>
    <h1>Simple Seller Terms of Use</h1>
    <p>By using Simple Seller, you agree to these plain-English terms.</p>
    <h2>1. Your listings &amp; accuracy</h2>
    <p>Simple Seller uses your photographs and notes to draft titles, descriptions, conditions, and price guidance. You are responsible for reviewing your listings and ensuring all items you list comply with eBay UK, Vinted, Facebook Marketplace, and Gumtree rules and UK law.</p>
    <h2>2. Connected marketplace accounts</h2>
    <p>Connecting eBay UK via official eBay sign-in authorises Simple Seller to upload item photos and create, check, or end listings on your behalf only when you instruct it to (including when you enable Auto-post). You can disconnect at any time in Settings.</p>
    <h2>3. Live listings &amp; account deletion</h2>
    <p>Deleting a draft or deleting your Simple Seller profile data removes your stored records inside Simple Seller, but does not automatically take down listings that are already live on eBay or other marketplaces. Please end live listings before deleting your profile if you no longer wish to sell them.</p>
    <h2>4. Service availability</h2>
    <p>Simple Seller is provided as-is for personal UK second-hand selling. Marketplace availability, fees, and policies are governed by the respective marketplace platforms.</p>
    <div class="nav">
      <a href="/">Back to Simple Seller</a>
      <a href="/privacy">Privacy Policy</a>
    </div>
  </body>
</html>`);
});

app.get('/api/auth/ebay/status', requireAuth, (req: AuthedRequest, res) => {
  res.json(getEbayConnectionStatusForUser(req.verifiedUser!.uid));
});

app.post('/api/auth/ebay/disconnect', requireAuth, (req: AuthedRequest, res) => {
  const reqHost = req.get('x-forwarded-host') || req.get('host');
  if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, reqHost)) {
    res.status(403).json({ error: 'Request origin not permitted.' });
    return;
  }
  deleteEbayConnection(req.verifiedUser!.uid);
  res.json({ ok: true, status: getEbayConnectionStatusForUser(req.verifiedUser!.uid) });
});

// 2a. Full Per-Profile Account & Server Data Deletion (App Store / Google Play Compliance)
app.post('/api/account/delete-data', requireAuth, (req: AuthedRequest, res) => {
  const reqHost = req.get('x-forwarded-host') || req.get('host');
  if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin, reqHost)) {
    res.status(403).json({ error: 'Request origin not permitted.' });
    return;
  }
  const uid = req.verifiedUser!.uid;
  const deletedJobs = deleteAllServerJobsForUser(uid);
  const storeSummary = deleteAllServerDataForUser(uid);
  res.json({
    deleted: true,
    summary: {
      deletedJobs,
      ...storeSummary,
    },
  });
});

// 2b. eBay Marketplace Account Deletion / Closure Notification Webhook (GDPR / eBay Production Compliance)
app.get('/api/ebay/account-deletion', (req, res) => {
  const challengeCode =
    typeof req.query['challenge_code'] === 'string' ? req.query['challenge_code'].trim() : '';
  if (!challengeCode || challengeCode.length > 256) {
    res.status(400).json({ error: 'Missing or invalid challenge_code parameter.' });
    return;
  }

  const verificationToken = (process.env['EBAY_VERIFICATION_TOKEN'] || '').trim();
  if (!verificationToken || verificationToken.length < 32 || verificationToken.length > 80) {
    res.status(503).json({
      error:
        'EBAY_VERIFICATION_TOKEN (32-80 characters) is not configured in Settings → Secrets yet.',
    });
    return;
  }

  const endpointUrl = resolveDeletionEndpointUrl(req);
  const challengeResponse = computeEbayChallengeResponse(
    challengeCode,
    verificationToken,
    endpointUrl,
  );
  res.status(200).type('application/json').json({ challengeResponse });
});

app.post('/api/ebay/account-deletion', async (req: AuthedRequest, res) => {
  const signatureHeader = req.get('x-ebay-signature');
  const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
  const verification = await verifyEbayNotificationSignature(rawBody, signatureHeader);

  if (!verification.hasSignatureHeader) {
    res.status(412).json({ error: 'Missing eBay notification signature.' });
    return;
  }

  if (!verification.verified && verification.reason === 'signature_mismatch') {
    res.status(412).json({ error: 'Invalid eBay notification signature.' });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    metadata?: { topic?: string };
    notification?: {
      data?: {
        username?: string;
        userId?: string;
      };
    };
  };

  // Only delete stored user eBay tokens when the eBay ECDSA signature is cryptographically verified
  if (
    verification.verified &&
    body.metadata?.topic === 'MARKETPLACE_ACCOUNT_DELETION' &&
    body.notification?.data
  ) {
    const identities = [
      typeof body.notification.data.username === 'string' ? body.notification.data.username : '',
      typeof body.notification.data.userId === 'string' ? body.notification.data.userId : '',
    ].filter(Boolean);
    if (identities.length > 0) {
      deleteEbayConnectionByAccountIdentity(identities);
    }
  }

  res.status(200).json({ status: 'acknowledged' });
});

// 3. Private Per-User Photo Storage (verified ownership, magic-byte validation, max 8MB)
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function detectImageMagicBytes(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

app.post('/api/photos', requireAuth, (req: AuthedRequest, res) => {
  const { base64Data, mimeType, width, height } = req.body as {
    base64Data?: string;
    mimeType?: string;
    width?: number;
    height?: number;
  };

  if (typeof base64Data !== 'string' || !base64Data) {
    res.status(400).json({ error: 'Photo data is required.' });
    return;
  }
  if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
    res.status(400).json({ error: 'Please use a JPEG, PNG, or WebP photograph.' });
    return;
  }

  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length === 0 || buffer.length > 8 * 1024 * 1024) {
    res.status(400).json({ error: 'Each photograph must be smaller than 8 MB.' });
    return;
  }

  const detected = detectImageMagicBytes(buffer);
  if (!detected) {
    res.status(400).json({
      error: 'That file does not look like a valid JPEG, PNG, or WebP photograph.',
    });
    return;
  }

  const record = savePrivatePhoto({
    uid: req.verifiedUser!.uid,
    buffer,
    mimeType: detected,
    width: typeof width === 'number' && width > 0 ? Math.min(8000, Math.round(width)) : 1200,
    height: typeof height === 'number' && height > 0 ? Math.min(8000, Math.round(height)) : 900,
  });

  res.status(201).json({
    id: record.id,
    url: `/api/photos/${record.id}`,
    mimeType: record.mimeType,
    width: record.width,
    height: record.height,
  });
});

app.get('/api/photos/:photoId', requireAuth, (req: AuthedRequest, res) => {
  const photoId = String(req.params['photoId'] || '');
  const found = readPrivatePhoto(req.verifiedUser!.uid, photoId);
  if (!found) {
    res.status(404).json({ error: 'Photo not found.' });
    return;
  }
  res.setHeader('Content-Type', found.record.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(found.buffer);
});

app.delete('/api/photos/:photoId', requireAuth, (req: AuthedRequest, res) => {
  const photoId = String(req.params['photoId'] || '');
  const deleted = deletePrivatePhoto(req.verifiedUser!.uid, photoId);
  res.json({ deleted });
});

// 4. Server-Side Gemini Multimodal Listing Generation (signed-in users only, explicit click only, bounded quota)
app.post('/api/listings/generate', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  const {
    photoIds,
    inlinePhotos,
    sellerNotes,
    clarifyingAnswers,
    listingInstructions,
    itemOnlyInstructions,
    selectedMarketplaces,
    sellerDefaults,
    existingKnownDefects,
  } = req.body as {
    photoIds?: string[];
    inlinePhotos?: Array<{ mimeType: string; base64Data: string }>;
    sellerNotes?: string;
    clarifyingAnswers?: string;
    listingInstructions?: string;
    itemOnlyInstructions?: string;
    selectedMarketplaces?: MarketplaceId[];
    sellerDefaults?: Record<string, unknown>;
    existingKnownDefects?: string;
  };

  const quota = checkAndIncrementDailyGenerationLimit(uid, 200);
  if (!quota.allowed) {
    res.status(429).json({
      error: 'You have reached today’s drafting limit. Please try again tomorrow.',
    });
    return;
  }

  const photosToSend: Array<{ mimeType: string; base64Data: string }> = [];

  if (Array.isArray(photoIds) && photoIds.length > 0) {
    for (const id of photoIds.slice(0, 6)) {
      if (typeof id !== 'string') continue;
      const found = readPrivatePhoto(uid, id);
      if (found) {
        photosToSend.push({
          mimeType: found.record.mimeType,
          base64Data: found.buffer.toString('base64'),
        });
      }
    }
  }

  if (photosToSend.length === 0 && Array.isArray(inlinePhotos)) {
    for (const p of inlinePhotos.slice(0, 6)) {
      if (
        p &&
        typeof p.base64Data === 'string' &&
        typeof p.mimeType === 'string' &&
        ALLOWED_MIME_TYPES.has(p.mimeType)
      ) {
        const buf = Buffer.from(p.base64Data, 'base64');
        if (buf.length > 0 && buf.length <= 5 * 1024 * 1024 && detectImageMagicBytes(buf)) {
          photosToSend.push({ mimeType: p.mimeType, base64Data: p.base64Data });
        }
      }
    }
  }

  if (photosToSend.length === 0) {
    res.status(400).json({ error: 'Please add at least one photograph before creating your listing.' });
    return;
  }

  try {
    const proposal = await generateListingDraftWithGemini({
      photos: photosToSend,
      sellerNotes: typeof sellerNotes === 'string' ? sellerNotes : '',
      clarifyingAnswers: typeof clarifyingAnswers === 'string' ? clarifyingAnswers : '',
      listingInstructions: typeof listingInstructions === 'string' ? listingInstructions : '',
      itemOnlyInstructions: typeof itemOnlyInstructions === 'string' ? itemOnlyInstructions : '',
      selectedMarketplaces: Array.isArray(selectedMarketplaces)
        ? selectedMarketplaces
        : ['ebay', 'vinted', 'facebook', 'gumtree'],
      sellerDefaults: sellerDefaults as Record<string, never> | undefined,
      existingKnownDefects: typeof existingKnownDefects === 'string' ? existingKnownDefects : '',
    });
    res.json({ proposal, remainingToday: quota.remaining });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not draft the listing right now.';
    const status = (err as { status?: number })?.status;
    if (msg === 'GEMINI_NOT_CONFIGURED') {
      res.status(503).json({
        error: 'The automatic listing drafter is not set up on this server yet. You can still write or edit the listing yourself.',
      });
      return;
    }
    if (status === 429 || /RESOURCE_EXHAUSTED|429/i.test(msg)) {
      res.status(429).json({
        error: 'The listing drafter hit its current API quota limit. Please wait a minute and try again, or check your Gemini API key tier in Settings → Secrets.',
      });
      return;
    }
    if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
      res.status(403).json({
        error: 'The Gemini API key could not be verified. Please check your key in Settings → Secrets.',
      });
      return;
    }
    console.error('Gemini listing draft error:', msg);
    res.status(500).json({ error: 'Could not draft the listing right now. Please try again in a moment.' });
  }
});

// 4b. Resilient Server-Side Background Job Queue (survives mobile camera switches, background tabs, and brief drops)
app.post('/api/jobs/enqueue', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  const {
    item,
    autoPublish,
    listingInstructions,
    instructionVersion,
    sellerDefaults,
    clarifyingAnswers,
    inlinePhotos,
  } = req.body as {
    item?: SellerItem;
    autoPublish?: boolean;
    listingInstructions?: string;
    instructionVersion?: number;
    sellerDefaults?: Partial<SellerSettings>;
    clarifyingAnswers?: string;
    inlinePhotos?: Array<{ mimeType: string; base64Data: string }>;
  };

  if (!item || !item.id || !Array.isArray(item.photos) || item.photos.length === 0) {
    res.status(400).json({ error: 'Please add at least one photograph before starting.' });
    return;
  }
  if (item.ownerId && item.ownerId !== uid) {
    res.status(403).json({ error: 'You can only queue your own items.' });
    return;
  }

  const job = enqueueServerItemJob(uid, {
    item: { ...item, ownerId: uid },
    autoPublish: Boolean(autoPublish),
    listingInstructions: typeof listingInstructions === 'string' ? listingInstructions : '',
    instructionVersion: typeof instructionVersion === 'number' ? instructionVersion : 1,
    sellerDefaults,
    clarifyingAnswers: typeof clarifyingAnswers === 'string' ? clarifyingAnswers : '',
    inlinePhotos: Array.isArray(inlinePhotos) ? inlinePhotos.slice(0, 6) : undefined,
  });

  res.status(202).json({ job });
});

app.get('/api/jobs', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  res.json({ jobs: listServerItemJobs(uid) });
});

app.post('/api/jobs/clear-finished', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  const removed = clearFinishedServerItemJobs(uid);
  res.json({ removed, jobs: listServerItemJobs(uid) });
});

app.post('/api/jobs/:itemId/retry', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  const itemId = String(req.params['itemId'] || '').trim();
  const job = retryServerItemJob(uid, itemId);
  if (!job) {
    res.status(404).json({ error: 'Job not found on server.' });
    return;
  }
  res.status(202).json({ job });
});

app.delete('/api/jobs/:itemId', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  const itemId = String(req.params['itemId'] || '').trim();
  dismissServerItemJob(uid, itemId);
  res.json({ ok: true });
});

// 5. Durable Idempotent Publication Route
app.post('/api/publish', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  const { item, marketplace, ebayDescriptionHtml } = req.body as {
    item?: SellerItem;
    marketplace?: MarketplaceId;
    ebayDescriptionHtml?: string;
  };

  if (!item || !item.id || !marketplace) {
    res.status(400).json({ error: 'Missing item or marketplace destination.' });
    return;
  }
  if (item.ownerId !== uid) {
    res.status(403).json({ error: 'You can only publish your own items.' });
    return;
  }
  if (item.status === 'sold') {
    res.status(409).json({ error: 'This item is already marked as sold.' });
    return;
  }
  if (!item.conditionConfirmed || item.condition === 'unset' || !item.priceConfirmed || item.priceGbp <= 0) {
    res.status(400).json({ error: 'Please confirm the item condition and asking price before posting.' });
    return;
  }

  // Assisted destinations never claim provider publication
  if (marketplace !== 'ebay' || !isEbayConfigured()) {
    res.json({
      mode: 'assisted',
      status: 'assisted_ready',
      marketplace,
      message: `Prepared for ${marketplace}. Follow the step-by-step handoff to finish posting and save your link.`,
    });
    return;
  }

  const ebayStatus = getEbayConnectionStatusForUser(uid);
  if (!ebayStatus.connected) {
    res.status(409).json({
      mode: 'direct',
      status: ebayStatus.needsReconnect ? 'needs_reconnect' : 'failed',
      error: ebayStatus.message,
    });
    return;
  }

  // Durable idempotent claim BEFORE contacting eBay
  const { operation, alreadyActiveOrDone } = claimOrGetPublicationOperation({
    uid,
    itemId: item.id,
    marketplace: 'ebay',
    accountIdentity: ebayStatus.accountIdentity,
    reviewedRevisionHash: item.reviewedHash || item.materialRevisionHash,
  });

  if (alreadyActiveOrDone) {
    res.json({
      mode: 'direct',
      deduplicated: true,
      operation,
    });
    return;
  }

  updatePublicationOperation(operation.operationId, {
    status: 'running',
    attempts: operation.attempts + 1,
  });

  // Read private user photos and upload them to eBay Picture Services (EPS)
  const photoBuffers: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
  for (let i = 0; i < (item.photos ?? []).slice(0, 12).length; i += 1) {
    const p = item.photos[i];
    if (p.id && p.id.startsWith('ph_')) {
      const found = readPrivatePhoto(uid, p.id);
      if (found) {
        photoBuffers.push({
          buffer: found.buffer,
          filename: found.record.filename || `photo-${i + 1}.jpg`,
          mimeType: found.record.mimeType || 'image/jpeg',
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
          photoBuffers.push({ buffer: buf, filename: `photo-${i + 1}.jpg`, mimeType: detected });
        }
      }
    }
  }

  if (photoBuffers.length === 0) {
    const msg =
      'Your uploaded photos could not be found on the server (the session may have restarted). Please remove and re-add your photo, then click Post again.';
    const updated = updatePublicationOperation(operation.operationId, {
      status: 'failed',
      lastError: msg,
    });
    res.status(400).json({
      mode: 'direct',
      operation: updated,
      error: msg,
    });
    return;
  }

  const uploadRes = await uploadPhotosToEbay(uid, photoBuffers);
  if (!uploadRes.success || uploadRes.urls.length === 0) {
    const msg = uploadRes.error || 'Could not upload your photos to eBay. Please try again.';
    const updated = updatePublicationOperation(operation.operationId, {
      status: 'failed',
      lastError: msg,
    });
    res.status(uploadRes.needsReconnect ? 401 : 400).json({
      mode: 'direct',
      needsReconnect: Boolean(uploadRes.needsReconnect),
      operation: updated,
      error: msg,
    });
    return;
  }

  const result = await publishFixedPriceToEbay({
    uid,
    item,
    ebayUuid: operation.ebayUuid,
    uploadedPictureUrls: uploadRes.urls,
    ebayDescriptionHtml:
      typeof ebayDescriptionHtml === 'string' && ebayDescriptionHtml.trim()
        ? ebayDescriptionHtml.trim().slice(0, 12000)
        : undefined,
  });

  if (result.success && result.externalListingId && result.listingUrl) {
    const updated = updatePublicationOperation(operation.operationId, {
      status: 'succeeded',
      externalListingId: result.externalListingId,
      listingUrl: result.listingUrl,
      lastError: '',
    });
    res.json({ mode: 'direct', operation: updated });
    return;
  }

  if (result.ambiguousTimeout) {
    const updated = updatePublicationOperation(operation.operationId, {
      status: 'reconciling_unknown',
      lastError: result.error || 'Checking whether it posted.',
    });
    res.status(202).json({ mode: 'direct', operation: updated });
    return;
  }

  const updated = updatePublicationOperation(operation.operationId, {
    status: 'failed',
    lastError: result.error || 'Posting to eBay did not succeed.',
  });
  res.status(result.needsReconnect ? 401 : 400).json({
    mode: 'direct',
    needsReconnect: Boolean(result.needsReconnect),
    operation: updated,
    error: updated?.lastError,
  });
});

app.get('/api/publish/by-item/:itemId', requireAuth, (req: AuthedRequest, res) => {
  const itemId = String(req.params['itemId'] || '').trim();
  if (!itemId) {
    res.status(400).json({ error: 'Missing itemId.' });
    return;
  }
  const op = getLatestPublicationOperationForItem(req.verifiedUser!.uid, itemId, 'ebay');
  res.json({ operation: op });
});

app.get('/api/publish/:operationId', requireAuth, (req: AuthedRequest, res) => {
  const op = getPublicationOperation(req.verifiedUser!.uid, String(req.params['operationId'] || ''));
  if (!op) {
    res.status(404).json({ error: 'Publication record not found.' });
    return;
  }
  res.json({ operation: op });
});

app.post('/api/listings/check-status', requireAuth, async (req: AuthedRequest, res) => {
  const { marketplace, externalListingId } = req.body as {
    marketplace?: MarketplaceId;
    externalListingId?: string;
  };
  if (marketplace !== 'ebay' || !externalListingId) {
    res.json({ found: false, state: 'unknown' });
    return;
  }
  const status = await checkEbayListingStatus(req.verifiedUser!.uid, externalListingId);
  res.json(status);
});

app.post('/api/listings/end', requireAuth, async (req: AuthedRequest, res) => {
  const { marketplace, externalListingId } = req.body as {
    marketplace?: MarketplaceId;
    externalListingId?: string;
  };
  if (marketplace !== 'ebay' || !externalListingId) {
    res.status(400).json({ error: 'Only connected eBay listings can be ended automatically.' });
    return;
  }
  const result = await endEbayFixedPriceListing(req.verifiedUser!.uid, externalListingId);
  if (!result.success) {
    res.status(result.needsReconnect ? 401 : 400).json(result);
    return;
  }
  res.json(result);
});

app.post('/api/items/mark-sold', requireAuth, async (req: AuthedRequest, res) => {
  const uid = req.verifiedUser!.uid;
  const { itemId, activeListings } = req.body as {
    itemId?: string;
    activeListings?: Array<{
      marketplace: MarketplaceId;
      mode: 'direct' | 'assisted';
      externalListingId?: string;
      status: string;
    }>;
  };

  if (!itemId) {
    res.status(400).json({ error: 'Item ID is required.' });
    return;
  }

  const cancelledOps = cancelQueuedOperationsForItem(uid, itemId);
  const results: Array<{
    marketplace: MarketplaceId;
    outcome: 'ended' | 'manual_removal_needed' | 'failed';
    message: string;
  }> = [];

  for (const listing of activeListings ?? []) {
    if (listing.status === 'ended' || listing.status === 'not_started') continue;
    if (listing.marketplace === 'ebay' && listing.mode === 'direct' && listing.externalListingId) {
      const endRes = await endEbayFixedPriceListing(uid, listing.externalListingId, 'NotAvailable');
      if (endRes.success) {
        results.push({
          marketplace: 'ebay',
          outcome: 'ended',
          message: 'Ended on eBay automatically.',
        });
      } else {
        results.push({
          marketplace: 'ebay',
          outcome: 'failed',
          message: endRes.error || 'Could not end on eBay automatically. Please remove it on eBay.',
        });
      }
    } else if (listing.status === 'live' || listing.status === 'assisted_ready') {
      results.push({
        marketplace: listing.marketplace,
        outcome: 'manual_removal_needed',
        message: `Please remove your listing on ${listing.marketplace} yourself, then tick it off here.`,
      });
    }
  }

  res.json({
    cancelledQueuedCount: cancelledOps.length,
    results,
  });
});

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // HMR is disabled in this environment; serve a WebSocket-free /@vite/client shim so browsers
    // never log unhandled createWebSocketModuleRunnerTransport connection errors while CSS & JS work normally.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const [pathname, search] = url.split('?');
  return pathname + '?' + queryToInject + (search ? '&' + search : '');
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Simple Seller server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
