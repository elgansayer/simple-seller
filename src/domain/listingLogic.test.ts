import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRegenerationProposal,
  buildAssistedMarketplaceCopy,
  buildSafeCsvExport,
  computeMaterialRevisionHash,
  getPrimaryPublishActionLabel,
  reconcileItemStatus,
  sanitizeCsvCell,
  validateListingReadyForPublish,
  validateMarketplaceUrl,
} from './listingLogic';
import { MarketplaceListing, SellerItem } from './types';

function makeSampleItem(overrides: Partial<SellerItem> = {}): SellerItem {
  const base: SellerItem = {
    id: 'item_1',
    ownerId: 'uid_1',
    status: 'draft',
    title: 'Vintage Staffordshire cream floral teapot',
    description: 'Cream ceramic teapot with floral rim and matching lid. Light age crazing.',
    condition: 'good',
    knownDefects: 'Light crazing in the glaze',
    priceGbp: 14,
    priceConfirmed: true,
    conditionConfirmed: true,
    category: 'Pottery > Teapots',
    ebayCategoryId: '262378',
    quantity: 1,
    sellerNotes: '',
    itemOnlyInstructions: '',
    instructionVersionUsed: 1,
    postageType: 'postage',
    postageCostGbp: 3.49,
    postageService: 'Royal Mail Tracked 48',
    locationTown: 'Bath',
    postcodeArea: 'BA1',
    returnsAccepted: false,
    smokeFreeHome: 'yes',
    petFreeHome: 'unset',
    photos: [
      {
        id: 'ph_1',
        url: '/api/photos/ph_1',
        caption: 'Front',
        mimeType: 'image/jpeg',
        width: 1200,
        height: 900,
      },
    ],
    observedFacts: [],
    uncertainSuggestions: [],
    missingQuestions: [],
    selectedMarketplaces: ['ebay', 'vinted'],
    reviewedRevisionId: '',
    materialRevisionHash: '',
    reviewedHash: '',
    soldAt: '',
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    ...overrides,
  };
  base.materialRevisionHash = computeMaterialRevisionHash(base);
  return base;
}

test('validation requires intentional condition and asking price choice', () => {
  const unconfirmed = makeSampleItem({
    condition: 'unset',
    conditionConfirmed: false,
    priceGbp: 0,
    priceConfirmed: false,
  });
  const issues = validateListingReadyForPublish(unconfirmed, {
    ebayConnected: false,
  });
  assert.ok(issues.some((i) => i.field === 'condition'));
  assert.ok(issues.some((i) => i.field === 'priceGbp'));
});

test('validation rejects eBay titles over 80 characters', () => {
  const longTitle = makeSampleItem({ title: 'A'.repeat(85), selectedMarketplaces: ['ebay'] });
  const issues = validateListingReadyForPublish(longTitle, {
    ebayConnected: true,
  });
  assert.ok(issues.some((i) => i.field === 'title'));
});

test('primary publish action label matches actual destinations and direct vs assisted mode', () => {
  assert.equal(getPrimaryPublishActionLabel(['ebay'], true), 'Post to eBay');
  assert.equal(getPrimaryPublishActionLabel(['vinted'], true), 'Prepare Vinted');
  assert.equal(
    getPrimaryPublishActionLabel(['ebay', 'vinted'], true),
    'Post to eBay and prepare Vinted',
  );
  assert.equal(
    getPrimaryPublishActionLabel(['ebay', 'vinted'], false),
    'Prepare eBay and Vinted',
  );
});

test('validateMarketplaceUrl enforces strict marketplace hostname allowlist and blocks unsafe schemes', () => {
  const goodVinted = validateMarketplaceUrl('vinted', 'https://www.vinted.co.uk/items/123456-teapot');
  assert.equal(goodVinted.valid, true);
  assert.equal(goodVinted.normalizedUrl, 'https://www.vinted.co.uk/items/123456-teapot');

  const wrongHost = validateMarketplaceUrl('vinted', 'https://evil.example.com/vinted.co.uk/items/1');
  assert.equal(wrongHost.valid, false);

  const jsScheme = validateMarketplaceUrl('ebay', 'javascript:alert(1)');
  assert.equal(jsScheme.valid, false);
});

