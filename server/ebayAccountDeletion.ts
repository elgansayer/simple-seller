import crypto from 'node:crypto';
import {
  getEbayAppId,
  getEbayCertId,
  getEbayEnvironment,
} from './marketplaces/adapters.ts';

export interface ParsedEbaySignatureHeader {
  kid: string;
  signature: string;
  alg?: string;
  digest?: string;
}

interface CachedPublicKey {
  keyPem: string;
  algorithm: string;
  digest: string;
  fetchedAt: number;
}

const publicKeyCache = new Map<string, CachedPublicKey>();
let cachedAppToken: { token: string; expiresAt: number } | null = null;

/**
 * Exact eBay Marketplace Account Deletion challenge-response calculation:
 * SHA256(challengeCode + verificationToken + endpointUrl) encoded as lowercase hex.
 */
export function computeEbayChallengeResponse(
  challengeCode: string,
  verificationToken: string,
  endpointUrl: string,
): string {
  return crypto
    .createHash('sha256')
    .update(challengeCode, 'utf8')
    .update(verificationToken, 'utf8')
    .update(endpointUrl, 'utf8')
    .digest('hex');
}

export function resolveDeletionEndpointUrl(req: {
  path: string;
  get: (header: string) => string | undefined;
  protocol?: string;
}): string {
  const explicit = process.env['EBAY_DELETION_ENDPOINT_URL']?.trim();
  if (explicit) {
    return explicit;
  }

  const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (rawHost && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) {
    const rawProto = (req.get('x-forwarded-proto') || req.protocol || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const proto = rawProto === 'http' && /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost)
      ? 'http'
      : 'https';
    return `${proto}://${rawHost}${req.path}`;
  }

  const appUrl = (process.env['APP_URL'] || '').trim().replace(/\/+$/, '');
  return `${appUrl}${req.path}`;
}

export function parseEbaySignatureHeader(
  headerValue: string | undefined,
): ParsedEbaySignatureHeader | null {
  if (!headerValue || typeof headerValue !== 'string' || headerValue.length > 4096) {
    return null;
  }
  try {
    const decoded = Buffer.from(headerValue.trim(), 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    const kid = typeof parsed['kid'] === 'string' ? parsed['kid'].trim() : '';
    const signature = typeof parsed['signature'] === 'string' ? parsed['signature'].trim() : '';
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(kid) || !signature || signature.length > 2048) {
      return null;
    }
    return {
      kid,
      signature,
      alg: typeof parsed['alg'] === 'string' ? parsed['alg'].trim() : undefined,
      digest: typeof parsed['digest'] === 'string' ? parsed['digest'].trim() : undefined,
    };
  } catch {
    return null;
  }
}

function getNotificationApiBase(): { tokenUrl: string; publicKeyBaseUrl: string } {
  if (getEbayEnvironment() === 'production') {
    return {
      tokenUrl: 'https://api.ebay.com/identity/v1/oauth2/token',
      publicKeyBaseUrl: 'https://api.ebay.com/commerce/notification/v1/public_key/',
    };
  }
  return {
    tokenUrl: 'https://api.sandbox.ebay.com/identity/v1/oauth2/token',
    publicKeyBaseUrl: 'https://api.sandbox.ebay.com/commerce/notification/v1/public_key/',
  };
}

async function getEbayApplicationToken(): Promise<string | null> {
  const id = getEbayAppId();
  const secret = getEbayCertId();
  if (!id || !secret) return null;
  if (cachedAppToken && Date.now() < cachedAppToken.expiresAt - 60_000) {
    return cachedAppToken.token;
  }

  const basic = `Basic ${Buffer.from(`${id}:${secret}`, 'utf8').toString('base64')}`;
  const { tokenUrl } = getNotificationApiBase();

  const resp = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: basic,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: 'https://api.ebay.com/oauth/api_scope',
    }),
  });
  if (!resp.ok) return null;

  const data = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) return null;

  cachedAppToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 7200) * 1000,
  };
  return data.access_token;
}

async function fetchEbayNotificationPublicKey(kid: string): Promise<CachedPublicKey | null> {
  const existing = publicKeyCache.get(kid);
  if (existing && Date.now() - existing.fetchedAt < 6 * 60 * 60 * 1000) {
    return existing;
  }

  const appToken = await getEbayApplicationToken();
  if (!appToken) return null;

  const { publicKeyBaseUrl } = getNotificationApiBase();
  const resp = await fetch(`${publicKeyBaseUrl}${encodeURIComponent(kid)}`, {
    headers: {
      Authorization: `Bearer ${appToken}`,
      Accept: 'application/json',
    },
  });
  if (!resp.ok) return null;

  const data = (await resp.json().catch(() => ({}))) as {
    key?: string;
    algorithm?: string;
    digest?: string;
  };
  if (!data.key) return null;

  const pem = data.key.includes('BEGIN PUBLIC KEY')
    ? data.key
    : `-----BEGIN PUBLIC KEY-----\n${data.key.match(/.{1,64}/g)?.join('\n') || data.key}\n-----END PUBLIC KEY-----`;

  const entry: CachedPublicKey = {
    keyPem: pem,
    algorithm: data.algorithm || 'ECDSA',
    digest: (data.digest || 'SHA1').toLowerCase().replace('-', ''),
    fetchedAt: Date.now(),
  };
  publicKeyCache.set(kid, entry);
  return entry;
}

export async function verifyEbayNotificationSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
): Promise<{
  verified: boolean;
  hasSignatureHeader: boolean;
  reason: string;
}> {
  const parsed = parseEbaySignatureHeader(signatureHeader);
  if (!parsed) {
    return {
      verified: false,
      hasSignatureHeader: Boolean(signatureHeader),
      reason: 'missing_or_invalid_signature_header',
    };
  }

  if (!getEbayAppId() || !getEbayCertId()) {
    return {
      verified: false,
      hasSignatureHeader: true,
      reason: 'ebay_credentials_not_configured',
    };
  }

  try {
    const keyInfo = await fetchEbayNotificationPublicKey(parsed.kid);
    if (!keyInfo) {
      return {
        verified: false,
        hasSignatureHeader: true,
        reason: 'public_key_unavailable',
      };
    }

    const digestAlg = (parsed.digest || keyInfo.digest || 'sha1').toLowerCase().replace('-', '');
    const allowedDigests = new Set(['sha1', 'sha256', 'sha384', 'sha512']);
    const safeDigest = allowedDigests.has(digestAlg) ? digestAlg : 'sha1';

    const verifier = crypto.createVerify(safeDigest);
    verifier.update(rawBody);
    verifier.end();
    const isValid = verifier.verify(keyInfo.keyPem, Buffer.from(parsed.signature, 'base64'));
    return {
      verified: isValid,
      hasSignatureHeader: true,
      reason: isValid ? 'verified' : 'signature_mismatch',
    };
  } catch {
    return {
      verified: false,
      hasSignatureHeader: true,
      reason: 'verification_error',
    };
  }
}
