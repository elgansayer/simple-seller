import crypto from 'node:crypto';
import { sanitizeEbayHtml } from '../../src/domain/htmlSanitizer.ts';
import {
  CONDITION_OPTIONS,
  type EbayConnectionStatus,
  MARKETPLACE_META,
  type MarketplaceCapability,
  type MarketplaceId,
  type SellerItem,
} from '../../src/domain/types.ts';
import { getCallbackUrl } from '../oauthHelpers.ts';
import {
  type EbayConnectionRecord,
  decryptSecret,
  encryptSecret,
  getEbayConnection,
  saveEbayConnection,
} from '../store.ts';

export interface MarketplacePublishResult {
  success: boolean;
  ambiguousTimeout?: boolean;
  needsReconnect?: boolean;
  externalListingId?: string;
  listingUrl?: string;
  accountIdentity?: string;
  error?: string;
  feesSummary?: string;
}

export interface MarketplaceStatusCheckResult {
  found: boolean;
  state: 'active' | 'ended' | 'sold' | 'unknown';
  externalListingId?: string;
  listingUrl?: string;
  error?: string;
}

export interface MarketplaceAdapter {
  id: MarketplaceId;
  getCapability(isConnected: boolean): MarketplaceCapability;
}

export function getEbayAppId(): string {
  return (process.env['EBAY_APP_ID'] || process.env['EBAY_CLIENT_ID'] || '').trim();
}

export function getEbayCertId(): string {
  return (process.env['EBAY_CERT_ID'] || process.env['EBAY_CLIENT_SECRET'] || '').trim();
}

export function getEbayRuName(): string {
  return (process.env['EBAY_RUNAME'] || process.env['EBAY_REDIRECT_URL_NAME'] || '').trim();
}

export function getEbayEnvironment(): 'sandbox' | 'production' {
  const explicit = (process.env['EBAY_ENVIRONMENT'] || '').trim().toLowerCase();
  if (explicit === 'production') return 'production';
  if (explicit === 'sandbox') return 'sandbox';
  // Auto-detect from eBay App ID naming convention (-PRD- vs -SBX-)
  const appId = getEbayAppId().toUpperCase();
  if (appId.includes('-PRD-')) return 'production';
  if (appId.includes('-SBX-')) return 'sandbox';
  return 'sandbox';
}

export function isEbayConfigured(): boolean {
  return Boolean(getEbayAppId() && getEbayCertId() && getEbayRuName());
}

function getEbayEndpoints() {
  const env = getEbayEnvironment();
  if (env === 'production') {
    return {
      authorizeUrl: 'https://auth.ebay.com/oauth2/authorize',
      tokenUrl: 'https://api.ebay.com/identity/v1/oauth2/token',
      identityUrl: 'https://apiz.ebay.com/commerce/identity/v1/user/',
      tradingApiUrl: 'https://api.ebay.com/ws/api.dll',
      mediaApiUrl: 'https://apim.ebay.com/commerce/media/v1_beta/image/create_image_from_file',
      taxonomyApiBase: 'https://api.ebay.com/commerce/taxonomy/v1/category_tree/3',
      itemBaseUrl: 'https://www.ebay.co.uk/itm/',
    };
  }
  return {
    authorizeUrl: 'https://auth.sandbox.ebay.com/oauth2/authorize',
    tokenUrl: 'https://api.sandbox.ebay.com/identity/v1/oauth2/token',
    identityUrl: 'https://apiz.sandbox.ebay.com/commerce/identity/v1/user/',
    tradingApiUrl: 'https://api.sandbox.ebay.com/ws/api.dll',
    mediaApiUrl: 'https://apim.sandbox.ebay.com/commerce/media/v1_beta/image/create_image_from_file',
    taxonomyApiBase: 'https://api.sandbox.ebay.com/commerce/taxonomy/v1/category_tree/3',
    itemBaseUrl: 'https://sandbox.ebay.co.uk/itm/',
  };
}

// Standard selling scopes enabled on all eBay UK Production & Sandbox apps
const EBAY_SCOPES = [
  'https://api.ebay.com/oauth/api_scope',
  'https://api.ebay.com/oauth/api_scope/sell.inventory',
].join(' ');

export function getEbayRedirectParam(): string {
  return getEbayRuName() || getCallbackUrl();
}

export function buildEbayAuthorizeUrl(state: string): string {
  const clientId = getEbayAppId();
  if (!clientId || !getEbayRuName()) {
    throw new Error('EBAY_NOT_CONFIGURED');
  }
  const { authorizeUrl } = getEbayEndpoints();
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: getEbayRedirectParam(),
    scope: EBAY_SCOPES,
    state,
  });
  return `${authorizeUrl}?${params.toString()}`;
}

function getEbayBasicAuthHeader(): string {
  const id = getEbayAppId();
  const secret = getEbayCertId();
  return `Basic ${Buffer.from(`${id}:${secret}`, 'utf8').toString('base64')}`;
}

