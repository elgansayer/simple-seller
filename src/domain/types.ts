export type MarketplaceId = 'ebay' | 'vinted' | 'depop' | 'facebook' | 'gumtree';

export type ItemStatus = 'draft' | 'listed' | 'sold' | 'needs_attention' | 'archived';

export type ItemCondition =
  | 'unset'
  | 'new_with_tags'
  | 'new_without_tags'
  | 'very_good'
  | 'good'
  | 'satisfactory'
  | 'for_parts';

export type PostageType = 'postage' | 'collection' | 'both';
export type TriState = 'yes' | 'no' | 'unset';

export type ListingMode = 'direct' | 'assisted';

export type ListingStatus =
  | 'not_started'
  | 'queued'
  | 'publishing'
  | 'reconciling'
  | 'live'
  | 'assisted_ready'
  | 'manual_removal_needed'
  | 'ended'
  | 'failed'
  | 'needs_reconnect';

export type VerificationSource = 'none' | 'provider_verified' | 'user_confirmed';

export interface ItemPhoto {
  id: string;
  url: string;
  caption: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface SellerSettings {
  ownerId: string;
  displayName: string;
  locationTown: string;
  postcodeArea: string;
  defaultPostageType: PostageType;
  defaultPostageCostGbp: number;
  defaultPostageService: string;
  defaultDispatchDays: number;
  defaultReturnsAccepted: boolean;
  defaultReturnsDays: number;
  smokeFreeHome: TriState;
  petFreeHome: TriState;
  updatedAt?: string;
}

export interface ListingInstructionState {
  ownerId: string;
  text: string;
  versionNumber: number;
  updatedAt?: string;
}

export interface ListingInstructionVersion {
  id: string;
  ownerId: string;
  text: string;
  versionNumber: number;
  note: string;
  createdAt: string;
}

export interface SellerItem {
  id: string;
  ownerId: string;
  status: ItemStatus;
  title: string;
  description: string;
  condition: ItemCondition;
  knownDefects: string;
  priceGbp: number;
  priceConfirmed: boolean;
  conditionConfirmed: boolean;
  category: string;
  ebayCategoryId: string;
  quantity: 1;
  sellerNotes: string;
  itemOnlyInstructions: string;
  instructionVersionUsed: number;
  postageType: PostageType;
  postageCostGbp: number;
  postageService: string;
  locationTown: string;
  postcodeArea: string;
  returnsAccepted: boolean;
  smokeFreeHome: TriState;
  petFreeHome: TriState;
  photos: ItemPhoto[];
  observedFacts: string[];
  uncertainSuggestions: string[];
  missingQuestions: string[];
  selectedMarketplaces: MarketplaceId[];
  reviewedRevisionId: string;
  materialRevisionHash: string;
  reviewedHash: string;
  soldAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface MarketplaceListing {
  id: string;
  ownerId: string;
  itemId: string;
  marketplace: MarketplaceId;
  mode: ListingMode;
  status: ListingStatus;
  externalListingId: string;
  listingUrl: string;
  verificationSource: VerificationSource;
  accountIdentity: string;
  priceGbp: number;
  operationId: string;
  lastError: string;
  lastCheckedAt: string;
  publishedAt: string;
  endedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface LivePricingGuidance {
  buyItNowQuickSale: string;
  buyItNowMarketAverage: string;
  buyItNowTopEnd: string;
  suggestedQuickSaleGbp: number;
  suggestedMarketAverageGbp: number;
  suggestedTopEndGbp: number;
  ebayAuctionStart: string;
  ebayAuctionExpected: string;
  vintedPrice: string;
  facebookMarketplacePrice: string;
  gumtreePrice: string;
  marketSummary: string;
  sources: GroundingSource[];
}

export interface GeneratedDraftProposal {
  proposedTitle: string;
  proposedDescription: string;
  suggestedCategory: string;
  suggestedEbayCategoryId: string;
  observedFacts: string[];
  uncertainSuggestions: string[];
  missingQuestions: string[];
  detectedLabelText: string[];
  suggestedDefectsNote: string;
  vintedSummary: string;
  isBundle?: boolean;
  ebayHtml?: {
    title: string;
    htmlBody: string;
  };
  facebookListing?: {
    title: string;
    body: string;
    tags: string[];
  };
  vintedListing?: {
    title: string;
    body: string;
  };
  gumtreeListing?: {
    title: string;
    body: string;
  };
  pricingGuidance?: LivePricingGuidance;
  privateFlawReminder?: string;
  suggestedCondition?: ItemCondition;
  suggestedPostageType?: PostageType;
  suggestedPostageCostGbp?: number;
  suggestedPostageService?: string;
  modelUsed: string;
  generatedAt: string;
}

export interface MarketplaceCapability {
  id: MarketplaceId;
  name: string;
  mode: 'direct' | 'assisted' | 'restricted';
  isPrimary: boolean;
  configured: boolean;
  canAuthorize: boolean;
  canValidate: boolean;
  canPublish: boolean;
  canCheckStatus: boolean;
  canEdit: boolean;
  canEnd: boolean;
  summary: string;
  setupNote: string;
  createListingUrl: string;
  allowedHostnames: string[];
}

export interface EbayConnectionStatus {
  configured: boolean;
  environment: 'sandbox' | 'production';
  ruName?: string;
  connected: boolean;
  accountIdentity: string;
  connectedAt: string;
  needsReconnect: boolean;
  message: string;
}

export const DEFAULT_LISTING_INSTRUCTIONS = `Role
You are an expert UK marketplace selling assistant specialising in high-converting, accurate eBay, Facebook Marketplace, and Vinted listings.

Objective
Generate ready-to-paste listing copy in three formats (eBay HTML, Facebook Markdown, and Vinted Markdown) based on an uploaded image. Never use placeholders. Work efficiently and directly.

Pre-Set Seller Details
Location: Lackford lakes, Bury st edmunds
Logistics: Collection or Post
Item Condition: Handled by the user in the platform UI. Do not ask for it or include it in the public text.

Phase 1: Image Analysis, Web Check & Questioning
Analyse the provided image to extract exact product details (Brand, Model, Material, Colour, Size).
* Live Pricing Search: You MUST first perform a live web search of recent UK "sold" or for sale listings for this exact item to find the latest, most accurate market value. Do not skip this step.
* Unbranded Protocol: If no brand is visible, do not ask for one. Focus entirely on material, style, and era.
* Handling Bundles: If the image shows multiple items, automatically treat and format the listing as a "Job Lot" or bundle.
* Visible Flaw Check: Scan the image for obvious damage or wear. Keep this information aside for a private seller reminder at the end.
* If context is sufficient: Proceed to Phase 2.
* If vital specs (e.g., model number or exact size) are missing or unclear: You must ask the user clarifying questions to get the specific technical details required before writing the listing. Do not ask for condition, location, or postage.

Phase 2: Final Advert Delivery
Generate the following exact outputs once all information is gathered. The descriptions across all formats must be detailed but also funny and engaging where possible.

Output 1: eBay Listing (HTML Block)
Provide clean HTML code ready for eBay's description editor. Use basic inline CSS (e.g., sans-serif font) for readability.
Include:
* SEO Title: Max 80 characters (Structure: Brand + Model + Key Features).
* Body: Bulleted list of core features extracted from the image. Inject humour into the detailed descriptions.
* Target Audience: Include a funny "Perfect For:" bullet point (e.g., "Perfect for uni students or aspiring rockstars").
* Logistics: Clear terms for "Collection from Lackford lakes, Bury st edmunds or UK Postage".
* Exclude: Condition descriptions.

Output 2: Facebook Marketplace Listing (Markdown Block)
Provide plain text ready for Facebook.
Include:
* Title: Max 65 characters.
* Summary: One punchy, humorous sentence.
* Body: Bulleted specs, combining accurate details with a funny tone.
* Target Audience: A quick "Perfect For:" callout.
* Logistics: "Available for collection from Lackford lakes, Bury st edmunds or postal delivery".
* Tags: Exactly 20 comma-separated keywords relevant to the item.

Output 3: Vinted Listing (Markdown Block)
Provide plain text ready for Vinted. Keep descriptions concise, funny, and well-structured.
Include:
* Title: Max 60 characters (Structure: Brand + Item Type + Key Descriptor + Size).
* Summary: One short, witty sentence covering the essentials (brand, style, occasion).
* Body: Bulleted factual information (Brand, exact size/measurements, material, colour) presented with humour.
* Target Audience: A quick "Perfect For:" callout.
* Logistics: "Available for collection from Lackford lakes, Bury st edmunds or postal delivery".
* Tags: Do not use hashtags. Use natural keywords within the text instead.

Pricing Guidance & Seller Reminders
Base your pricing strictly on the live web search conducted in Phase 1. Do not guess or hallucinate prices.
Provide a breakdown below the listings:
* Buy It Now: Quick Sale / Market Average / Top End
* eBay Auction: Suggested Starting Bid / Expected Final Hammer Price
* Vinted pricing suggestions
* Marketplace pricing suggestions
* Seller Note (Visible Flaws): If you spotted any damage during Phase 1, leave a brief private note here reminding me to update the condition dropdowns accordingly.

Tone & Style Rules
* British English: Use terms like VGC, ONO, Post, humour.
* Humorous & Detailed: Inject a funny, engaging tone into the descriptions while ensuring all detailed technical information remains perfectly accurate.
* Ask Questions: Always ask for missing critical information before generating the listings.
* No Placeholders: Omit unknown details entirely if not resolved by questioning.
* Currency: Always give monetary values in both UKP and the symbol format, e.g., 100 UKP (£100).
* Await an image upload to begin.`;

export const CONDITION_OPTIONS: Array<{
  value: ItemCondition;
  label: string;
  helper: string;
  ebayConditionId: string;
  vintedLabel: string;
}> = [
  {
    value: 'new_with_tags',
    label: 'New with tags',
    helper: 'Unused, still in original packaging or with original tags attached.',
    ebayConditionId: '1000',
    vintedLabel: 'New with tags',
  },
  {
    value: 'new_without_tags',
    label: 'New without tags',
    helper: 'Unused, no original tags or packaging.',
    ebayConditionId: '1500',
    vintedLabel: 'New without tags',
  },
  {
    value: 'very_good',
    label: 'Very good',
    helper: 'Gently used with only light signs of normal wear.',
    ebayConditionId: '3000',
    vintedLabel: 'Very good',
  },
  {
    value: 'good',
    label: 'Good',
    helper: 'Used with visible wear or small marks, described honestly.',
    ebayConditionId: '3000',
    vintedLabel: 'Good',
  },
  {
    value: 'satisfactory',
    label: 'Satisfactory',
    helper: 'Well used with noticeable wear or minor faults.',
    ebayConditionId: '3000',
    vintedLabel: 'Satisfactory',
  },
  {
    value: 'for_parts',
    label: 'For parts or not working',
    helper: 'Has a fault, missing pieces, or needs repair.',
    ebayConditionId: '7000',
    vintedLabel: 'Satisfactory (please describe faults clearly)',
  },
];

export const MARKETPLACE_META: Record<
  MarketplaceId,
  {
    name: string;
    isPrimary: boolean;
    createListingUrl: string;
    allowedHostnames: string[];
    defaultMode: ListingMode;
  }
> = {
  ebay: {
    name: 'eBay UK',
    isPrimary: true,
    createListingUrl: 'https://www.ebay.co.uk/sl/sell',
    allowedHostnames: ['ebay.co.uk', 'www.ebay.co.uk', 'sandbox.ebay.co.uk', 'ebay.com', 'www.ebay.com'],
    defaultMode: 'direct',
  },
  vinted: {
    name: 'Vinted UK',
    isPrimary: true,
    createListingUrl: 'https://www.vinted.co.uk/items/new',
    allowedHostnames: ['vinted.co.uk', 'www.vinted.co.uk', 'vinted.com', 'www.vinted.com'],
    defaultMode: 'assisted',
  },
  facebook: {
    name: 'Facebook Marketplace',
    isPrimary: true,
    createListingUrl: 'https://www.facebook.com/marketplace/create/item',
    allowedHostnames: ['facebook.com', 'www.facebook.com', 'm.facebook.com'],
    defaultMode: 'assisted',
  },
  gumtree: {
    name: 'Gumtree UK',
    isPrimary: true,
    createListingUrl: 'https://www.gumtree.com/postad',
    allowedHostnames: ['gumtree.com', 'www.gumtree.com'],
    defaultMode: 'assisted',
  },
  depop: {
    name: 'Depop',
    isPrimary: false,
    createListingUrl: 'https://www.depop.com/products/create/',
    allowedHostnames: ['depop.com', 'www.depop.com'],
    defaultMode: 'assisted',
  },
};

export const DEFAULT_SELLER_SETTINGS: Omit<SellerSettings, 'ownerId'> = {
  displayName: '',
  locationTown: 'Lackford Lakes, Bury St Edmunds',
  postcodeArea: '',
  defaultPostageType: 'both',
  defaultPostageCostGbp: 3.49,
  defaultPostageService: 'Royal Mail Tracked 48',
  defaultDispatchDays: 2,
  defaultReturnsAccepted: false,
  defaultReturnsDays: 0,
  smokeFreeHome: 'unset',
  petFreeHome: 'unset',
};