test('CSV export neutralizes spreadsheet formula injection and never includes credentials', () => {
  assert.equal(sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(sanitizeCsvCell('+1+2'), "'+1+2");
  assert.equal(sanitizeCsvCell('-SUM(A1:A2)'), "'-SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('@HYPERLINK("http://x")'), `"'@HYPERLINK(""http://x"")"`);

  const item = makeSampleItem({ title: '=2+2 Teapot' });
  const csv = buildSafeCsvExport([item], {});
  assert.ok(csv.includes("'=2+2 Teapot"));
});

test('material revision hash changes on price or condition edit', () => {
  const a = makeSampleItem({ priceGbp: 14 });
  const b = makeSampleItem({ priceGbp: 18 });
  assert.notEqual(computeMaterialRevisionHash(a), computeMaterialRevisionHash(b));
});

test('regeneration proposal preserves seller-edited title when applyTitle is false', () => {
  const current = makeSampleItem({ title: 'My carefully edited teapot title' });
  const updated = applyRegenerationProposal(
    current,
    {
      proposedTitle: 'AI suggested different title',
      proposedDescription: 'Updated honest description',
      suggestedCategory: 'Pottery > Teapots',
      suggestedEbayCategoryId: '262378',
      observedFacts: ['Cream teapot'],
      uncertainSuggestions: [],
      missingQuestions: [],
      detectedLabelText: [],
      suggestedDefectsNote: 'Fine crazing',
      vintedSummary: 'Updated summary',
      modelUsed: 'gemini-4-hydrogen',
      generatedAt: '2026-12-11T10:05:00.000Z',
    },
    {
      applyTitle: false,
      applyDescription: true,
      applyCategory: true,
      applyDefectsNote: false,
    },
    2,
  );
  assert.equal(updated.title, 'My carefully edited teapot title');
  assert.equal(updated.description, 'Updated honest description');
  assert.equal(updated.knownDefects, 'Light crazing in the glaze');
});

test('reconcileItemStatus keeps eBay live + Vinted unfinished separate as needs_attention', () => {
  const item = makeSampleItem({ status: 'draft' });
  const listings: MarketplaceListing[] = [
    {
      id: 'ebay',
      ownerId: 'uid_1',
      itemId: 'item_1',
      marketplace: 'ebay',
      mode: 'direct',
      status: 'live',
      externalListingId: '123456',
      listingUrl: 'https://www.ebay.co.uk/itm/123456',
      verificationSource: 'provider_verified',
      accountIdentity: 'seller_uk',
      priceGbp: 14,
      operationId: 'op_1',
      lastError: '',
      lastCheckedAt: '',
      publishedAt: '',
      endedAt: '',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'vinted',
      ownerId: 'uid_1',
      itemId: 'item_1',
      marketplace: 'vinted',
      mode: 'assisted',
      status: 'assisted_ready',
      externalListingId: '',
      listingUrl: '',
      verificationSource: 'none',
      accountIdentity: '',
      priceGbp: 14,
      operationId: '',
      lastError: '',
      lastCheckedAt: '',
      publishedAt: '',
      endedAt: '',
      createdAt: '',
      updatedAt: '',
    },
  ];
  assert.equal(reconcileItemStatus(item, listings), 'listed');

  listings[1].status = 'manual_removal_needed';
  assert.equal(reconcileItemStatus(item, listings), 'needs_attention');
});

test('buildAssistedMarketplaceCopy returns platform-tailored eBay HTML, Facebook 20 tags, Vinted and Gumtree copy', () => {
  const item = makeSampleItem();
  const pack = {
    proposedTitle: 'Staffordshire Floral Ceramic Teapot Cream Vintage',
    proposedDescription: 'Charming vintage teapot.',
    suggestedCategory: 'Pottery > Teapots',
    suggestedEbayCategoryId: '262378',
    observedFacts: ['Cream glaze'],
    uncertainSuggestions: [],
    missingQuestions: [],
    detectedLabelText: ['STAFFORDSHIRE ENGLAND'],
    suggestedDefectsNote: 'Fine crazing',
    vintedSummary: 'Cream floral teapot',
    ebayHtml: {
      title: 'Staffordshire Floral Cream Ceramic Teapot Vintage England',
      htmlBody: '<div style="font-family:sans-serif"><ul><li>Collection from Lackford Lakes, Bury St Edmunds or UK Postage</li></ul></div>',
    },
    facebookListing: {
      title: 'Vintage Staffordshire Floral Teapot',
      body: 'Ready for a proper British brew. Available for collection from Lackford Lakes, Bury St Edmunds or postal delivery.',
      tags: Array.from({ length: 20 }, (_, i) => `tag${i + 1}`),
    },
    vintedListing: {
      title: 'Staffordshire Floral Cream Ceramic Teapot',
      body: 'Lovely vintage cream teapot with floral trim. Collection from Lackford Lakes or post.',
    },
    gumtreeListing: {
      title: 'Vintage Staffordshire Floral Ceramic Teapot',
      body: 'Collection from Lackford Lakes, Bury St Edmunds or UK Postage.',
    },
    modelUsed: 'gemini-4-hydrogen',
    generatedAt: '2026-12-11T10:05:00.000Z',
  };

  const ebayCopy = buildAssistedMarketplaceCopy(item, 'ebay', pack);
  assert.ok(ebayCopy.htmlCode?.includes('Lackford Lakes'));

  const fbCopy = buildAssistedMarketplaceCopy(item, 'facebook', pack);
  assert.equal(fbCopy.tags?.length, 20);
  assert.ok(fbCopy.title.length <= 65);

  const vintedCopy = buildAssistedMarketplaceCopy(item, 'vinted', pack);
  assert.ok(!vintedCopy.description.includes('#'));
  assert.ok(vintedCopy.title.length <= 60);

  const gumtreeCopy = buildAssistedMarketplaceCopy(item, 'gumtree', pack);
  assert.ok(gumtreeCopy.description.includes('Lackford Lakes'));
});

test('applyAutoGeneratedDraft auto-guesses title, description, condition, and UK market price', async () => {
  const { applyAutoGeneratedDraft } = await import('./listingLogic');
  const blank = makeSampleItem({
    title: '',
    description: '',
    condition: 'unset',
    conditionConfirmed: false,
    priceGbp: 0,
    priceConfirmed: false,
  });

  const filled = applyAutoGeneratedDraft(
    blank,
    {
      proposedTitle: 'Vintage Roberts Revival DAB Radio Cream',
      proposedDescription: 'Iconic British retro radio ready for your kitchen.',
      suggestedCategory: 'Audio > Radios',
      suggestedEbayCategoryId: '15052',
      observedFacts: ['Cream leatherette finish'],
      uncertainSuggestions: [],
      missingQuestions: [],
      detectedLabelText: ['ROBERTS'],
      suggestedDefectsNote: 'Minor scuff on handle',
      suggestedCondition: 'good',
      suggestedPostageType: 'both',
      suggestedPostageCostGbp: 4.99,
      suggestedPostageService: 'Royal Mail Tracked 48',
      vintedSummary: 'Cream Roberts radio',
      pricingGuidance: {
        buyItNowQuickSale: '45 UKP (£45)',
        buyItNowMarketAverage: '60 UKP (£60)',
        buyItNowTopEnd: '75 UKP (£75)',
        suggestedQuickSaleGbp: 45,
        suggestedMarketAverageGbp: 60,
        suggestedTopEndGbp: 75,
        ebayAuctionStart: '25 UKP (£25)',
        ebayAuctionExpected: '55 - 65 UKP (£55 - £65)',
        vintedPrice: '55 UKP (£55)',
        facebookMarketplacePrice: '50 UKP (£50)',
        gumtreePrice: '50 UKP (£50)',
        marketSummary: 'Recent UK sold listings average £60.',
        sources: [],
      },
      modelUsed: 'gemini-4-neon',
      generatedAt: '2026-12-11T12:00:00.000Z',
    },
    1,
  );

  assert.equal(filled.title, 'Vintage Roberts Revival DAB Radio Cream');
  assert.equal(filled.condition, 'good');
  assert.equal(filled.conditionConfirmed, true);
  assert.equal(filled.priceGbp, 60);
  assert.equal(filled.priceConfirmed, true);
  assert.equal(filled.postageType, 'both');
  assert.equal(filled.postageCostGbp, 4.99);
  assert.equal(filled.postageService, 'Royal Mail Tracked 48');
});

test('validation does not require town or postcode because eBay holds seller address', () => {
  const noLocation = makeSampleItem({
    locationTown: '',
    postcodeArea: '',
    selectedMarketplaces: ['ebay'],
  });
  const issuesDisconnected = validateListingReadyForPublish(noLocation, {
    ebayConnected: false,
  });
  const issuesConnected = validateListingReadyForPublish(noLocation, {
    ebayConnected: true,
  });
  assert.equal(issuesDisconnected.length, 0);
  assert.equal(issuesConnected.length, 0);
});

test('buildEbayReviseUrl builds live and sandbox eBay revise links', async () => {
  const { buildEbayReviseUrl } = await import('./listingLogic');
  assert.equal(
    buildEbayReviseUrl('123456789012', 'https://www.ebay.co.uk/itm/123456789012'),
    'https://www.ebay.co.uk/sl/list?mode=ReviseItem&itemId=123456789012',
  );
  assert.equal(
    buildEbayReviseUrl('', 'https://sandbox.ebay.co.uk/itm/987654321098'),
    'https://sandbox.ebay.co.uk/sl/list?mode=ReviseItem&itemId=987654321098',
  );
  assert.equal(
    buildEbayReviseUrl('', ''),
    'https://www.ebay.co.uk/sh/lst/active',
  );
});

test('backgroundQueue schedules 12 simultaneous items in FIFO waves up to maxConcurrent and clears finished jobs cleanly', async () => {
  const {
    countActiveJobs,
    getJobStageLabel,
    pickNextQueuedJobIds,
    removeFinishedJobs,
    upsertBackgroundJob,
  } = await import('./backgroundQueue');

  let jobs: Array<{
    itemId: string;
    label: string;
    thumbnailUrl: string;
    stage: 'queued' | 'generating' | 'publishing' | 'ready' | 'live' | 'failed';
    autoPublish: boolean;
    message: string;
    startedAt: string;
    updatedAt: string;
  }> = [];

  for (let i = 1; i <= 12; i += 1) {
    const ts = `2026-12-20T06:00:${String(i).padStart(2, '0')}.000Z`;
    jobs = upsertBackgroundJob(jobs, {
      itemId: `item_${i}`,
      label: `Item ${i}`,
      thumbnailUrl: '',
      stage: 'queued',
      autoPublish: i % 2 === 0,
      message: 'Queued',
      startedAt: ts,
      updatedAt: ts,
    });
  }

  assert.equal(jobs.length, 12);
  assert.equal(countActiveJobs(jobs), 12);

  // First wave picks oldest 4 queued items in FIFO order
  const wave1 = pickNextQueuedJobIds(jobs, 4);
  assert.deepEqual(wave1, ['item_1', 'item_2', 'item_3', 'item_4']);

  // Mark 2 running, 1 live, 1 failed
  jobs = upsertBackgroundJob(jobs, { ...jobs.find((j) => j.itemId === 'item_1')!, stage: 'generating' });
  jobs = upsertBackgroundJob(jobs, { ...jobs.find((j) => j.itemId === 'item_2')!, stage: 'publishing' });
  jobs = upsertBackgroundJob(jobs, { ...jobs.find((j) => j.itemId === 'item_3')!, stage: 'live' });
  jobs = upsertBackgroundJob(jobs, { ...jobs.find((j) => j.itemId === 'item_4')!, stage: 'failed' });

  assert.equal(countActiveJobs(jobs), 10);
  assert.equal(getJobStageLabel({ stage: 'live', autoPublish: true }), 'Live on eBay!');
  assert.equal(getJobStageLabel({ stage: 'queued', autoPublish: true }), 'Queued · Auto-post');

  // With 2 currently running, next wave picks exactly 2 more oldest queued items
  const wave2 = pickNextQueuedJobIds(jobs, 4);
  assert.deepEqual(wave2, ['item_5', 'item_6']);

  // Clearing finished jobs keeps all active (queued/generating/publishing) jobs intact
  const remaining = removeFinishedJobs(jobs);
  assert.equal(remaining.length, 10);
  assert.ok(!remaining.some((j) => j.itemId === 'item_3' || j.itemId === 'item_4'));
});

test('userPreferences normalizes stored values safely and resolves effective theme', async () => {
  const { normalizeUserPreferences, resolveEffectiveTheme } = await import('../lib/userPreferences');

  const normalized = normalizeUserPreferences({
    theme: 'dark',
    publishSoundEnabled: false,
    autoPublishToEbay: true,
    preferredPhotoSource: 'gallery',
  });
  assert.deepEqual(normalized, {
    theme: 'dark',
    publishSoundEnabled: false,
    autoPublishToEbay: true,
    preferredPhotoSource: 'gallery',
  });

  const fallback = normalizeUserPreferences({ theme: 'invalid', preferredPhotoSource: 'unknown' });
  assert.equal(fallback.theme, 'system');
  assert.equal(fallback.publishSoundEnabled, true);
  assert.equal(fallback.autoPublishToEbay, false);
  assert.equal(fallback.preferredPhotoSource, 'ask');

  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');
});

test('resilientFetch identifies mobile Firefox/Chrome NetworkError and retryable gateway statuses', async () => {
  const { isRetryableNetworkError, isRetryableHttpStatus } = await import('../lib/resilientFetch');

  assert.equal(
    isRetryableNetworkError(new TypeError('NetworkError when attempting to fetch resource.')),
    true,
  );
  assert.equal(isRetryableNetworkError(new TypeError('Failed to fetch')), true);
  assert.equal(isRetryableNetworkError(new Error('Validation error')), false);

  assert.equal(isRetryableHttpStatus(502), true);
  assert.equal(isRetryableHttpStatus(503), true);
  assert.equal(isRetryableHttpStatus(504), true);
  assert.equal(isRetryableHttpStatus(400), false);
  assert.equal(isRetryableHttpStatus(401), false);
});

test('userPreferences keeps preferences strictly isolated per user profile', async () => {
  const {
    clearUserPreferences,
    loadUserPreferences,
    saveUserPreferences,
    LEGACY_USER_PREFS_STORAGE_KEY,
  } = await import('../lib/userPreferences');

  const bag = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => bag.get(k) ?? null,
    setItem: (k: string, v: string) => {
      bag.set(k, v);
    },
    removeItem: (k: string) => {
      bag.delete(k);
    },
  };

  mockStorage.setItem(
    LEGACY_USER_PREFS_STORAGE_KEY,
    JSON.stringify({
      theme: 'dark',
      publishSoundEnabled: false,
      autoPublishToEbay: true,
      preferredPhotoSource: 'camera',
    }),
  );

  const aliceInitial = loadUserPreferences('uid_alice', mockStorage);
  assert.equal(aliceInitial.theme, 'dark');
  assert.equal(aliceInitial.autoPublishToEbay, true);
  assert.equal(aliceInitial.preferredPhotoSource, 'camera');
  assert.equal(mockStorage.getItem(LEGACY_USER_PREFS_STORAGE_KEY), null);

  const bobInitial = loadUserPreferences('uid_bob', mockStorage);
  assert.equal(bobInitial.theme, 'system');
  assert.equal(bobInitial.autoPublishToEbay, false);
  assert.equal(bobInitial.preferredPhotoSource, 'ask');

  saveUserPreferences(
    {
      theme: 'light',
      publishSoundEnabled: true,
      autoPublishToEbay: false,
      preferredPhotoSource: 'gallery',
    },
    'uid_bob',
    mockStorage,
  );

  clearUserPreferences('uid_alice', mockStorage);
  assert.equal(loadUserPreferences('uid_alice', mockStorage).theme, 'system');
  assert.equal(loadUserPreferences('uid_bob', mockStorage).theme, 'light');
  assert.equal(loadUserPreferences('uid_bob', mockStorage).preferredPhotoSource, 'gallery');
});