export async function exchangeEbayCodeForTokens(
  uid: string,
  code: string,
): Promise<EbayConnectionRecord> {
  const { tokenUrl, identityUrl } = getEbayEndpoints();
  const tokenResp = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: getEbayBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: getEbayRedirectParam(),
    }),
  });

  const tokenData = (await tokenResp.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    refresh_token_expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!tokenResp.ok || !tokenData.access_token) {
    const detail = [tokenData.error, tokenData.error_description].filter(Boolean).join(': ');
    throw new Error(
      detail
        ? `eBay rejected the sign-in (${tokenResp.status}): ${detail}`
        : `eBay did not complete sign-in (HTTP ${tokenResp.status}). Check that EBAY_APP_ID, EBAY_CERT_ID, and EBAY_RUNAME all belong to the same Production app.`,
    );
  }

  // Look up eBay username (Trading API GetUser first, then Identity API, with graceful fallback)
  let accountIdentity = '';
  try {
    const userCheck = await callEbayTradingXml('GetUser', tokenData.access_token, '');
    const userIdMatch = /<UserID>([^<]+)<\/UserID>/i.exec(userCheck.rawXml);
    accountIdentity = userIdMatch ? userIdMatch[1].trim() : '';
  } catch {
    // Fallback below
  }

  if (!accountIdentity) {
    try {
      const idResp = await fetch(identityUrl, {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/json',
        },
      });
      if (idResp.ok) {
        const idJson = (await idResp.json()) as { username?: string; userId?: string };
        accountIdentity = idJson.username || idJson.userId || '';
      }
    } catch {
      // Optional identity endpoint may not be granted
    }
  }

  if (!accountIdentity) {
    accountIdentity = 'eBay UK Seller';
  }

  const now = Date.now();
  const record: EbayConnectionRecord = {
    uid,
    environment: getEbayEnvironment(),
    accountIdentity,
    connectedAt: new Date(now).toISOString(),
    accessTokenExpiresAt: now + (tokenData.expires_in ?? 7200) * 1000,
    refreshTokenExpiresAt: now + (tokenData.refresh_token_expires_in ?? 47304000) * 1000,
    needsReconnect: false,
    accessTokenEnc: encryptSecret(tokenData.access_token),
    refreshTokenEnc: encryptSecret(tokenData.refresh_token || ''),
  };

  saveEbayConnection(record);
  return record;
}

async function getValidEbayAccessToken(uid: string): Promise<{
  token: string;
  record: EbayConnectionRecord;
}> {
  const record = getEbayConnection(uid);
  if (!record) {
    throw new Error('EBAY_NOT_CONNECTED');
  }
  if (record.needsReconnect) {
    throw new Error('EBAY_NEEDS_RECONNECT');
  }

  if (Date.now() < record.accessTokenExpiresAt - 60_000) {
    return { token: decryptSecret(record.accessTokenEnc), record };
  }

  const refreshToken = decryptSecret(record.refreshTokenEnc);
  if (!refreshToken || Date.now() >= record.refreshTokenExpiresAt - 60_000) {
    record.needsReconnect = true;
    saveEbayConnection(record);
    throw new Error('EBAY_NEEDS_RECONNECT');
  }

  const { tokenUrl } = getEbayEndpoints();
  const resp = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: getEbayBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: EBAY_SCOPES,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!resp.ok || !data.access_token) {
    record.needsReconnect = true;
    saveEbayConnection(record);
    throw new Error('EBAY_NEEDS_RECONNECT');
  }

  record.accessTokenEnc = encryptSecret(data.access_token);
  record.accessTokenExpiresAt = Date.now() + (data.expires_in ?? 7200) * 1000;
  saveEbayConnection(record);
  return { token: data.access_token, record };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractXmlTag(xml: string, tag: string): string {
  const regex = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = regex.exec(xml);
  return match ? match[1].trim() : '';
}

async function callEbayTradingXml(
  callName: string,
  oauthToken: string,
  innerXml: string,
): Promise<{ ack: string; rawXml: string; errorMessage: string; errorCode: string }> {
  const { tradingApiUrl } = getEbayEndpoints();
  const body = `<?xml version="1.0" encoding="utf-8"?>
<${callName}Request xmlns="urn:ebay:apis:eBLBaseComponents">
  <ErrorLanguage>en_GB</ErrorLanguage>
  <WarningLevel>High</WarningLevel>
  ${innerXml}
</${callName}Request>`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const resp = await fetch(tradingApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        'X-EBAY-API-SITEID': '3', // eBay UK
        'X-EBAY-API-COMPATIBILITY-LEVEL': '1355',
        'X-EBAY-API-CALL-NAME': callName,
        'X-EBAY-API-IAF-TOKEN': oauthToken,
      },
      body,
      signal: controller.signal,
    });
    const rawXml = await resp.text();
    const ack = extractXmlTag(rawXml, 'Ack');
    const errorMessage =
      extractXmlTag(rawXml, 'LongMessage') || extractXmlTag(rawXml, 'ShortMessage');
    const errorCode = extractXmlTag(rawXml, 'ErrorCode');
    return { ack, rawXml, errorMessage, errorCode };
  } finally {
    clearTimeout(timeout);
  }
}

export function buildUploadSiteHostedPicturesMultipart(
  buffer: Buffer,
  filename: string,
  mimeType = 'image/jpeg',
): { boundary: string; body: Buffer } {
  // Alphanumeric boundary (no leading hyphens) for strict compatibility with eBay's EPS parser
  const boundary = `MIME_boundary_${crypto.randomBytes(12).toString('hex')}`;
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'photo.jpg';
  const safePictureName = safeFilename.replace(/\.[^.]+$/, '').slice(0, 40) || 'ItemPhoto';
  const safeMime =
    mimeType === 'image/png' || mimeType === 'image/gif' ? mimeType : 'image/jpeg';

  const xmlPayload = `<?xml version="1.0" encoding="utf-8"?>
<UploadSiteHostedPicturesRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <ErrorLanguage>en_GB</ErrorLanguage>
  <WarningLevel>High</WarningLevel>
  <PictureName>${escapeXml(safePictureName)}</PictureName>
  <PictureSet>Supersize</PictureSet>
</UploadSiteHostedPicturesRequest>`;

  const part1 = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="XML Payload"\r\n` +
      `Content-Type: text/xml;charset=utf-8\r\n\r\n` +
      `${xmlPayload}\r\n`,
    'utf8',
  );
  const part2Header = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="image"; filename="${safeFilename}"\r\n` +
      `Content-Type: ${safeMime}\r\n` +
      `Content-Transfer-Encoding: binary\r\n\r\n`,
    'utf8',
  );
  const closing = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');

  return {
    boundary,
    body: Buffer.concat([part1, part2Header, buffer, closing]),
  };
}

