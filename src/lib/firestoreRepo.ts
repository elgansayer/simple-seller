import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  DEFAULT_LISTING_INSTRUCTIONS,
  DEFAULT_SELLER_SETTINGS,
  ListingInstructionState,
  ListingInstructionVersion,
  MarketplaceListing,
  SellerItem,
  SellerSettings,
} from '../domain/types';
import { OperationType, db, handleFirestoreError } from './firebase';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function loadSellerSettings(uid: string): Promise<SellerSettings> {
  const path = `users/${uid}/settings/profile`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', 'profile'));
    if (!snap.exists()) {
      return { ...DEFAULT_SELLER_SETTINGS, ownerId: uid };
    }
    const data = snap.data();
    return {
      ownerId: uid,
      displayName: String(data.displayName || ''),
      locationTown: String(data.locationTown || ''),
      postcodeArea: String(data.postcodeArea || ''),
      defaultPostageType: data.defaultPostageType || 'postage',
      defaultPostageCostGbp: Number(data.defaultPostageCostGbp ?? 3.49),
      defaultPostageService: String(data.defaultPostageService || 'Royal Mail Tracked 48'),
      defaultDispatchDays: Number(data.defaultDispatchDays ?? 2),
      defaultReturnsAccepted: Boolean(data.defaultReturnsAccepted),
      defaultReturnsDays: Number(data.defaultReturnsDays ?? 0),
      smokeFreeHome: data.smokeFreeHome || 'unset',
      petFreeHome: data.petFreeHome || 'unset',
      updatedAt: tsToIso(data.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveSellerSettings(uid: string, settings: SellerSettings): Promise<void> {
  const path = `users/${uid}/settings/profile`;
  try {
    const ref = doc(db, 'users', uid, 'settings', 'profile');
    await setDoc(ref, {
      ownerId: uid,
      displayName: settings.displayName.trim().slice(0, 120),
      locationTown: settings.locationTown.trim().slice(0, 100),
      postcodeArea: settings.postcodeArea.trim().toUpperCase().slice(0, 16),
      defaultPostageType: settings.defaultPostageType,
      defaultPostageCostGbp: Math.max(0, Math.min(500, Number(settings.defaultPostageCostGbp) || 0)),
      defaultPostageService: settings.defaultPostageService.trim().slice(0, 120),
      defaultDispatchDays: Math.max(1, Math.min(30, Math.round(settings.defaultDispatchDays || 2))),
      defaultReturnsAccepted: Boolean(settings.defaultReturnsAccepted),
      defaultReturnsDays: settings.defaultReturnsAccepted
        ? Math.max(14, Math.min(60, Math.round(settings.defaultReturnsDays || 14)))
        : 0,
      smokeFreeHome: settings.smokeFreeHome,
      petFreeHome: settings.petFreeHome,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadListingInstructions(uid: string): Promise<{
  current: ListingInstructionState;
  versions: ListingInstructionVersion[];
}> {
  const path = `users/${uid}/instructions/current`;
  try {
    const currentSnap = await getDoc(doc(db, 'users', uid, 'instructions', 'current'));
    const current: ListingInstructionState = currentSnap.exists()
      ? {
          ownerId: uid,
          text: String(currentSnap.data().text || DEFAULT_LISTING_INSTRUCTIONS),
          versionNumber: Number(currentSnap.data().versionNumber || 1),
          updatedAt: tsToIso(currentSnap.data().updatedAt),
        }
      : {
          ownerId: uid,
          text: DEFAULT_LISTING_INSTRUCTIONS,
          versionNumber: 1,
        };

    const versionsQuery = query(
      collection(db, 'users', uid, 'instructionVersions'),
      where('ownerId', '==', uid),
      orderBy('versionNumber', 'desc'),
      limit(20),
    );
    const versionsSnap = await getDocs(versionsQuery);
    const versions: ListingInstructionVersion[] = versionsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: uid,
        text: String(data.text || ''),
        versionNumber: Number(data.versionNumber || 1),
        note: String(data.note || ''),
        createdAt: tsToIso(data.createdAt),
      };
    });

    return { current, versions };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveListingInstructions(
  uid: string,
  text: string,
  nextVersionNumber: number,
  note: string,
): Promise<void> {
  const trimmed = text.trim().slice(0, 4000);
  const path = `users/${uid}/instructions/current`;
  try {
    await setDoc(doc(db, 'users', uid, 'instructions', 'current'), {
      ownerId: uid,
      text: trimmed,
      versionNumber: nextVersionNumber,
      updatedAt: serverTimestamp(),
    });

    const versionId = `v_${nextVersionNumber}_${Date.now()}`;
    await setDoc(doc(db, 'users', uid, 'instructionVersions', versionId), {
      ownerId: uid,
      text: trimmed,
      versionNumber: nextVersionNumber,
      note: note.trim().slice(0, 200),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadItemsWithListings(uid: string): Promise<{
  items: SellerItem[];
  listingsByItem: Record<string, MarketplaceListing[]>;
}> {
  const path = `users/${uid}/items`;
  try {
    const itemsQ = query(
      collection(db, 'users', uid, 'items'),
      where('ownerId', '==', uid),
      limit(50),
    );
    const snap = await getDocs(itemsQ);
    const items: SellerItem[] = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: uid,
          status: data.status || 'draft',
          title: String(data.title || ''),
          description: String(data.description || ''),
          condition: data.condition || 'unset',
          knownDefects: String(data.knownDefects || ''),
          priceGbp: Number(data.priceGbp ?? 0),
          priceConfirmed: Boolean(data.priceConfirmed),
          conditionConfirmed: Boolean(data.conditionConfirmed),
          category: String(data.category || ''),
          ebayCategoryId: String(data.ebayCategoryId || '11700'),
          quantity: 1 as const,
          sellerNotes: String(data.sellerNotes || ''),
          itemOnlyInstructions: String(data.itemOnlyInstructions || ''),
          instructionVersionUsed: Number(data.instructionVersionUsed ?? 1),
          postageType: data.postageType || 'postage',
          postageCostGbp: Number(data.postageCostGbp ?? 0),
          postageService: String(data.postageService || ''),
          locationTown: String(data.locationTown || ''),
          postcodeArea: String(data.postcodeArea || ''),
          returnsAccepted: Boolean(data.returnsAccepted),
          smokeFreeHome: data.smokeFreeHome || 'unset',
          petFreeHome: data.petFreeHome || 'unset',
          photos: Array.isArray(data.photos) ? data.photos : [],
          observedFacts: Array.isArray(data.observedFacts) ? data.observedFacts : [],
          uncertainSuggestions: Array.isArray(data.uncertainSuggestions)
            ? data.uncertainSuggestions
            : [],
          missingQuestions: Array.isArray(data.missingQuestions) ? data.missingQuestions : [],
          selectedMarketplaces: Array.isArray(data.selectedMarketplaces)
            ? data.selectedMarketplaces
            : ['ebay'],
          reviewedRevisionId: String(data.reviewedRevisionId || ''),
          materialRevisionHash: String(data.materialRevisionHash || ''),
          reviewedHash: String(data.reviewedHash || ''),
          soldAt: String(data.soldAt || ''),
          createdAt: tsToIso(data.createdAt),
          updatedAt: tsToIso(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const listingsByItem: Record<string, MarketplaceListing[]> = {};
    await Promise.all(
      items.map(async (item) => {
        const listQ = query(
          collection(db, 'users', uid, 'items', item.id, 'listings'),
          where('ownerId', '==', uid),
          limit(10),
        );
        const listSnap = await getDocs(listQ);
        listingsByItem[item.id] = listSnap.docs.map((ld) => {
          const data = ld.data();
          return {
            id: ld.id,
            ownerId: uid,
            itemId: item.id,
            marketplace: data.marketplace,
            mode: data.mode || 'assisted',
            status: data.status || 'not_started',
            externalListingId: String(data.externalListingId || ''),
            listingUrl: String(data.listingUrl || ''),
            verificationSource: data.verificationSource || 'none',
            accountIdentity: String(data.accountIdentity || ''),
            priceGbp: Number(data.priceGbp ?? item.priceGbp),
            operationId: String(data.operationId || ''),
            lastError: String(data.lastError || ''),
            lastCheckedAt: String(data.lastCheckedAt || ''),
            publishedAt: String(data.publishedAt || ''),
            endedAt: String(data.endedAt || ''),
            createdAt: tsToIso(data.createdAt),
            updatedAt: tsToIso(data.updatedAt),
          };
        });
      }),
    );

    return { items, listingsByItem };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

const VALID_STATUSES = new Set(['draft', 'listed', 'sold', 'needs_attention', 'archived']);
const VALID_CONDITIONS = new Set([
  'unset',
  'new_with_tags',
  'new_without_tags',
  'very_good',
  'good',
  'satisfactory',
  'for_parts',
]);
const VALID_POSTAGE_TYPES = new Set(['postage', 'collection', 'both']);
const VALID_TRISTATES = new Set(['yes', 'no', 'unset']);
const VALID_MARKETPLACES = new Set(['ebay', 'vinted', 'depop', 'facebook', 'gumtree']);

function sanitizeItemPayload(uid: string, item: SellerItem) {
  const status = VALID_STATUSES.has(item.status) ? item.status : 'draft';
  const condition = VALID_CONDITIONS.has(item.condition) ? item.condition : 'unset';
  const postageType = VALID_POSTAGE_TYPES.has(item.postageType) ? item.postageType : 'both';
  const smokeFreeHome = VALID_TRISTATES.has(item.smokeFreeHome) ? item.smokeFreeHome : 'unset';
  const petFreeHome = VALID_TRISTATES.has(item.petFreeHome) ? item.petFreeHome : 'unset';
  const selectedMarketplaces = (Array.isArray(item.selectedMarketplaces) ? item.selectedMarketplaces : ['ebay'])
    .filter((m) => VALID_MARKETPLACES.has(m))
    .slice(0, 6);

  return {
    ownerId: uid,
    status,
    title: String(item.title || '').slice(0, 120),
    description: String(item.description || '').slice(0, 4000),
    condition,
    knownDefects: String(item.knownDefects || '').slice(0, 1000),
    priceGbp: Math.max(0, Math.min(100000, Number(item.priceGbp) || 0)),
    priceConfirmed: Boolean(item.priceConfirmed),
    conditionConfirmed: Boolean(item.conditionConfirmed),
    category: String(item.category || '').slice(0, 160),
    ebayCategoryId: String(item.ebayCategoryId || '11700').slice(0, 32),
    quantity: 1,
    sellerNotes: String(item.sellerNotes || '').slice(0, 2000),
    itemOnlyInstructions: String(item.itemOnlyInstructions || '').slice(0, 2000),
    instructionVersionUsed: Math.max(0, Math.min(10000, Math.round(Number(item.instructionVersionUsed) || 1))),
    postageType,
    postageCostGbp: Math.max(0, Math.min(500, Number(item.postageCostGbp) || 0)),
    postageService: String(item.postageService || '').slice(0, 120),
    locationTown: String(item.locationTown || '').slice(0, 100),
    postcodeArea: String(item.postcodeArea || '').slice(0, 16),
    returnsAccepted: Boolean(item.returnsAccepted),
    smokeFreeHome,
    petFreeHome,
    photos: (Array.isArray(item.photos) ? item.photos : []).slice(0, 12).map((p) => ({
      id: String(p.id || '').slice(0, 128),
      url: String(p.url || '').slice(0, 500),
      caption: String(p.caption || '').slice(0, 200),
      mimeType: String(p.mimeType || 'image/jpeg').slice(0, 64),
      width: Math.max(1, Math.round(Number(p.width) || 1200)),
      height: Math.max(1, Math.round(Number(p.height) || 900)),
    })),
    observedFacts: (Array.isArray(item.observedFacts) ? item.observedFacts : [])
      .slice(0, 20)
      .map((s) => String(s || '').slice(0, 400)),
    uncertainSuggestions: (Array.isArray(item.uncertainSuggestions) ? item.uncertainSuggestions : [])
      .slice(0, 20)
      .map((s) => String(s || '').slice(0, 400)),
    missingQuestions: (Array.isArray(item.missingQuestions) ? item.missingQuestions : [])
      .slice(0, 15)
      .map((s) => String(s || '').slice(0, 400)),
    selectedMarketplaces: selectedMarketplaces.length > 0 ? selectedMarketplaces : ['ebay'],
    reviewedRevisionId: String(item.reviewedRevisionId || '').slice(0, 128),
    materialRevisionHash: String(item.materialRevisionHash || '').slice(0, 128),
    reviewedHash: String(item.reviewedHash || '').slice(0, 128),
    soldAt: String(item.soldAt || '').slice(0, 64),
  };
}

const itemSaveQueues = new Map<string, Promise<void>>();

export async function saveItemDraft(
  uid: string,
  item: SellerItem,
  _isNewHint?: boolean,
): Promise<void> {
  const path = `users/${uid}/items/${item.id}`;
  const prev = itemSaveQueues.get(path) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      let opType = OperationType.WRITE;
      try {
        const ref = doc(db, 'users', uid, 'items', item.id);
        const existingSnap = await getDoc(ref);
        const payload = sanitizeItemPayload(uid, item);
        if (!existingSnap.exists()) {
          opType = OperationType.CREATE;
          await setDoc(ref, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          opType = OperationType.UPDATE;
          const { ownerId: _o, soldAt: _s, quantity: _q, ...editableFields } = payload;
          await updateDoc(ref, {
            ...editableFields,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, opType, path);
      }
    });

  itemSaveQueues.set(path, next);
  try {
    await next;
  } finally {
    if (itemSaveQueues.get(path) === next) {
      itemSaveQueues.delete(path);
    }
  }
}

export async function saveReviewedRevision(
  uid: string,
  item: SellerItem,
  revisionId: string,
  revisionHash: string,
): Promise<void> {
  const path = `users/${uid}/items/${item.id}/revisions/${revisionId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'items', item.id, 'revisions', revisionId), {
      ownerId: uid,
      itemId: item.id,
      title: item.title.slice(0, 120),
      description: item.description.slice(0, 4000),
      condition: item.condition,
      priceGbp: Number(item.priceGbp) || 0,
      knownDefects: item.knownDefects.slice(0, 1000),
      selectedMarketplaces: item.selectedMarketplaces.slice(0, 6),
      instructionVersionUsed: Math.round(item.instructionVersionUsed || 1),
      revisionHash: revisionHash.slice(0, 128),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function upsertMarketplaceListing(
  uid: string,
  listing: MarketplaceListing,
): Promise<void> {
  const path = `users/${uid}/items/${listing.itemId}/listings/${listing.id}`;
  try {
    const ref = doc(db, 'users', uid, 'items', listing.itemId, 'listings', listing.id);
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        itemId: listing.itemId,
        marketplace: listing.marketplace,
        mode: listing.mode,
        status: listing.status,
        externalListingId: listing.externalListingId.slice(0, 128),
        listingUrl: listing.listingUrl.slice(0, 500),
        verificationSource: listing.verificationSource,
        accountIdentity: listing.accountIdentity.slice(0, 160),
        priceGbp: Math.max(0, Math.min(100000, Number(listing.priceGbp) || 0)),
        operationId: listing.operationId.slice(0, 128),
        lastError: listing.lastError.slice(0, 500),
        lastCheckedAt: listing.lastCheckedAt.slice(0, 64),
        publishedAt: listing.publishedAt.slice(0, 64),
        endedAt: listing.endedAt.slice(0, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        mode: listing.mode,
        status: listing.status,
        externalListingId: listing.externalListingId.slice(0, 128),
        listingUrl: listing.listingUrl.slice(0, 500),
        verificationSource: listing.verificationSource,
        accountIdentity: listing.accountIdentity.slice(0, 160),
        priceGbp: Math.max(0, Math.min(100000, Number(listing.priceGbp) || 0)),
        operationId: listing.operationId.slice(0, 128),
        lastError: listing.lastError.slice(0, 500),
        lastCheckedAt: listing.lastCheckedAt.slice(0, 64),
        publishedAt: listing.publishedAt.slice(0, 64),
        endedAt: listing.endedAt.slice(0, 64),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markItemSoldInFirestore(
  uid: string,
  itemId: string,
  soldAtIso: string,
): Promise<void> {
  const path = `users/${uid}/items/${itemId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'items', itemId), {
      status: 'sold',
      soldAt: soldAtIso.slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveItemInFirestore(uid: string, itemId: string): Promise<void> {
  const path = `users/${uid}/items/${itemId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'items', itemId), {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDraftItemInFirestore(uid: string, itemId: string): Promise<void> {
  const path = `users/${uid}/items/${itemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'items', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAllUserFirestoreData(uid: string): Promise<void> {
  // 1. Delete all items and their subcollections (listings + revisions) owned by this profile
  const itemsSnap = await getDocs(
    query(collection(db, 'users', uid, 'items'), where('ownerId', '==', uid)),
  );
  for (const itemDoc of itemsSnap.docs) {
    const listingsSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'items', itemDoc.id, 'listings'),
        where('ownerId', '==', uid),
      ),
    );
    await Promise.all(listingsSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));

    const revisionsSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'items', itemDoc.id, 'revisions'),
        where('ownerId', '==', uid),
      ),
    );
    await Promise.all(revisionsSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));

    await deleteDoc(itemDoc.ref).catch(() => {});
  }

  // 2. Delete instruction version history
  const versionsSnap = await getDocs(
    query(collection(db, 'users', uid, 'instructionVersions'), where('ownerId', '==', uid)),
  );
  await Promise.all(versionsSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));

  // 3. Delete current instructions & seller settings
  await deleteDoc(doc(db, 'users', uid, 'instructions', 'current')).catch(() => {});
  await deleteDoc(doc(db, 'users', uid, 'settings', 'profile')).catch(() => {});
}

