import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MarketplaceId } from '../src/domain/types.ts';

export interface EncryptedSecret {
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface EbayConnectionRecord {
  uid: string;
  environment: 'sandbox' | 'production';
  accountIdentity: string;
  connectedAt: string;
  accessTokenExpiresAt: number;
  refreshTokenExpiresAt: number;
  needsReconnect: boolean;
  accessTokenEnc: EncryptedSecret;
  refreshTokenEnc: EncryptedSecret;
}

export type PublicationOpStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'reconciling_unknown'
  | 'cancelled';

export interface PublicationOperation {
  operationId: string;
  idempotencyKey: string;
  ebayUuid: string;
  uid: string;
  itemId: string;
  marketplace: MarketplaceId;
  accountIdentity: string;
  reviewedRevisionHash: string;
  status: PublicationOpStatus;
  externalListingId: string;
  listingUrl: string;
  lastError: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface PrivatePhotoRecord {
  id: string;
  uid: string;
  filename: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
  createdAt: string;
}

interface StoreData {
  ebayConnections: Record<string, EbayConnectionRecord>;
  operations: Record<string, PublicationOperation>;
  photos: Record<string, PrivatePhotoRecord>;
  generationCounts: Record<string, { day: string; count: number }>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PHOTOS_DIR = path.join(DATA_DIR, 'private-photos');
const STORE_PATH = path.join(DATA_DIR, 'server-store.json');

// Encryption key derived from server secret or deterministic process fallback (never logged/sent)
const fallbackKey = crypto.randomBytes(32);
function getEncryptionKey(): Buffer {
  const configured = process.env['TOKEN_ENCRYPTION_KEY'];
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  const secretSeed =
    process.env['EBAY_CERT_ID'] || process.env['EBAY_CLIENT_SECRET'] || process.env['GEMINI_API_KEY'];
  if (secretSeed) {
    return crypto.createHash('sha256').update(`simple-seller-v1:${secretSeed}`, 'utf8').digest();
  }
  return fallbackKey;
}

export function encryptSecret(plaintext: string): EncryptedSecret {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: enc.toString('base64'),
  };
}

export function decryptSecret(secret: EncryptedSecret): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(secret.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(secret.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

function ensureDirs(): void {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
}

function defaultStore(): StoreData {
  return {
    ebayConnections: {},
    operations: {},
    photos: {},
    generationCounts: {},
  };
}

function loadStore(): StoreData {
  ensureDirs();
  if (!fs.existsSync(STORE_PATH)) {
    return defaultStore();
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<StoreData>;
    return {
      ebayConnections: parsed.ebayConnections ?? {},
      operations: parsed.operations ?? {},
      photos: parsed.photos ?? {},
      generationCounts: parsed.generationCounts ?? {},
    };
  } catch {
    return defaultStore();
  }
}

function persistStore(data: StoreData): void {
  ensureDirs();
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
}

let storeCache: StoreData | null = null;

function getStore(): StoreData {
  if (!storeCache) {
    storeCache = loadStore();
    // Crash recovery: any operation left in 'running' after a server restart must reconcile, not blindly repost
    let changed = false;
    const nowIso = new Date().toISOString();
    for (const op of Object.values(storeCache.operations)) {
      if (op.status === 'running') {
        op.status = 'reconciling_unknown';
        op.lastError = 'The server restarted while posting. Checking whether it posted before retrying.';
        op.updatedAt = nowIso;
        changed = true;
      }
    }
    if (changed) {
      persistStore(storeCache);
    }
  }
  return storeCache;
}

// --- eBay Connection Storage ---

export function saveEbayConnection(record: EbayConnectionRecord): void {
  const store = getStore();
  store.ebayConnections[record.uid] = record;
  persistStore(store);
}

export function getEbayConnection(uid: string): EbayConnectionRecord | null {
  return getStore().ebayConnections[uid] ?? null;
}

export function deleteEbayConnection(uid: string): void {
  const store = getStore();
  delete store.ebayConnections[uid];
  // Cancel any queued eBay operations owned by this user on disconnect
  const nowIso = new Date().toISOString();
  for (const op of Object.values(store.operations)) {
    if (op.uid === uid && op.marketplace === 'ebay' && op.status === 'queued') {
      op.status = 'cancelled';
      op.lastError = 'eBay account disconnected before posting started.';
      op.updatedAt = nowIso;
    }
  }
  persistStore(store);
}

export function deleteEbayConnectionByAccountIdentity(identities: string[]): number {
  const normalized = new Set(
    identities
      .map((id) => id.trim().toLowerCase())
      .filter(Boolean),
  );
  if (normalized.size === 0) return 0;

  const store = getStore();
  const matchingUids = Object.values(store.ebayConnections)
    .filter((conn) => normalized.has(conn.accountIdentity.trim().toLowerCase()))
    .map((conn) => conn.uid);

  for (const uid of matchingUids) {
    deleteEbayConnection(uid);
  }
  return matchingUids.length;
}

// --- Durable Publication Operations & Idempotency ---

export function buildIdempotencyKey(
  uid: string,
  itemId: string,
  marketplace: MarketplaceId,
  accountIdentity: string,
): string {
  return `${uid}::${itemId}::${marketplace}::${accountIdentity || 'default'}`;
}

export function deriveEbayUuid(idempotencyKey: string): string {
  // eBay Trading API UUID must be 32 hex chars
  return crypto.createHash('md5').update(idempotencyKey, 'utf8').digest('hex').toUpperCase();
}

export function claimOrGetPublicationOperation(params: {
  uid: string;
  itemId: string;
  marketplace: MarketplaceId;
  accountIdentity: string;
  reviewedRevisionHash: string;
}): { operation: PublicationOperation; alreadyActiveOrDone: boolean } {
  const store = getStore();
  const key = buildIdempotencyKey(
    params.uid,
    params.itemId,
    params.marketplace,
    params.accountIdentity,
  );

  // Enforce at most one active or succeeded initial publication per item/account/marketplace
  const existing = Object.values(store.operations).find(
    (op) =>
      op.idempotencyKey === key &&
      (op.status === 'queued' ||
        op.status === 'running' ||
        op.status === 'succeeded' ||
        op.status === 'reconciling_unknown'),
  );

  if (existing) {
    return { operation: existing, alreadyActiveOrDone: true };
  }

  const nowIso = new Date().toISOString();
  const operationId = `op_${crypto.randomBytes(10).toString('hex')}`;
  const operation: PublicationOperation = {
    operationId,
    idempotencyKey: key,
    ebayUuid: deriveEbayUuid(key),
    uid: params.uid,
    itemId: params.itemId,
    marketplace: params.marketplace,
    accountIdentity: params.accountIdentity,
    reviewedRevisionHash: params.reviewedRevisionHash,
    status: 'queued',
    externalListingId: '',
    listingUrl: '',
    lastError: '',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.operations[operationId] = operation;
  persistStore(store);
  return { operation, alreadyActiveOrDone: false };
}

export function updatePublicationOperation(
  operationId: string,
  patch: Partial<
    Pick<
      PublicationOperation,
      'status' | 'externalListingId' | 'listingUrl' | 'lastError' | 'attempts'
    >
  >,
): PublicationOperation | null {
  const store = getStore();
  const op = store.operations[operationId];
  if (!op) return null;
  Object.assign(op, patch, { updatedAt: new Date().toISOString() });
  persistStore(store);
  return op;
}

export function getPublicationOperation(uid: string, operationId: string): PublicationOperation | null {
  const op = getStore().operations[operationId];
  if (!op || op.uid !== uid) return null;
  return op;
}

export function getLatestPublicationOperationForItem(
  uid: string,
  itemId: string,
  marketplace: MarketplaceId = 'ebay',
): PublicationOperation | null {
  const matches = Object.values(getStore().operations).filter(
    (op) => op.uid === uid && op.itemId === itemId && op.marketplace === marketplace,
  );
  if (matches.length === 0) return null;
  const succeeded = matches.find((op) => op.status === 'succeeded' && op.externalListingId);
  if (succeeded) return succeeded;
  matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return matches[0];
}

export function cancelQueuedOperationsForItem(uid: string, itemId: string): PublicationOperation[] {
  const store = getStore();
  const cancelled: PublicationOperation[] = [];
  const nowIso = new Date().toISOString();
  for (const op of Object.values(store.operations)) {
    if (op.uid === uid && op.itemId === itemId && op.status === 'queued') {
      op.status = 'cancelled';
      op.lastError = 'Stopped because the item was marked sold.';
      op.updatedAt = nowIso;
      cancelled.push(op);
    }
  }
  if (cancelled.length > 0) {
    persistStore(store);
  }
  return cancelled;
}

// --- Private Per-User Photo Storage (Strict Path Confinement) ---

function safeUserPhotoDir(uid: string): string {
  if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(uid)) {
    throw new Error('Invalid user identifier.');
  }
  const resolved = path.resolve(PHOTOS_DIR, uid);
  if (!resolved.startsWith(PHOTOS_DIR + path.sep)) {
    throw new Error('Invalid photo directory path.');
  }
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  return resolved;
}

export function savePrivatePhoto(params: {
  uid: string;
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
}): PrivatePhotoRecord {
  const ext = params.mimeType === 'image/png' ? 'png' : params.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const id = `ph_${crypto.randomBytes(10).toString('hex')}`;
  const filename = `${id}.${ext}`;
  const userDir = safeUserPhotoDir(params.uid);
  const fullPath = path.resolve(userDir, filename);
  if (!fullPath.startsWith(userDir + path.sep)) {
    throw new Error('Path traversal rejected.');
  }

  fs.writeFileSync(fullPath, params.buffer, { mode: 0o600 });

  const record: PrivatePhotoRecord = {
    id,
    uid: params.uid,
    filename,
    mimeType: params.mimeType,
    bytes: params.buffer.length,
    width: params.width,
    height: params.height,
    createdAt: new Date().toISOString(),
  };

  const store = getStore();
  store.photos[id] = record;
  persistStore(store);
  return record;
}

export function readPrivatePhoto(
  uid: string,
  photoId: string,
): { record: PrivatePhotoRecord; buffer: Buffer } | null {
  if (!/^ph_[a-f0-9]{20}$/.test(photoId)) return null;
  const record = getStore().photos[photoId];
  if (!record || record.uid !== uid) return null;

  const userDir = safeUserPhotoDir(uid);
  const fullPath = path.resolve(userDir, record.filename);
  if (!fullPath.startsWith(userDir + path.sep) || !fs.existsSync(fullPath)) {
    return null;
  }
  return { record, buffer: fs.readFileSync(fullPath) };
}

export function deletePrivatePhoto(uid: string, photoId: string): boolean {
  if (!/^ph_[a-f0-9]{20}$/.test(photoId)) return false;
  const store = getStore();
  const record = store.photos[photoId];
  if (!record || record.uid !== uid) return false;

  const userDir = safeUserPhotoDir(uid);
  const fullPath = path.resolve(userDir, record.filename);
  if (fullPath.startsWith(userDir + path.sep) && fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
  delete store.photos[photoId];
  persistStore(store);
  return true;
}

// --- Bounded Daily Generation Quota per User (Cost Control) ---

export function checkAndIncrementDailyGenerationLimit(
  uid: string,
  maxPerDay = 30,
): { allowed: boolean; remaining: number } {
  const store = getStore();
  const today = new Date().toISOString().slice(0, 10);
  const current = store.generationCounts[uid];
  if (!current || current.day !== today) {
    store.generationCounts[uid] = { day: today, count: 1 };
    persistStore(store);
    return { allowed: true, remaining: maxPerDay - 1 };
  }
  if (current.count >= maxPerDay) {
    return { allowed: false, remaining: 0 };
  }
  current.count += 1;
  persistStore(store);
  return { allowed: true, remaining: maxPerDay - current.count };
}

// --- Full Per-Profile Server Data Deletion (App Store / Play Store Compliance) ---

export function deleteAllServerDataForUser(uid: string): {
  disconnectedEbay: boolean;
  deletedOperations: number;
  deletedPhotos: number;
} {
  if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(uid)) {
    return { disconnectedEbay: false, deletedOperations: 0, deletedPhotos: 0 };
  }

  const store = getStore();
  let disconnectedEbay = false;
  if (store.ebayConnections[uid]) {
    delete store.ebayConnections[uid];
    disconnectedEbay = true;
  }

  let deletedOperations = 0;
  for (const [opId, op] of Object.entries(store.operations)) {
    if (op.uid === uid) {
      delete store.operations[opId];
      deletedOperations += 1;
    }
  }

  let deletedPhotos = 0;
  for (const [photoId, rec] of Object.entries(store.photos)) {
    if (rec.uid === uid) {
      delete store.photos[photoId];
      deletedPhotos += 1;
    }
  }

  // Strictly confined removal of this profile's private photo directory
  const resolvedUserDir = path.resolve(PHOTOS_DIR, uid);
  if (resolvedUserDir.startsWith(PHOTOS_DIR + path.sep) && fs.existsSync(resolvedUserDir)) {
    fs.rmSync(resolvedUserDir, { recursive: true, force: true });
  }

  delete store.generationCounts[uid];
  persistStore(store);

  return { disconnectedEbay, deletedOperations, deletedPhotos };
}