async function uploadPhotoViaEbayMediaApi(
  token: string,
  buffer: Buffer,
  filename: string,
  mimeType: string,
): Promise<{ url?: string; error?: string }> {
  const { mediaApiUrl } = getEbayEndpoints();
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'photo.jpg';
  const safeMime =
    mimeType === 'image/png' || mimeType === 'image/webp' ? mimeType : 'image/jpeg';

  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(buffer)], { type: safeMime }), safeFilename);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const resp = await fetch(mediaApiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      body: form,
      signal: controller.signal,
    });

    const text = await resp.text();
    let parsed: { imageUrl?: string; errors?: Array<{ message?: string; longMessage?: string }> } =
      {};
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      // Non-JSON body
    }

    if (resp.ok && parsed.imageUrl) {
      return { url: parsed.imageUrl };
    }

    const location = resp.headers.get('location');
    if (resp.ok && location && /^https:\/\/apim(?:\.sandbox)?\.ebay\.com\//i.test(location)) {
      const getResp = await fetch(location, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (getResp.ok) {
        const getData = (await getResp.json().catch(() => ({}))) as { imageUrl?: string };
        if (getData.imageUrl) return { url: getData.imageUrl };
      }
    }

    const errDetail =
      parsed.errors?.[0]?.longMessage ||
      parsed.errors?.[0]?.message ||
      text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    return { error: `Media API HTTP ${resp.status}${errDetail ? `: ${errDetail}` : ''}` };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Media API upload failed',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function uploadPhotosToEbay(
  uid: string,
  photos: Array<{ buffer: Buffer; filename: string; mimeType?: string }>,
): Promise<{
  success: boolean;
  urls: string[];
  needsReconnect?: boolean;
  error?: string;
}> {
  if (!isEbayConfigured()) {
    return {
      success: false,
      urls: [],
      error: 'eBay connection has not been configured by the app owner yet.',
    };
  }
  if (photos.length === 0) {
    return {
      success: false,
      urls: [],
      error: 'Please add at least one photograph before posting to eBay.',
    };
  }

  let token: string;
  let record: EbayConnectionRecord;
  try {
    const auth = await getValidEbayAccessToken(uid);
    token = auth.token;
    record = auth.record;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    return {
      success: false,
      urls: [],
      needsReconnect: msg === 'EBAY_NEEDS_RECONNECT',
      error:
        msg === 'EBAY_NEEDS_RECONNECT'
          ? 'Your eBay connection has expired. Please reconnect eBay in Settings.'
          : 'Please connect your eBay account in Settings first.',
    };
  }

  const { tradingApiUrl } = getEbayEndpoints();
  const uploadedUrls: string[] = [];

  for (let i = 0; i < photos.slice(0, 12).length; i += 1) {
    const photo = photos[i];
    const filename = photo.filename || `photo-${i + 1}.jpg`;
    const mimeType = photo.mimeType || 'image/jpeg';

    // 1. Try eBay Media API first (native REST multipart with OAuth Bearer token)
    const mediaRes = await uploadPhotoViaEbayMediaApi(token, photo.buffer, filename, mimeType);
    if (mediaRes.url) {
      uploadedUrls.push(mediaRes.url);
      continue;
    }

    // 2. Fall back to eBay Trading API UploadSiteHostedPictures (EPS)
    const { boundary, body } = buildUploadSiteHostedPicturesMultipart(
      photo.buffer,
      filename,
      mimeType,
    );

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const resp = await fetch(tradingApiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'X-EBAY-API-SITEID': '3',
          'X-EBAY-API-COMPATIBILITY-LEVEL': '1355',
          'X-EBAY-API-CALL-NAME': 'UploadSiteHostedPictures',
          'X-EBAY-API-IAF-TOKEN': token,
        },
        body: new Uint8Array(body),
        signal: controller.signal,
      });
      const rawXml = await resp.text();
      const ack = extractXmlTag(rawXml, 'Ack');
      const fullUrl = extractXmlTag(rawXml, 'FullURL');
      const errorCode = extractXmlTag(rawXml, 'ErrorCode');
      const errorMessage =
        extractXmlTag(rawXml, 'LongMessage') || extractXmlTag(rawXml, 'ShortMessage');

      if (errorCode === '931' || errorCode === '932') {
        record.needsReconnect = true;
        saveEbayConnection(record);
        return {
          success: false,
          urls: uploadedUrls,
          needsReconnect: true,
          error: 'Your eBay authorisation needs to be renewed. Please reconnect eBay in Settings.',
        };
      }

      if ((ack === 'Success' || ack === 'Warning') && fullUrl) {
        uploadedUrls.push(fullUrl);
      } else {
        const rawSnippet = rawXml
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 180);
        const epsDetail =
          errorMessage || `EPS HTTP ${resp.status}${rawSnippet ? `: ${rawSnippet}` : ''}`;
        console.error(`eBay photo ${i + 1} upload failed:`, {
          mediaError: mediaRes.error,
          epsError: epsDetail,
        });
        return {
          success: false,
          urls: uploadedUrls,
          error: `eBay could not accept photo ${i + 1} (${epsDetail}).`,
        };
      }
    } catch (err) {
      return {
        success: false,
        urls: uploadedUrls,
        error:
          err instanceof Error && err.name === 'AbortError'
            ? `Uploading photo ${i + 1} to eBay timed out. Please try again.`
            : `Could not upload photo ${i + 1} to eBay right now (${mediaRes.error || 'network error'}).`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  return { success: true, urls: uploadedUrls };
}

export interface EbayTaxonomyAspect {
  localizedAspectName: string;
  aspectConstraint?: {
    aspectRequired?: boolean;
    aspectMode?: 'FREE_TEXT' | 'SELECTION_ONLY' | string;
  };
  aspectValues?: Array<{ localizedValue: string }>;
}

export function pickRequiredItemSpecifics(
  aspects: EbayTaxonomyAspect[],
  item: Pick<SellerItem, 'title' | 'description' | 'category'>,
): Array<{ name: string; value: string }> {
  const haystack = `${item.title} ${item.description} ${item.category}`.toLowerCase();
  const chosen: Array<{ name: string; value: string }> = [];

  for (const aspect of aspects) {
    if (!aspect.aspectConstraint?.aspectRequired) continue;
    const name = aspect.localizedAspectName?.trim();
    if (!name) continue;

    const allowedValues = (aspect.aspectValues ?? [])
      .map((v) => v.localizedValue?.trim())
      .filter((v): v is string => Boolean(v));

    // 1. Try matching one of eBay's known values against the item's title/description
    let matchedValue = '';
    const sortedByLength = [...allowedValues].sort((a, b) => b.length - a.length);
    for (const candidate of sortedByLength) {
      if (candidate.length < 2) continue;
      const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
      if (regex.test(haystack)) {
        matchedValue = candidate;
        break;
      }
    }

    // 2. Smart defaults when no exact value matched
    if (!matchedValue) {
      const lowerName = name.toLowerCase();
      if (lowerName === 'brand') {
        matchedValue =
          allowedValues.find((v) => /^unbranded$/i.test(v)) || 'Unbranded';
      } else if (aspect.aspectConstraint?.aspectMode === 'SELECTION_ONLY' && allowedValues.length > 0) {
        matchedValue =
          allowedValues.find((v) => /^(other|unbranded|not specified|does not apply|multicoloured|standard)$/i.test(v)) ||
          allowedValues[0];
      } else if (lowerName.includes('type') || lowerName.includes('style') || lowerName.includes('model')) {
        const fallbackFromCat = item.category.split('>').pop()?.trim();
        matchedValue = (fallbackFromCat || item.title.split(/\s+/).slice(0, 3).join(' ') || 'Standard').slice(0, 65);
      } else if (lowerName.includes('mpn') || lowerName.includes('ean') || lowerName.includes('isbn')) {
        matchedValue = 'Does Not Apply';
      } else {
        matchedValue = allowedValues[0] || 'Does Not Apply';
      }
    }

    if (matchedValue) {
      chosen.push({ name, value: matchedValue.slice(0, 65) });
    }
  }

  return chosen;
}

async function resolveEbayUkLeafCategoryId(
  token: string,
  item: Pick<SellerItem, 'title' | 'category' | 'ebayCategoryId'>,
): Promise<string> {
  const { taxonomyApiBase } = getEbayEndpoints();
  const leafSegment = item.category.split('>').pop()?.trim() || '';
  const queries = Array.from(
    new Set(
      [
        item.title.trim(),
        leafSegment,
        item.category.replace(/>/g, ' ').trim(),
        'household item',
      ].filter(Boolean),
    ),
  );

  for (const q of queries) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const url = `${taxonomyApiBase}/get_category_suggestions?q=${encodeURIComponent(q.slice(0, 100))}`;
      const resp = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-EBAY-C-MARKETPLACE-ID': 'EBAY_GB',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as {
          categorySuggestions?: Array<{ category?: { categoryId?: string } }>;
        };
        const suggestedId = data.categorySuggestions?.[0]?.category?.categoryId?.trim();
        if (suggestedId && /^\d+$/.test(suggestedId)) {
          return suggestedId;
        }
      }
    } catch {
      // Try next fallback
    } finally {
      clearTimeout(timeout);
    }
  }

  // Fallback to Trading API GetSuggestedCategories
  if (queries[0]) {
    try {
      const suggested = await callEbayTradingXml(
        'GetSuggestedCategories',
        token,
        `<Query>${escapeXml(queries[0].slice(0, 100))}</Query>`,
      );
      const idMatch = /<CategoryID>(\d+)<\/CategoryID>/i.exec(suggested.rawXml);
      if (idMatch?.[1]) {
        return idMatch[1];
      }
    } catch {
      // Fallback below
    }
  }

  return item.ebayCategoryId && /^\d+$/.test(item.ebayCategoryId) ? item.ebayCategoryId : '11700';
}

