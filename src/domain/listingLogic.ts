import {
  CONDITION_OPTIONS,
  GeneratedDraftProposal,
  ItemCondition,
  ItemStatus,
  MARKETPLACE_META,
  MarketplaceId,
  MarketplaceListing,
  SellerItem,
} from './types';

export interface ValidationIssue {
  field: string;
  message: string;
}

/**
 * Deterministic lightweight FNV-1a 64-bit-ish hex hash for detecting material
 * listing edits after a seller review without depending on Node crypto in browser.
 */
export function computeMaterialRevisionHash(
  item: Pick<
    SellerItem,
    | 'title'
    | 'description'
    | 'condition'
    | 'knownDefects'
    | 'priceGbp'
    | 'postageType'
    | 'postageCostGbp'
    | 'postageService'
    | 'locationTown'
    | 'postcodeArea'
    | 'returnsAccepted'
    | 'selectedMarketplaces'
    | 'photos'
  >,
): string {
  const canonical = JSON.stringify({
    title: item.title.trim(),
    description: item.description.trim(),
    condition: item.condition,
    knownDefects: item.knownDefects.trim(),
    priceGbp: Number(item.priceGbp.toFixed(2)),
    postageType: item.postageType,
    postageCostGbp: Number(item.postageCostGbp.toFixed(2)),
    postageService: item.postageService.trim(),
    locationTown: item.locationTown.trim(),
    postcodeArea: item.postcodeArea.trim().toUpperCase(),
    returnsAccepted: Boolean(item.returnsAccepted),
    selectedMarketplaces: [...item.selectedMarketplaces].sort(),
    photoIds: item.photos.map((p) => p.id),
  });

  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function validateListingReadyForPublish(
  item: SellerItem,
  _options?: { ebayConnected?: boolean },
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (item.status === 'sold') {
    issues.push({
      field: 'status',
      message: 'This item is already marked as sold and cannot be posted again.',
    });
  }

  if (item.photos.length === 0) {
    issues.push({
      field: 'photos',
      message: 'Add at least one photograph of your item before continuing.',
    });
  }

  if (item.title.trim().length < 3) {
    issues.push({
      field: 'title',
      message: 'Write a clear title for your item (at least 3 characters).',
    });
  } else if (item.title.trim().length > 80 && item.selectedMarketplaces.includes('ebay')) {
    issues.push({
      field: 'title',
      message: 'eBay titles must be 80 characters or fewer. Please shorten the title.',
    });
  }

  if (item.description.trim().length < 10) {
    issues.push({
      field: 'description',
      message: 'Add a short, honest description of the item.',
    });
  }

  if (!item.conditionConfirmed || item.condition === 'unset') {
    issues.push({
      field: 'condition',
      message: 'Please choose the condition of your item yourself.',
    });
  }

  if (!item.priceConfirmed || !Number.isFinite(item.priceGbp) || item.priceGbp <= 0) {
    issues.push({
      field: 'priceGbp',
      message: 'Please enter the price you would like to ask in pounds (£).',
    });
  }

  if (item.selectedMarketplaces.length === 0) {
    issues.push({
      field: 'selectedMarketplaces',
      message: 'Choose at least one place where you want to list this item.',
    });
  }

  if (
    (item.postageType === 'postage' || item.postageType === 'both') &&
    (!Number.isFinite(item.postageCostGbp) || item.postageCostGbp < 0)
  ) {
    issues.push({
      field: 'postageCostGbp',
      message: 'Enter a valid UK postage cost (or £0 for free postage).',
    });
  }

  return issues;
}

export function buildEbayReviseUrl(externalListingId: string, listingUrl?: string): string {
  let itemId = externalListingId.trim();
  if (!itemId && listingUrl) {
    const match = /\/itm\/(\d{6,20})/i.exec(listingUrl);
    if (match) itemId = match[1];
  }
  const isSandbox = Boolean(listingUrl && /sandbox\.ebay\./i.test(listingUrl));
  const host = isSandbox ? 'https://sandbox.ebay.co.uk' : 'https://www.ebay.co.uk';
  if (!itemId || !/^\d+$/.test(itemId)) {
    return `${host}/sh/lst/active`;
  }
  return `${host}/sl/list?mode=ReviseItem&itemId=${encodeURIComponent(itemId)}`;
}

export function getPrimaryPublishActionLabel(
  selectedMarketplaces: MarketplaceId[],
  ebayDirectReady: boolean,
): string {
  if (selectedMarketplaces.length === 0) {
    return 'Choose where to list';
  }

  const directParts: string[] = [];
  const assistedParts: string[] = [];

  for (const id of selectedMarketplaces) {
    const shortName =
      id === 'ebay'
        ? 'eBay'
        : id === 'vinted'
          ? 'Vinted'
          : id === 'depop'
            ? 'Depop'
            : id === 'facebook'
              ? 'Facebook Marketplace'
              : 'Gumtree';

    if (id === 'ebay' && ebayDirectReady) {
      directParts.push(shortName);
    } else {
      assistedParts.push(shortName);
    }
  }

  const formatList = (list: string[]): string => {
    if (list.length === 1) return list[0];
    if (list.length === 2) return `${list[0]} and ${list[1]}`;
    return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
  };

  if (directParts.length > 0 && assistedParts.length > 0) {
    return `Post to ${formatList(directParts)} and prepare ${formatList(assistedParts)}`;
  }
  if (directParts.length > 0) {
    return `Post to ${formatList(directParts)}`;
  }
  return `Prepare ${formatList(assistedParts)}`;
}

export function validateMarketplaceUrl(
  marketplace: MarketplaceId,
  rawUrl: string,
): { valid: boolean; normalizedUrl: string; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', error: 'Please paste the web address of your listing.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'That does not look like a full web address. It should start with https://',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Only normal web addresses starting with https:// are accepted.',
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  const meta = MARKETPLACE_META[marketplace];
  const allowed = meta.allowedHostnames.some(
    (allowedHost) => hostname === allowedHost || hostname.endsWith(`.${allowedHost}`),
  );

  if (!allowed) {
    return {
      valid: false,
      normalizedUrl: '',
      error: `This web address does not belong to ${meta.name}. Please paste the link from your ${meta.name} listing page.`,
    };
  }

  // Upgrade http to https for safety when saving
  parsed.protocol = 'https:';
  return { valid: true, normalizedUrl: parsed.toString() };
}

export function formatConditionLabel(condition: ItemCondition): string {
  const found = CONDITION_OPTIONS.find((opt) => opt.value === condition);
  return found ? found.label : 'Not chosen yet';
}

export function formatGbp(amount: number): string {
  if (!Number.isFinite(amount)) return '£0.00';
  return `£${amount.toFixed(2)}`;
}

/**
 * Neutralizes spreadsheet formula injection (CSV injection) by prefixing cells
 * that start with =, +, -, @, tab, or carriage return with a single quote,
 * and properly escapes RFC 4180 quotes/commas/newlines.
 */
export function sanitizeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[\t\r=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildSafeCsvExport(
  items: SellerItem[],
  listingsByItem: Record<string, MarketplaceListing[]>,
): string {
  const headers = [
    'Item Title',
    'Item Status',
    'Asking Price (GBP)',
    'Condition',
    'Marketplace',
    'Marketplace Status',
    'Link Source',
    'Saved Listing URL',
    'Marketplace Reference ID',
    'Last Updated',
  ];

  const rows: string[][] = [headers];

  for (const item of items) {
    const itemListings = listingsByItem[item.id] ?? [];
    if (itemListings.length === 0) {
      rows.push([
        item.title || 'Untitled draft',
        item.status,
        item.priceConfirmed ? item.priceGbp.toFixed(2) : '',
        formatConditionLabel(item.condition),
        'None yet',
        'Draft',
        'None',
        '',
        '',
        item.updatedAt,
      ]);
    } else {
      for (const listing of itemListings) {
        const sourceLabel =
          listing.verificationSource === 'provider_verified'
            ? `Verified by ${MARKETPLACE_META[listing.marketplace].name}`
            : listing.verificationSource === 'user_confirmed'
              ? 'Confirmed by you'
              : 'Not posted yet';
        rows.push([
          item.title || 'Untitled draft',
          item.status,
          (listing.priceGbp || item.priceGbp || 0).toFixed(2),
          formatConditionLabel(item.condition),
          MARKETPLACE_META[listing.marketplace].name,
          listing.status,
          sourceLabel,
          listing.listingUrl,
          listing.externalListingId,
          listing.updatedAt || item.updatedAt,
        ]);
      }
    }
  }

  return rows.map((row) => row.map(sanitizeCsvCell).join(',')).join('\r\n');
}

export function applyRegenerationProposal(
  currentItem: SellerItem,
  proposal: GeneratedDraftProposal,
  choices: {
    applyTitle: boolean;
    applyDescription: boolean;
    applyCategory: boolean;
    applyDefectsNote: boolean;
  },
  instructionVersionUsed: number,
): SellerItem {
  const next: SellerItem = {
    ...currentItem,
    title: choices.applyTitle ? proposal.proposedTitle : currentItem.title,
    description: choices.applyDescription ? proposal.proposedDescription : currentItem.description,
    category: choices.applyCategory ? proposal.suggestedCategory : currentItem.category,
    ebayCategoryId: choices.applyCategory
      ? proposal.suggestedEbayCategoryId || currentItem.ebayCategoryId
      : currentItem.ebayCategoryId,
    knownDefects:
      choices.applyDefectsNote && proposal.suggestedDefectsNote
        ? proposal.suggestedDefectsNote
        : currentItem.knownDefects,
    observedFacts: proposal.observedFacts,
    uncertainSuggestions: proposal.uncertainSuggestions,
    missingQuestions: proposal.missingQuestions,
    instructionVersionUsed,
  };

  next.materialRevisionHash = computeMaterialRevisionHash(next);
  return next;
}

function extractFallbackPriceFromText(text?: string): number {
  if (!text) return 0;
  const match = /£\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*UKP/i.exec(text);
  const raw = match?.[1] ?? match?.[2];
  const num = raw ? Number.parseFloat(raw) : 0;
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
}

export function applyAutoGeneratedDraft(
  currentItem: SellerItem,
  proposal: GeneratedDraftProposal,
  instructionVersionUsed: number,
  clarifyingAnswers?: string,
): SellerItem {
  const guessedPrice =
    proposal.pricingGuidance?.suggestedMarketAverageGbp ||
    proposal.pricingGuidance?.suggestedQuickSaleGbp ||
    proposal.pricingGuidance?.suggestedTopEndGbp ||
    extractFallbackPriceFromText(proposal.pricingGuidance?.buyItNowMarketAverage) ||
    extractFallbackPriceFromText(proposal.pricingGuidance?.buyItNowQuickSale) ||
    15;

  const nextPriceGbp =
    currentItem.priceConfirmed && currentItem.priceGbp > 0
      ? currentItem.priceGbp
      : guessedPrice > 0
        ? Math.round(guessedPrice * 100) / 100
        : 15;

  const guessedCondition: ItemCondition =
    proposal.suggestedCondition && proposal.suggestedCondition !== 'unset'
      ? proposal.suggestedCondition
      : 'very_good';

  const nextCondition: ItemCondition =
    currentItem.conditionConfirmed && currentItem.condition !== 'unset'
      ? currentItem.condition
      : guessedCondition;

  const nextPostageType = proposal.suggestedPostageType ?? currentItem.postageType ?? 'both';
  const nextPostageCostGbp =
    nextPostageType === 'collection'
      ? 0
      : typeof proposal.suggestedPostageCostGbp === 'number' &&
          Number.isFinite(proposal.suggestedPostageCostGbp) &&
          proposal.suggestedPostageCostGbp >= 0
        ? Math.round(proposal.suggestedPostageCostGbp * 100) / 100
        : currentItem.postageCostGbp;
  const nextPostageService =
    nextPostageType === 'collection'
      ? 'Collection in person'
      : proposal.suggestedPostageService?.trim() || currentItem.postageService || 'Royal Mail Tracked 48';

  const mergedNotes = clarifyingAnswers?.trim()
    ? [currentItem.sellerNotes.trim(), `Extra details: ${clarifyingAnswers.trim()}`]
        .filter(Boolean)
        .join('\n')
    : currentItem.sellerNotes;

  const cleanTitle = (proposal.ebayHtml?.title || proposal.proposedTitle || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 80);

  const next: SellerItem = {
    ...currentItem,
    title: cleanTitle || proposal.proposedTitle.slice(0, 80),
    description: proposal.proposedDescription,
    category: proposal.suggestedCategory,
    ebayCategoryId: proposal.suggestedEbayCategoryId || currentItem.ebayCategoryId,
    condition: nextCondition,
    conditionConfirmed: true,
    priceGbp: nextPriceGbp,
    priceConfirmed: true,
    postageType: nextPostageType,
    postageCostGbp: nextPostageCostGbp,
    postageService: nextPostageService,
    sellerNotes: mergedNotes,
    knownDefects: currentItem.knownDefects || proposal.suggestedDefectsNote,
    observedFacts: proposal.observedFacts,
    uncertainSuggestions: [
      ...proposal.detectedLabelText.map((t) => `Label text seen: “${t}” — please check`),
      ...proposal.uncertainSuggestions,
    ],
    missingQuestions: proposal.missingQuestions,
    instructionVersionUsed,
    updatedAt: new Date().toISOString(),
  };

  next.materialRevisionHash = computeMaterialRevisionHash(next);
  return next;
}

export function reconcileItemStatus(
  item: Pick<SellerItem, 'status'>,
  listings: MarketplaceListing[],
): ItemStatus {
  if (item.status === 'archived') return 'archived';
  if (item.status === 'sold') {
    return 'sold';
  }
  const hasAttention = listings.some(
    (l) =>
      l.status === 'failed' ||
      l.status === 'needs_reconnect' ||
      l.status === 'manual_removal_needed' ||
      l.status === 'reconciling',
  );
  if (hasAttention) return 'needs_attention';

  const hasLive = listings.some((l) => l.status === 'live');
  if (hasLive) return 'listed';

  const hasAssistedPending = listings.some((l) => l.status === 'assisted_ready');
  if (hasAssistedPending) return 'needs_attention';

  return 'draft';
}

export function formatPostageSummary(item: Pick<SellerItem, 'postageType' | 'postageCostGbp' | 'postageService' | 'locationTown' | 'postcodeArea'>): string {
  const loc = [item.locationTown.trim(), item.postcodeArea.trim().toUpperCase()].filter(Boolean).join(', ');
  const postText =
    item.postageCostGbp === 0
      ? `Free UK postage (${item.postageService || 'Standard UK post'})`
      : `UK postage ${formatGbp(item.postageCostGbp)} (${item.postageService || 'Standard UK post'})`;

  if (item.postageType === 'collection') {
    return loc ? `Collection in person from ${loc}` : 'Collection in person';
  }
  if (item.postageType === 'both') {
    return loc ? `${postText}, or collection from ${loc}` : `${postText}, or collection in person`;
  }
  return loc ? `${postText} · Dispatched from ${loc}` : postText;
}

export function buildAssistedMarketplaceCopy(
  item: SellerItem,
  marketplace: MarketplaceId,
  generatedPack?: GeneratedDraftProposal | null,
): {
  title: string;
  description: string;
  htmlCode?: string;
  tags?: string[];
  checklist: string[];
} {
  const conditionText = formatConditionLabel(item.condition);

  const checklist: string[] = [
    `Category suggestion: ${item.category || 'Choose the closest match'}`,
    `Condition (select in ${MARKETPLACE_META[marketplace].name} dropdown): ${conditionText}`,
    `Asking price: ${item.priceGbp} UKP (${formatGbp(item.priceGbp)})`,
  ];

  if (marketplace === 'vinted') {
    checklist.push('Vinted handles parcel size and buyer postage automatically during listing.');
  } else {
    checklist.push(formatPostageSummary(item));
  }

  if (generatedPack) {
    if (marketplace === 'ebay' && generatedPack.ebayHtml) {
      return {
        title: generatedPack.ebayHtml.title || item.title.trim(),
        description: item.description.trim(),
        htmlCode: generatedPack.ebayHtml.htmlBody,
        checklist,
      };
    }
    if (marketplace === 'facebook' && generatedPack.facebookListing) {
      return {
        title: generatedPack.facebookListing.title || item.title.trim().slice(0, 65),
        description: generatedPack.facebookListing.body || item.description.trim(),
        tags: generatedPack.facebookListing.tags,
        checklist,
      };
    }
    if (marketplace === 'vinted' && generatedPack.vintedListing) {
      return {
        title: generatedPack.vintedListing.title || item.title.trim().slice(0, 60),
        description: generatedPack.vintedListing.body || item.description.trim(),
        checklist,
      };
    }
    if (marketplace === 'gumtree' && generatedPack.gumtreeListing) {
      return {
        title: generatedPack.gumtreeListing.title || item.title.trim(),
        description: generatedPack.gumtreeListing.body || item.description.trim(),
        checklist,
      };
    }
  }

  const parts: string[] = [item.description.trim()];
  const homeNotes: string[] = [];
  if (item.smokeFreeHome === 'yes') homeNotes.push('From a smoke-free home.');
  if (item.petFreeHome === 'yes') homeNotes.push('From a pet-free home.');
  if (homeNotes.length > 0) {
    parts.push(homeNotes.join(' '));
  }

  if (marketplace !== 'vinted') {
    parts.push(formatPostageSummary(item));
  }

  return {
    title: item.title.trim(),
    description: parts.filter(Boolean).join('\n\n'),
    checklist,
  };
}