async function fetchRequiredItemSpecificsXml(
  token: string,
  categoryId: string,
  item: Pick<SellerItem, 'title' | 'description' | 'category'>,
): Promise<string> {
  const { taxonomyApiBase } = getEbayEndpoints();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const url = `${taxonomyApiBase}/get_item_aspects_for_category?category_id=${encodeURIComponent(categoryId)}`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-EBAY-C-MARKETPLACE-ID': 'EBAY_GB',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) return '';
    const data = (await resp.json().catch(() => ({}))) as { aspects?: EbayTaxonomyAspect[] };
    const requiredPairs = pickRequiredItemSpecifics(data.aspects ?? [], item);
    if (requiredPairs.length === 0) return '';
    return `<ItemSpecifics>${requiredPairs
      .map(
        (pair) =>
          `<NameValueList><Name>${escapeXml(pair.name)}</Name><Value>${escapeXml(pair.value)}</Value></NameValueList>`,
      )
      .join('')}</ItemSpecifics>`;
  } catch {
    return '';
  } finally {
    clearTimeout(timeout);
  }
}

const FULL_UK_POSTCODE_RE = /^([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})$/i;

export function isFullUkPostcode(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  return FULL_UK_POSTCODE_RE.test(raw.trim());
}

export function normalizeUkPostcode(raw: string): string {
  const m = FULL_UK_POSTCODE_RE.exec(raw.trim());
  if (!m) return '';
  return `${m[1].toUpperCase()} ${m[2].toUpperCase()}`;
}

export function extractEbayUserAddress(rawXml: string): {
  postalCode: string;
  cityName: string;
} {
  if (!rawXml || typeof rawXml !== 'string') {
    return { postalCode: '', cityName: '' };
  }

  const addressBlocks = [
    /<RegistrationAddress>([\s\S]*?)<\/RegistrationAddress>/i.exec(rawXml)?.[1],
    /<ShippingAddress>([\s\S]*?)<\/ShippingAddress>/i.exec(rawXml)?.[1],
    /<SellerPaymentAddress>([\s\S]*?)<\/SellerPaymentAddress>/i.exec(rawXml)?.[1],
    rawXml,
  ].filter((block): block is string => Boolean(block));

  let foundPostalCode = '';
  let foundCityName = '';

  for (const block of addressBlocks) {
    if (!foundPostalCode) {
      const pcMatches = block.matchAll(/<PostalCode>([^<]+)<\/PostalCode>/gi);
      for (const m of pcMatches) {
        const candidate = decodeXmlEntities(m[1]).trim();
        if (isFullUkPostcode(candidate)) {
          foundPostalCode = normalizeUkPostcode(candidate);
          break;
        }
      }
    }
    if (!foundCityName) {
      const cityMatch = /<CityName>([^<]+)<\/CityName>/i.exec(block);
      if (cityMatch?.[1]) {
        foundCityName = decodeXmlEntities(cityMatch[1]).trim();
      }
    }
    if (foundPostalCode && foundCityName) break;
  }

  return { postalCode: foundPostalCode, cityName: foundCityName };
}

async function resolveEbaySellerLocation(
  token: string,
  item: Pick<SellerItem, 'locationTown' | 'postcodeArea'>,
): Promise<{ postalCode: string; location: string }> {
  const itemTown = item.locationTown.trim();
  if (isFullUkPostcode(item.postcodeArea)) {
    return {
      postalCode: normalizeUkPostcode(item.postcodeArea),
      location: itemTown || 'United Kingdom',
    };
  }

  // Pull the seller's registered UK postcode & town automatically from their connected eBay account
  try {
    const userResp = await callEbayTradingXml(
      'GetUser',
      token,
      '<DetailLevel>ReturnAll</DetailLevel>',
    );
    const addr = extractEbayUserAddress(userResp.rawXml);
    if (addr.postalCode || addr.cityName) {
      return {
        postalCode: addr.postalCode,
        location: itemTown || addr.cityName || 'United Kingdom',
      };
    }
  } catch {
    // Fall through cleanly without sending an invalid partial postcode
  }

  return {
    postalCode: '',
    location: itemTown || 'United Kingdom',
  };
}

export interface EbayCategoryConditionOption {
  id: string;
  displayName: string;
}

export function parseEbayCategoryConditions(rawXml: string): {
  conditionEnabled: 'Required' | 'Enabled' | 'Disabled' | 'Unknown';
  conditions: EbayCategoryConditionOption[];
} {
  if (!rawXml || typeof rawXml !== 'string') {
    return { conditionEnabled: 'Unknown', conditions: [] };
  }

  // Prefer category-level <Category> block if present; fall back to SiteDefaults
  const categoryBlock = /<Category>([\s\S]*?)<\/Category>/i.exec(rawXml)?.[1] ?? '';
  const searchBlocks = [categoryBlock, rawXml].filter(Boolean);

  let conditionEnabled: 'Required' | 'Enabled' | 'Disabled' | 'Unknown' = 'Unknown';
  for (const block of searchBlocks) {
    const m = /<ConditionEnabled>(Required|Enabled|Disabled)<\/ConditionEnabled>/i.exec(block);
    if (m?.[1]) {
      const normalized = m[1].toLowerCase();
      conditionEnabled =
        normalized === 'required'
          ? 'Required'
          : normalized === 'disabled'
            ? 'Disabled'
            : 'Enabled';
      break;
    }
  }

  const conditions: EbayCategoryConditionOption[] = [];
  const seen = new Set<string>();
  for (const block of searchBlocks) {
    const matches = block.matchAll(
      /<Condition>\s*<ID>(\d+)<\/ID>\s*<DisplayName>([^<]*)<\/DisplayName>\s*<\/Condition>/gi,
    );
    for (const m of matches) {
      const id = m[1].trim();
      if (!seen.has(id)) {
        seen.add(id);
        conditions.push({ id, displayName: decodeXmlEntities(m[2]).trim() });
      }
    }
    if (conditions.length > 0) break;
  }

  return { conditionEnabled, conditions };
}

const CONDITION_ID_PREFERENCES: Record<string, string[]> = {
  new_with_tags: ['1000', '1500', '1750', '2750', '3000'],
  new_without_tags: ['1750', '1500', '2750', '1000', '3000', '4000'],
  very_good: ['4000', '2750', '3000', '5000', '2500', '6000'],
  good: ['5000', '3000', '4000', '6000', '2750'],
  satisfactory: ['6000', '3000', '5000', '4000', '7000'],
  for_parts: ['7000', '6000', '3000', '5000'],
  unset: ['3000', '4000', '5000', '6000', '1000'],
};

export function chooseEbayConditionIdForCategory(
  itemCondition: string,
  parsed: {
    conditionEnabled: 'Required' | 'Enabled' | 'Disabled' | 'Unknown';
    conditions: EbayCategoryConditionOption[];
  },
  fallbackConditionId: string,
): string | null {
  if (parsed.conditionEnabled === 'Disabled') {
    return null;
  }

  const allowedIds = new Set(parsed.conditions.map((c) => c.id));
  if (allowedIds.size === 0) {
    return fallbackConditionId;
  }

  const prefs = CONDITION_ID_PREFERENCES[itemCondition] ?? CONDITION_ID_PREFERENCES['unset'];
  for (const candidate of prefs) {
    if (allowedIds.has(candidate)) {
      return candidate;
    }
  }

  // Fallback by DisplayName keyword if category uses specialist condition IDs (e.g. Graded/Collectable)
  const usedByName = parsed.conditions.find((c) =>
    /very good|good|used|pre-owned|acceptable|like new/i.test(c.displayName),
  );
  if (usedByName) return usedByName.id;

  return parsed.conditions[0]?.id ?? fallbackConditionId;
}

async function resolveEbayConditionForCategory(
  token: string,
  categoryId: string,
  itemCondition: string,
  fallbackConditionId: string,
): Promise<{ conditionId: string | null; allowedIds: string[] }> {
  try {
    const resp = await callEbayTradingXml(
      'GetCategoryFeatures',
      token,
      `<CategoryID>${escapeXml(categoryId)}</CategoryID>
       <DetailLevel>ReturnAll</DetailLevel>
       <ViewAllNodes>true</ViewAllNodes>
       <FeatureID>ConditionEnabled</FeatureID>
       <FeatureID>ConditionValues</FeatureID>`,
    );
    const parsed = parseEbayCategoryConditions(resp.rawXml);
    const chosen = chooseEbayConditionIdForCategory(itemCondition, parsed, fallbackConditionId);
    return {
      conditionId: chosen,
      allowedIds: parsed.conditions.map((c) => c.id),
    };
  } catch {
    return { conditionId: fallbackConditionId, allowedIds: [] };
  }
}

export async function publishFixedPriceToEbay(params: {
  uid: string;
  item: SellerItem;
  ebayUuid: string;
  uploadedPictureUrls: string[];
  ebayDescriptionHtml?: string;
}): Promise<MarketplacePublishResult> {
  if (!isEbayConfigured()) {
    return {
      success: false,
      error: 'eBay connection has not been configured by the app owner yet.',
    };
  }

  let token: string;
  let record: EbayConnectionRecord;
  try {
    const auth = await getValidEbayAccessToken(params.uid);
    token = auth.token;
    record = auth.record;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    return {
      success: false,
      needsReconnect: msg === 'EBAY_NEEDS_RECONNECT',
      error:
        msg === 'EBAY_NEEDS_RECONNECT'
          ? 'Your eBay connection has expired. Please reconnect eBay in Settings.'
          : 'Please connect your eBay account in Settings first.',
    };
  }

  const conditionMeta =
    CONDITION_OPTIONS.find((c) => c.value === params.item.condition) ?? CONDITION_OPTIONS[2];

  // Always resolve a real eBay UK leaf category ID, seller UK postcode, required Item Specifics, and exact category ConditionID
  const [resolvedCategoryId, resolvedLocation] = await Promise.all([
    resolveEbayUkLeafCategoryId(token, params.item),
    resolveEbaySellerLocation(token, params.item),
  ]);
  const [itemSpecificsXml, resolvedCondition] = await Promise.all([
    fetchRequiredItemSpecificsXml(token, resolvedCategoryId, params.item),
    resolveEbayConditionForCategory(
      token,
      resolvedCategoryId,
      params.item.condition,
      conditionMeta.ebayConditionId,
    ),
  ]);

  const sanitizedRichHtml = params.ebayDescriptionHtml
    ? sanitizeEbayHtml(params.ebayDescriptionHtml)
    : '';
  const fullDescription = sanitizedRichHtml || params.item.description.trim();

  const pictureXml =
    params.uploadedPictureUrls.length > 0
      ? `<PictureDetails>${params.uploadedPictureUrls
          .map((u) => `<PictureURL>${escapeXml(u)}</PictureURL>`)
          .join('')}</PictureDetails>`
      : '';

  const shippingXml =
    params.item.postageType === 'collection'
      ? `<ShippingDetails>
           <ShippingType>Flat</ShippingType>
           <ShippingServiceOptions>
             <ShippingServicePriority>1</ShippingServicePriority>
             <ShippingService>UK_CollectInPerson</ShippingService>
             <ShippingServiceCost currencyID="GBP">0.00</ShippingServiceCost>
           </ShippingServiceOptions>
         </ShippingDetails>`
      : `<ShippingDetails>
           <ShippingType>Flat</ShippingType>
           <ShippingServiceOptions>
             <ShippingServicePriority>1</ShippingServicePriority>
             <ShippingService>UK_RoyalMailSecondClassStandard</ShippingService>
             <ShippingServiceCost currencyID="GBP">${params.item.postageCostGbp.toFixed(2)}</ShippingServiceCost>
           </ShippingServiceOptions>
           ${
             params.item.postageType === 'both'
               ? `<ShippingServiceOptions>
                    <ShippingServicePriority>2</ShippingServicePriority>
                    <ShippingService>UK_CollectInPerson</ShippingService>
                    <ShippingServiceCost currencyID="GBP">0.00</ShippingServiceCost>
                  </ShippingServiceOptions>`
               : ''
           }
         </ShippingDetails>`;

  const returnXml = params.item.returnsAccepted
    ? `<ReturnPolicy><ReturnsAcceptedOption>ReturnsAccepted</ReturnsAcceptedOption><ReturnsWithinOption>Days_14</ReturnsWithinOption><ShippingCostPaidByOption>Buyer</ShippingCostPaidByOption></ReturnPolicy>`
    : `<ReturnPolicy><ReturnsAcceptedOption>ReturnsNotAccepted</ReturnsAcceptedOption></ReturnPolicy>`;

  const buildItemXml = (conditionId: string | null) => `<Item>
    <UUID>${escapeXml(params.ebayUuid)}</UUID>
    <Title>${escapeXml(params.item.title.trim().slice(0, 80))}</Title>
    <Description>${escapeXml(fullDescription)}</Description>
    <PrimaryCategory><CategoryID>${escapeXml(resolvedCategoryId)}</CategoryID></PrimaryCategory>
    <StartPrice currencyID="GBP">${params.item.priceGbp.toFixed(2)}</StartPrice>
    ${conditionId ? `<ConditionID>${escapeXml(conditionId)}</ConditionID>` : ''}
    <Country>GB</Country>
    <Currency>GBP</Currency>
    <DispatchTimeMax>3</DispatchTimeMax>
    <ListingDuration>GTC</ListingDuration>
    <ListingType>FixedPriceItem</ListingType>
    <Location>${escapeXml(resolvedLocation.location)}</Location>
    ${resolvedLocation.postalCode ? `<PostalCode>${escapeXml(resolvedLocation.postalCode)}</PostalCode>` : ''}
    <Quantity>1</Quantity>
    ${itemSpecificsXml}
    ${pictureXml}
    ${returnXml}
    ${shippingXml}
  </Item>`;

  try {
    let result = await callEbayTradingXml(
      'AddFixedPriceItem',
      token,
      buildItemXml(resolvedCondition.conditionId),
    );

    // Safety fallback if eBay still rejects the condition ID (e.g., GetCategoryFeatures timed out)
    if (
      result.ack !== 'Success' &&
      result.ack !== 'Warning' &&
      /condition/i.test(result.errorMessage)
    ) {
      const tried = new Set<string | null>([resolvedCondition.conditionId]);
      const fallbackCandidates: Array<string | null> = [
        ...resolvedCondition.allowedIds,
        ...(CONDITION_ID_PREFERENCES[params.item.condition] ?? ['3000', '4000', '5000']),
        null,
      ];
      for (const candidate of fallbackCandidates) {
        if (tried.has(candidate)) continue;
        tried.add(candidate);
        result = await callEbayTradingXml('AddFixedPriceItem', token, buildItemXml(candidate));
        if (result.ack === 'Success' || result.ack === 'Warning' || !/condition/i.test(result.errorMessage)) {
          break;
        }
      }
    }

    const itemId = extractXmlTag(result.rawXml, 'ItemID');

    if ((result.ack === 'Success' || result.ack === 'Warning') && itemId) {
      const { itemBaseUrl } = getEbayEndpoints();
      return {
        success: true,
        externalListingId: itemId,
        listingUrl: `${itemBaseUrl}${encodeURIComponent(itemId)}`,
        accountIdentity: record.accountIdentity,
      };
    }

    if (result.errorCode === '931' || result.errorCode === '932') {
      record.needsReconnect = true;
      saveEbayConnection(record);
      return {
        success: false,
        needsReconnect: true,
        error: 'Your eBay authorisation needs to be renewed. Please reconnect eBay in Settings.',
      };
    }

    if (/post\s*code|postal\s*code/i.test(result.errorMessage)) {
      return {
        success: false,
        error:
          'eBay needs your full UK postcode (for example, IP28 6HX) and did not share it automatically. Please save your full UK postcode once in Settings → Selling defaults, then try posting again.',
      };
    }

    return {
      success: false,
      error: result.errorMessage || 'eBay did not accept this listing. Please check your details.',
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        success: false,
        ambiguousTimeout: true,
        error: 'eBay took too long to reply. Checking whether it posted before trying again.',
      };
    }
    return {
      success: false,
      ambiguousTimeout: true,
      error: 'Connection to eBay was interrupted. Checking whether it posted.',
    };
  }
}

export async function endEbayFixedPriceListing(
  uid: string,
  externalListingId: string,
  reason: 'NotAvailable' | 'LostOrBroken' = 'NotAvailable',
): Promise<{ success: boolean; error?: string; needsReconnect?: boolean }> {
  if (!isEbayConfigured()) {
    return { success: false, error: 'eBay connection is not configured.' };
  }
  try {
    const { token } = await getValidEbayAccessToken(uid);
    const result = await callEbayTradingXml(
      'EndFixedPriceItem',
      token,
      `<ItemID>${escapeXml(externalListingId)}</ItemID><EndingReason>${reason}</EndingReason>`,
    );
    if (result.ack === 'Success' || result.ack === 'Warning') {
      return { success: true };
    }
    return { success: false, error: result.errorMessage || 'Could not end the eBay listing.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    return {
      success: false,
      needsReconnect: msg === 'EBAY_NEEDS_RECONNECT',
      error: 'Please reconnect your eBay account in Settings to end this listing.',
    };
  }
}

export async function checkEbayListingStatus(
  uid: string,
  externalListingId: string,
): Promise<MarketplaceStatusCheckResult> {
  if (!isEbayConfigured() || !externalListingId) {
    return { found: false, state: 'unknown' };
  }
  try {
    const { token } = await getValidEbayAccessToken(uid);
    const result = await callEbayTradingXml(
      'GetItem',
      token,
      `<ItemID>${escapeXml(externalListingId)}</ItemID><DetailLevel>ReturnSummary</DetailLevel>`,
    );
    if (result.ack !== 'Success' && result.ack !== 'Warning') {
      return { found: false, state: 'unknown', error: result.errorMessage };
    }
    const listingStatus = extractXmlTag(result.rawXml, 'ListingStatus');
    const qtySold = Number(extractXmlTag(result.rawXml, 'QuantitySold') || '0');
    const viewUrl =
      extractXmlTag(result.rawXml, 'ViewItemURL') ||
      `${getEbayEndpoints().itemBaseUrl}${encodeURIComponent(externalListingId)}`;

    if (qtySold >= 1) {
      return { found: true, state: 'sold', externalListingId, listingUrl: viewUrl };
    }
    if (listingStatus === 'Active') {
      return { found: true, state: 'active', externalListingId, listingUrl: viewUrl };
    }
    return { found: true, state: 'ended', externalListingId, listingUrl: viewUrl };
  } catch (err) {
    return {
      found: false,
      state: 'unknown',
      error: err instanceof Error ? err.message : 'Status check failed',
    };
  }
}

export function getEbayConnectionStatusForUser(uid: string | null): EbayConnectionStatus {
  const configured = isEbayConfigured();
  const environment = getEbayEnvironment();
  const ruName = getEbayRuName();
  if (!configured) {
    return {
      configured: false,
      environment,
      ruName: '',
      connected: false,
      accountIdentity: '',
      connectedAt: '',
      needsReconnect: false,
      message:
        'Direct eBay posting needs to be set up once by the person who looks after this app. Until then, you can prepare your eBay listing and copy the details across.',
    };
  }
  if (!uid) {
    return {
      configured: true,
      environment,
      connected: false,
      accountIdentity: '',
      connectedAt: '',
      needsReconnect: false,
      message: 'Sign in with Google first, then connect your eBay account.',
    };
  }
  const record = getEbayConnection(uid);
  if (!record) {
    return {
      configured: true,
      environment,
      ruName,
      connected: false,
      accountIdentity: '',
      connectedAt: '',
      needsReconnect: false,
      message: 'Ready to connect your eBay UK account.',
    };
  }
  return {
    configured: true,
    environment: record.environment,
    ruName,
    connected: !record.needsReconnect,
    accountIdentity: record.accountIdentity,
    connectedAt: record.connectedAt,
    needsReconnect: record.needsReconnect,
    message: record.needsReconnect
      ? 'Your eBay connection has expired. Please reconnect your eBay account.'
      : `Connected to eBay UK as ${record.accountIdentity}.`,
  };
}

export function getMarketplaceCapabilities(uid: string | null): MarketplaceCapability[] {
  const ebayStatus = getEbayConnectionStatusForUser(uid);
  const ebayDirectReady = ebayStatus.configured && ebayStatus.connected;

  return [
    {
      id: 'ebay',
      name: MARKETPLACE_META.ebay.name,
      mode: ebayStatus.configured ? 'direct' : 'assisted',
      isPrimary: true,
      configured: ebayStatus.configured,
      canAuthorize: ebayStatus.configured,
      canValidate: true,
      canPublish: ebayDirectReady,
      canCheckStatus: ebayDirectReady,
      canEdit: ebayDirectReady,
      canEnd: ebayDirectReady,
      summary: ebayDirectReady
        ? `Connected as ${ebayStatus.accountIdentity}. Posts directly and lets you end listings here.`
        : ebayStatus.configured
          ? 'Connect your eBay account in Settings to post directly.'
          : 'Assisted copy-and-paste ready now. Direct posting becomes available once app owner setup is complete.',
      setupNote: ebayStatus.message,
      createListingUrl: MARKETPLACE_META.ebay.createListingUrl,
      allowedHostnames: MARKETPLACE_META.ebay.allowedHostnames,
    },
    {
      id: 'vinted',
      name: MARKETPLACE_META.vinted.name,
      mode: 'assisted',
      isPrimary: true,
      configured: true,
      canAuthorize: false,
      canValidate: true,
      canPublish: false,
      canCheckStatus: false,
      canEdit: false,
      canEnd: false,
      summary:
        'Assisted posting: we prepare your wording and photos to copy into Vinted UK, then save your listing link.',
      setupNote:
        'Ordinary Vinted accounts do not support automatic posting. Optional Vinted Pro integration remains disabled unless approved partner access is configured.',
      createListingUrl: MARKETPLACE_META.vinted.createListingUrl,
      allowedHostnames: MARKETPLACE_META.vinted.allowedHostnames,
    },
    {
      id: 'depop',
      name: MARKETPLACE_META.depop.name,
      mode: 'assisted',
      isPrimary: false,
      configured: true,
      canAuthorize: false,
      canValidate: true,
      canPublish: false,
      canCheckStatus: false,
      canEdit: false,
      canEnd: false,
      summary: 'Assisted posting: copy your title, description and photos into Depop.',
      setupNote: 'Assisted handoff.',
      createListingUrl: MARKETPLACE_META.depop.createListingUrl,
      allowedHostnames: MARKETPLACE_META.depop.allowedHostnames,
    },
    {
      id: 'facebook',
      name: MARKETPLACE_META.facebook.name,
      mode: 'assisted',
      isPrimary: false,
      configured: true,
      canAuthorize: false,
      canValidate: true,
      canPublish: false,
      canCheckStatus: false,
      canEdit: false,
      canEnd: false,
      summary: 'Assisted posting for local collection or UK postage on Facebook Marketplace.',
      setupNote: 'Assisted handoff.',
      createListingUrl: MARKETPLACE_META.facebook.createListingUrl,
      allowedHostnames: MARKETPLACE_META.facebook.allowedHostnames,
    },
    {
      id: 'gumtree',
      name: MARKETPLACE_META.gumtree.name,
      mode: 'assisted',
      isPrimary: false,
      configured: true,
      canAuthorize: false,
      canValidate: true,
      canPublish: false,
      canCheckStatus: false,
      canEdit: false,
      canEnd: false,
      summary: 'Assisted posting for local UK buyers on Gumtree.',
      setupNote: 'Assisted handoff.',
      createListingUrl: MARKETPLACE_META.gumtree.createListingUrl,
      allowedHostnames: MARKETPLACE_META.gumtree.allowedHostnames,
    },
  ];
}
