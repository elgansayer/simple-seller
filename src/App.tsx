import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { LogOut, Moon, ShieldCheck, Sun } from 'lucide-react';
import {
  BackgroundJob,
  countActiveJobs,
  removeFinishedJobs,
  upsertBackgroundJob,
} from './domain/backgroundQueue';
import { sanitizeEbayHtml } from './domain/htmlSanitizer';
import {
  computeMaterialRevisionHash,
  reconcileItemStatus,
} from './domain/listingLogic';
import {
  DEFAULT_LISTING_INSTRUCTIONS,
  DEFAULT_SELLER_SETTINGS,
  EbayConnectionStatus,
  GeneratedDraftProposal,
  ListingInstructionState,
  ListingInstructionVersion,
  MARKETPLACE_META,
  MarketplaceId,
  MarketplaceListing,
  SellerItem,
  SellerSettings,
} from './domain/types';
import {
  auth,
  completePendingRedirectSignIn,
  getAuthHeader,
  signInWithGoogleRedirectFallback,
  signInWithGoogleSmart,
  signOutSeller,
} from './lib/firebase';
import {
  clearGeneratedPacksForUser,
  loadGeneratedPack,
  saveGeneratedPack,
} from './lib/generatedPackCache';
import { urlToBase64Jpeg } from './lib/imageProcessor';
import {
  archiveItemInFirestore,
  deleteAllUserFirestoreData,
  deleteDraftItemInFirestore,
  loadItemsWithListings,
  loadListingInstructions,
  loadSellerSettings,
  markItemSoldInFirestore,
  saveItemDraft,
  saveListingInstructions,
  saveReviewedRevision,
  saveSellerSettings,
  upsertMarketplaceListing,
} from './lib/firestoreRepo';
import { playPublishSuccessChime } from './lib/publishSound';
import { resilientFetch } from './lib/resilientFetch';
import {
  applyThemeToDocument,
  clearUserPreferences,
  loadUserPreferences,
  saveUserPreferences,
  UserPreferences,
} from './lib/userPreferences';
import { BackgroundQueueBar } from './components/BackgroundQueueBar';
import { MyItemsView } from './components/MyItemsView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SellItemFlow } from './components/SellItemFlow';
import { SettingsView } from './components/SettingsView';

type PrimaryDestination = 'sell' | 'items' | 'settings';

interface ServerJobDto extends BackgroundJob {
  externalListingId?: string;
  operationId?: string;
  accountIdentity?: string;
  proposal?: GeneratedDraftProposal;
  filledItem?: SellerItem;
}

function createBlankDraft(ownerId: string, settings: SellerSettings, instructionVersion: number): SellerItem {
  const now = new Date().toISOString();
  const item: SellerItem = {
    id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ownerId,
    status: 'draft',
    title: '',
    description: '',
    condition: 'unset',
    knownDefects: '',
    priceGbp: 0,
    priceConfirmed: false,
    conditionConfirmed: false,
    category: '',
    ebayCategoryId: '11700',
    quantity: 1,
    sellerNotes: '',
    itemOnlyInstructions: '',
    instructionVersionUsed: instructionVersion,
    postageType: settings.defaultPostageType,
    postageCostGbp: settings.defaultPostageCostGbp,
    postageService: settings.defaultPostageService,
    locationTown: settings.locationTown,
    postcodeArea: settings.postcodeArea,
    returnsAccepted: settings.defaultReturnsAccepted,
    smokeFreeHome: settings.smokeFreeHome,
    petFreeHome: settings.petFreeHome,
    photos: [],
    observedFacts: [],
    uncertainSuggestions: [],
    missingQuestions: [],
    selectedMarketplaces: ['ebay'],
    reviewedRevisionId: '',
    materialRevisionHash: '',
    reviewedHash: '',
    soldAt: '',
    createdAt: now,
    updatedAt: now,
  };
  item.materialRevisionHash = computeMaterialRevisionHash(item);
  return item;
}

const DEFAULT_EBAY_STATUS: EbayConnectionStatus = {
  configured: false,
  environment: 'sandbox',
  connected: false,
  accountIdentity: '',
  connectedAt: '',
  needsReconnect: false,
  message: 'Checking eBay setup…',
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState('');
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const [destination, setDestination] = useState<PrimaryDestination>('sell');
  const [loadingData, setLoadingData] = useState(false);

  const [settings, setSettings] = useState<SellerSettings>({
    ...DEFAULT_SELLER_SETTINGS,
    ownerId: '',
  });
  const [instructions, setInstructions] = useState<ListingInstructionState>({
    ownerId: '',
    text: DEFAULT_LISTING_INSTRUCTIONS,
    versionNumber: 1,
  });
  const [instructionVersions, setInstructionVersions] = useState<ListingInstructionVersion[]>([]);
  const [items, setItems] = useState<SellerItem[]>([]);
  const [listingsByItem, setListingsByItem] = useState<Record<string, MarketplaceListing[]>>({});
  const [activeDraft, setActiveDraft] = useState<SellerItem>(() =>
    createBlankDraft('', { ...DEFAULT_SELLER_SETTINGS, ownerId: '' }, 1),
  );
  const [persistedItemIds, setPersistedItemIds] = useState<Set<string>>(() => new Set());
  const [ebayStatus, setEbayStatus] = useState<EbayConnectionStatus>(DEFAULT_EBAY_STATUS);

  const [userPrefs, setUserPrefs] = useState<UserPreferences>(() => loadUserPreferences(null));
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    applyThemeToDocument(loadUserPreferences(null).theme),
  );
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJob[]>([]);
  const [liveCelebration, setLiveCelebration] = useState<{ itemId: string; key: number }>({
    itemId: '',
    key: 0,
  });

  // Live refs so concurrent background workers never read stale closures
  const activeProfileUidRef = useRef<string | null>(null);
  const activeDraftRef = useRef<SellerItem>(activeDraft);
  activeDraftRef.current = activeDraft;
  const userPrefsRef = useRef<UserPreferences>(userPrefs);
  userPrefsRef.current = userPrefs;
  const settingsRef = useRef<SellerSettings>(settings);
  settingsRef.current = settings;
  const instructionsRef = useRef<ListingInstructionState>(instructions);
  instructionsRef.current = instructions;
  const ebayStatusRef = useRef<EbayConnectionStatus>(ebayStatus);
  ebayStatusRef.current = ebayStatus;
  const itemsRef = useRef<SellerItem[]>(items);
  itemsRef.current = items;
  const listingsByItemRef = useRef<Record<string, MarketplaceListing[]>>(listingsByItem);
  listingsByItemRef.current = listingsByItem;
  const backgroundJobsRef = useRef<BackgroundJob[]>(backgroundJobs);
  backgroundJobsRef.current = backgroundJobs;
  const syncedServerJobSigRef = useRef<Map<string, string>>(new Map());
  const celebratedLiveItemsRef = useRef<Set<string>>(new Set());

  const resetProfileMemoryState = useCallback((nextUid: string | null) => {
    const cleanUid = nextUid || '';
    const blankSettings: SellerSettings = { ...DEFAULT_SELLER_SETTINGS, ownerId: cleanUid };
    setSettings(blankSettings);
    setInstructions({
      ownerId: cleanUid,
      text: DEFAULT_LISTING_INSTRUCTIONS,
      versionNumber: 1,
    });
    setInstructionVersions([]);
    setItems([]);
    setListingsByItem({});
    setActiveDraft(createBlankDraft(cleanUid, blankSettings, 1));
    setPersistedItemIds(new Set());
    setEbayStatus(DEFAULT_EBAY_STATUS);
    setBackgroundJobs([]);
    backgroundJobsRef.current = [];
    syncedServerJobSigRef.current = new Map();
    celebratedLiveItemsRef.current = new Set();
    setLiveCelebration({ itemId: '', key: 0 });
  }, []);

  const updateUserPrefs = useCallback((patch: Partial<UserPreferences>) => {
    const activeUid = activeProfileUidRef.current;
    setUserPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveUserPreferences(next, activeUid);
      if (patch.theme !== undefined) {
        setEffectiveTheme(applyThemeToDocument(next.theme));
      }
      return next;
    });
  }, []);

  // Sync theme with OS when preference is 'system'
  useEffect(() => {
    setEffectiveTheme(applyThemeToDocument(userPrefs.theme));
    if (userPrefs.theme !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      setEffectiveTheme(applyThemeToDocument('system'));
    };
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, [userPrefs.theme]);

  const handleQuickToggleTheme = () => {
    const nextTheme = effectiveTheme === 'dark' ? 'light' : 'dark';
    updateUserPrefs({ theme: nextTheme });
  };

  const refreshCapabilities = useCallback(async () => {
    try {
      const headers = auth.currentUser ? await getAuthHeader() : {};
      const resp = await fetch('/api/capabilities', { headers });
      if (resp.ok) {
        const data = (await resp.json()) as { ebay?: EbayConnectionStatus };
        if (data.ebay) setEbayStatus(data.ebay);
      }
    } catch {
      // Keep calm fallback status
    }
  }, []);

  // Auth lifecycle with strict per-profile isolation on sign-in, sign-out, or profile switch
  useEffect(() => {
    void completePendingRedirectSignIn();
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      const nextUid = fbUser?.uid ?? null;
      if (activeProfileUidRef.current !== nextUid) {
        activeProfileUidRef.current = nextUid;
        resetProfileMemoryState(nextUid);
        const profilePrefs = loadUserPreferences(nextUid);
        setUserPrefs(profilePrefs);
        setEffectiveTheme(applyThemeToDocument(profilePrefs.theme));
      }
      setUser(fbUser);
      setAuthReady(true);
    });
    return unsub;
  }, [resetProfileMemoryState]);

  // Load Firestore user data when signed in
  useEffect(() => {
    if (!authReady) return;
    void refreshCapabilities();

    if (!user) return;
    let cancelled = false;
    setLoadingData(true);
    (async () => {
      try {
        const [loadedSettings, loadedInstr, loadedInventory] = await Promise.all([
          loadSellerSettings(user.uid),
          loadListingInstructions(user.uid),
          loadItemsWithListings(user.uid),
        ]);
        if (cancelled || activeProfileUidRef.current !== user.uid) return;
        setSettings(loadedSettings);
        setInstructions(loadedInstr.current);
        setInstructionVersions(loadedInstr.versions);
        setItems(loadedInventory.items);
        setListingsByItem(loadedInventory.listingsByItem);
        setPersistedItemIds(new Set(loadedInventory.items.map((i) => i.id)));

        const latestDraft = loadedInventory.items.find((i) => i.status === 'draft');
        setActiveDraft(
          latestDraft ??
            createBlankDraft(user.uid, loadedSettings, loadedInstr.current.versionNumber),
        );
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, refreshCapabilities]);

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setPopupBlocked(false);
    setSigningIn(true);
    try {
      const res = await signInWithGoogleSmart();
      if (res.popupBlocked) {
        setPopupBlocked(true);
        setAuthError(res.error || 'Pop-up window was blocked.');
      } else if (res.error) {
        setAuthError(res.error);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    resetProfileMemoryState(null);
    activeProfileUidRef.current = null;
    if (user) {
      await signOutSeller();
    }
    const signedOutPrefs = loadUserPreferences(null);
    setUserPrefs(signedOutPrefs);
    setEffectiveTheme(applyThemeToDocument(signedOutPrefs.theme));
    setDestination('sell');
  };

  const handleDeleteAccountData = async () => {
    if (!user) return;
    const uid = user.uid;

    const headers = await getAuthHeader();
    const resp = await resilientFetch('/api/account/delete-data', {
      method: 'POST',
      credentials: 'include',
      headers,
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Could not remove server data right now. Please try again.');
    }

    await deleteAllUserFirestoreData(uid);
    clearGeneratedPacksForUser(uid);
    clearUserPreferences(uid);

    resetProfileMemoryState(null);
    activeProfileUidRef.current = null;
    await signOutSeller();
    const signedOutPrefs = loadUserPreferences(null);
    setUserPrefs(signedOutPrefs);
    setEffectiveTheme(applyThemeToDocument(signedOutPrefs.theme));
    setDestination('sell');
  };

  const handleSaveSettings = async (next: SellerSettings) => {
    if (!user) return;
    setSettings(next);
    await saveSellerSettings(user.uid, next);
  };

  const handleSaveGlobalInstructions = async (newText: string, note: string) => {
    if (!user) return;
    const nextVersion = instructions.versionNumber + 1;
    const now = new Date().toISOString();
    const nextState: ListingInstructionState = {
      ownerId: user.uid,
      text: newText,
      versionNumber: nextVersion,
      updatedAt: now,
    };
    const newVersionRow: ListingInstructionVersion = {
      id: `v_${nextVersion}_${Date.now()}`,
      ownerId: user.uid,
      text: newText,
      versionNumber: nextVersion,
      note,
      createdAt: now,
    };
    const nextVersions = [newVersionRow, ...instructionVersions].slice(0, 20);

    setInstructions(nextState);
    setInstructionVersions(nextVersions);
    await saveListingInstructions(user.uid, newText, nextVersion, note);
  };

  const handleUpdateDraft = async (updated: SellerItem, persistImmediately = false) => {
    // Only replace activeDraft if this update belongs to the currently open item
    // (protects the user when a background job finishes for another item)
    setActiveDraft((current) => (current.id === updated.id ? updated : current));

    setItems((prevItems) => {
      const existsInList = prevItems.some((i) => i.id === updated.id);
      const shouldIncludeInList =
        existsInList ||
        persistImmediately ||
        updated.photos.length > 0 ||
        updated.title.trim().length > 0;

      if (!shouldIncludeInList) return prevItems;
      return existsInList
        ? prevItems.map((i) => (i.id === updated.id ? updated : i))
        : [updated, ...prevItems];
    });

    if (user && persistImmediately) {
      await saveItemDraft(user.uid, updated);
      setPersistedItemIds((prev) => {
        if (prev.has(updated.id)) return prev;
        const next = new Set(prev);
        next.add(updated.id);
        return next;
      });
    }
  };

  const upsertLocalListing = (listing: MarketplaceListing) => {
    setListingsByItem((prev) => {
      const current = prev[listing.itemId] ?? [];
      const exists = current.some((l) => l.id === listing.id);
      const nextForItem = exists
        ? current.map((l) => (l.id === listing.id ? listing : l))
        : [...current, listing];
      return { ...prev, [listing.itemId]: nextForItem };
    });
  };

  // Auto-recover if an eBay listing succeeded on the server while the UI showed a stale failed/reconciling status
  useEffect(() => {
    if (!user || !activeDraft.id) return;
    const currentEbay = (listingsByItem[activeDraft.id] ?? []).find(
      (l) => l.marketplace === 'ebay',
    );
    if (currentEbay?.status === 'live') return;

    let cancelled = false;
    (async () => {
      try {
        const headers = await getAuthHeader();
        const resp = await fetch(
          `/api/publish/by-item/${encodeURIComponent(activeDraft.id)}`,
          { headers },
        );
        if (!resp.ok || cancelled) return;
        const data = (await resp.json().catch(() => ({}))) as {
          operation?: {
            operationId: string;
            status: string;
            externalListingId: string;
            listingUrl: string;
            accountIdentity: string;
            updatedAt: string;
          } | null;
        };
        const op = data.operation;
        if (!op || op.status !== 'succeeded' || !op.externalListingId || cancelled) return;

        const now = new Date().toISOString();
        const recovered: MarketplaceListing = {
          id: 'ebay',
          ownerId: user.uid,
          itemId: activeDraft.id,
          marketplace: 'ebay',
          mode: 'direct',
          status: 'live',
          externalListingId: op.externalListingId,
          listingUrl: op.listingUrl,
          verificationSource: 'provider_verified',
          accountIdentity: op.accountIdentity || ebayStatus.accountIdentity,
          priceGbp: activeDraft.priceGbp,
          operationId: op.operationId,
          lastError: '',
          lastCheckedAt: now,
          publishedAt: op.updatedAt || now,
          endedAt: '',
          createdAt: currentEbay?.createdAt || now,
          updatedAt: now,
        };
        upsertLocalListing(recovered);
        try {
          await upsertMarketplaceListing(user.uid, recovered);
        } catch {
          // Local state already reflects the verified eBay listing
        }
      } catch {
        // Non-blocking background sync
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, activeDraft.id]);

  const handlePublishDraft = async (item: SellerItem) => {
    if (!user) return { outcomes: [] };
    const ownerId = user.uid;
    const now = new Date().toISOString();

    if (user) {
      await saveItemDraft(user.uid, item);
      setPersistedItemIds((prev) => {
        if (prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
      await saveReviewedRevision(
        user.uid,
        item,
        item.reviewedRevisionId || `rev_${Date.now()}`,
        item.reviewedHash || item.materialRevisionHash,
      );
    }

    const outcomes: Array<{
      marketplace: MarketplaceId;
      status: string;
      message: string;
      listingUrl?: string;
      externalListingId?: string;
    }> = [];

    const existingForItem = listingsByItemRef.current[item.id] ?? [];
    const updatedListings: MarketplaceListing[] = [...existingForItem];

    for (const marketplace of item.selectedMarketplaces) {
      const prevListing = existingForItem.find((l) => l.marketplace === marketplace);
      // Never repost an already-live destination when retrying another destination
      if (prevListing && prevListing.status === 'live') {
        outcomes.push({
          marketplace,
          status: 'live',
          message: `Already live on ${MARKETPLACE_META[marketplace].name} — left unchanged.`,
          listingUrl: prevListing.listingUrl,
          externalListingId: prevListing.externalListingId,
        });
        continue;
      }

      if (marketplace === 'ebay' && ebayStatus.configured && ebayStatus.connected) {
        const headers = await getAuthHeader();
        const cachedPack = loadGeneratedPack(ownerId, item.id);
        const ebayDescriptionHtml = cachedPack?.ebayHtml?.htmlBody
          ? sanitizeEbayHtml(cachedPack.ebayHtml.htmlBody)
          : undefined;

        type PublishApiOperation = {
          operationId: string;
          status: string;
          externalListingId: string;
          listingUrl: string;
          accountIdentity: string;
          lastError: string;
        };

        let op: PublishApiOperation | undefined;
        let apiError = '';
        let needsReconnect = false;

        try {
          const resp = await resilientFetch('/api/publish', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ item, marketplace: 'ebay', ebayDescriptionHtml }),
          });
          const data = (await resp.json().catch(() => ({}))) as {
            operation?: PublishApiOperation;
            needsReconnect?: boolean;
            error?: string;
          };
          op = data.operation;
          needsReconnect = Boolean(data.needsReconnect);
          apiError = data.error || '';

          // If a duplicate click returned an in-flight operation, wait for it to finish cleanly
          if (op && (op.status === 'queued' || op.status === 'running')) {
            for (let poll = 0; poll < 16; poll += 1) {
              await new Promise((resolve) => window.setTimeout(resolve, 1200));
              const pollResp = await resilientFetch(
                `/api/publish/${encodeURIComponent(op.operationId)}`,
                { headers },
                { maxRetries: 2 },
              );
              if (!pollResp.ok) break;
              const pollData = (await pollResp.json().catch(() => ({}))) as {
                operation?: PublishApiOperation;
              };
              if (pollData.operation) {
                op = pollData.operation;
                if (op.status !== 'queued' && op.status !== 'running') {
                  break;
                }
              }
            }
          }

          if (!resp.ok && !apiError && !op?.lastError) {
            apiError = `Server returned HTTP ${resp.status} while posting to eBay. Please try again.`;
          }
        } catch (err) {
          // If the phone interrupted the fetch mid-post (e.g., opened Camera), check if the server actually succeeded!
          try {
            const checkResp = await resilientFetch(
              `/api/publish/by-item/${encodeURIComponent(item.id)}`,
              { headers },
              { maxRetries: 2 },
            );
            if (checkResp.ok) {
              const checkData = (await checkResp.json().catch(() => ({}))) as {
                operation?: PublishApiOperation | null;
              };
              if (checkData.operation) {
                op = checkData.operation;
              }
            }
          } catch {
            // Keep graceful message below
          }
          if (!op) {
            apiError =
              err instanceof Error
                ? `Connection interrupted while posting (${err.message}). Tap Retry to check or post again.`
                : 'Connection interrupted while posting to eBay. Tap Retry to try again.';
          }
        }

        let nextListingStatus: MarketplaceListing['status'] = 'failed';
        if (op?.status === 'succeeded') nextListingStatus = 'live';
        else if (
          op?.status === 'reconciling_unknown' ||
          op?.status === 'running' ||
          op?.status === 'queued'
        ) {
          nextListingStatus = 'reconciling';
        } else if (needsReconnect) {
          nextListingStatus = 'needs_reconnect';
        }

        const resolvedError =
          nextListingStatus === 'live'
            ? ''
            : op?.lastError ||
              apiError ||
              (nextListingStatus === 'reconciling'
                ? 'Still checking whether eBay finished posting — click Try again in a moment.'
                : 'eBay did not return a reason for the failure. Please try again.');

        const listingRecord: MarketplaceListing = {
          id: 'ebay',
          ownerId,
          itemId: item.id,
          marketplace: 'ebay',
          mode: 'direct',
          status: nextListingStatus,
          externalListingId: op?.externalListingId || '',
          listingUrl: op?.listingUrl || '',
          verificationSource: nextListingStatus === 'live' ? 'provider_verified' : 'none',
          accountIdentity: op?.accountIdentity || ebayStatus.accountIdentity,
          priceGbp: item.priceGbp,
          operationId: op?.operationId || '',
          lastError: resolvedError,
          lastCheckedAt: now,
          publishedAt: nextListingStatus === 'live' ? now : '',
          endedAt: '',
          createdAt: prevListing?.createdAt || now,
          updatedAt: now,
        };

        const idx = updatedListings.findIndex((l) => l.id === 'ebay');
        if (idx >= 0) updatedListings[idx] = listingRecord;
        else updatedListings.push(listingRecord);
        upsertLocalListing(listingRecord);

        try {
          await upsertMarketplaceListing(user.uid, listingRecord);
        } catch (firestoreErr) {
          console.error('Could not save eBay listing status to Firestore:', firestoreErr);
        }

        outcomes.push({
          marketplace: 'ebay',
          status: nextListingStatus,
          message:
            nextListingStatus === 'live'
              ? 'Posted directly to eBay UK! Open your listing to view or revise it anytime.'
              : nextListingStatus === 'reconciling'
                ? 'Checking whether it posted to eBay before retrying.'
                : listingRecord.lastError || 'Could not post to eBay right now.',
          listingUrl: listingRecord.listingUrl,
          externalListingId: listingRecord.externalListingId,
        });
      } else {
        // Assisted destination (Vinted, Depop, Facebook, Gumtree, or eBay before direct setup)
        const listingRecord: MarketplaceListing = {
          id: marketplace,
          ownerId,
          itemId: item.id,
          marketplace,
          mode: 'assisted',
          status: 'assisted_ready',
          externalListingId: prevListing?.externalListingId || '',
          listingUrl: prevListing?.listingUrl || '',
          verificationSource: 'none',
          accountIdentity: '',
          priceGbp: item.priceGbp,
          operationId: '',
          lastError: '',
          lastCheckedAt: '',
          publishedAt: '',
          endedAt: '',
          createdAt: prevListing?.createdAt || now,
          updatedAt: now,
        };
        if (user) {
          await upsertMarketplaceListing(user.uid, listingRecord);
        }
        const idx = updatedListings.findIndex((l) => l.id === marketplace);
        if (idx >= 0) updatedListings[idx] = listingRecord;
        else updatedListings.push(listingRecord);
        upsertLocalListing(listingRecord);

        outcomes.push({
          marketplace,
          status: 'assisted_ready',
          message: `Prepared wording and photos for ${MARKETPLACE_META[marketplace].name} below.`,
        });
      }
    }

    const nextItemStatus = reconcileItemStatus(item, updatedListings);
    const updatedItem: SellerItem = { ...item, status: nextItemStatus, updatedAt: now };
    await handleUpdateDraft(updatedItem, true);

    const newlyLiveEbay = outcomes.some(
      (o) =>
        o.marketplace === 'ebay' &&
        o.status === 'live' &&
        !existingForItem.some((l) => l.marketplace === 'ebay' && l.status === 'live'),
    );
    if (newlyLiveEbay) {
      setLiveCelebration((prev) => ({ itemId: item.id, key: prev.key + 1 }));
      if (userPrefsRef.current.publishSoundEnabled) {
        void playPublishSuccessChime();
      }
    }

    return { outcomes };
  };

  const updateJobState = useCallback((job: BackgroundJob) => {
    setBackgroundJobs((prev) => {
      const next = upsertBackgroundJob(prev, job);
      backgroundJobsRef.current = next;
      return next;
    });
  }, []);

  const syncServerJobs = useCallback(async () => {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;

    try {
      const headers = await getAuthHeader();
      const resp = await fetch('/api/jobs', { headers });
      if (!resp.ok) return;
      const data = (await resp.json().catch(() => ({}))) as { jobs?: ServerJobDto[] };
      const serverJobs = Array.isArray(data.jobs) ? data.jobs : [];

      setBackgroundJobs((prev) => {
        const serverIds = new Set(serverJobs.map((j) => j.itemId));
        // Keep any purely local failed enqueue attempts that never reached the server
        const localOnlyFailed = prev.filter(
          (j) => !serverIds.has(j.itemId) && j.stage === 'failed',
        );
        const mappedServer: BackgroundJob[] = serverJobs.map((j) => ({
          itemId: j.itemId,
          label: j.label,
          thumbnailUrl: j.thumbnailUrl,
          stage: j.stage,
          autoPublish: j.autoPublish,
          message: j.message,
          listingUrl: j.listingUrl,
          startedAt: j.startedAt,
          updatedAt: j.updatedAt,
        }));
        const merged = [...mappedServer, ...localOnlyFailed].sort((a, b) =>
          b.startedAt.localeCompare(a.startedAt),
        );
        backgroundJobsRef.current = merged;
        return merged;
      });

      // Persist newly finished or live items from the server into local cache + Firestore
      for (const sJob of serverJobs) {
        const sig = `${sJob.stage}:${sJob.updatedAt}:${sJob.listingUrl || ''}`;
        if (syncedServerJobSigRef.current.get(sJob.itemId) === sig) continue;

        if (sJob.proposal) {
          saveGeneratedPack(uid, sJob.itemId, sJob.proposal);
        }

        if (
          (sJob.stage === 'ready' || sJob.stage === 'live' || sJob.stage === 'failed') &&
          sJob.filledItem
        ) {
          const itemToSave: SellerItem = {
            ...sJob.filledItem,
            materialRevisionHash: computeMaterialRevisionHash(sJob.filledItem),
            status: sJob.stage === 'live' ? 'listed' : sJob.filledItem.status,
          };
          syncedServerJobSigRef.current.set(sJob.itemId, sig);
          void handleUpdateDraft(itemToSave, true).catch(() => {});
        } else {
          syncedServerJobSigRef.current.set(sJob.itemId, sig);
        }

        if (sJob.stage === 'live' && sJob.listingUrl) {
          const now = new Date().toISOString();
          const prevEbay = (listingsByItemRef.current[sJob.itemId] ?? []).find(
            (l) => l.marketplace === 'ebay',
          );
          const liveListing: MarketplaceListing = {
            id: 'ebay',
            ownerId: uid,
            itemId: sJob.itemId,
            marketplace: 'ebay',
            mode: 'direct',
            status: 'live',
            externalListingId: sJob.externalListingId || prevEbay?.externalListingId || '',
            listingUrl: sJob.listingUrl,
            verificationSource: 'provider_verified',
            accountIdentity: sJob.accountIdentity || ebayStatusRef.current.accountIdentity,
            priceGbp: sJob.filledItem?.priceGbp || prevEbay?.priceGbp || 0,
            operationId: sJob.operationId || prevEbay?.operationId || '',
            lastError: '',
            lastCheckedAt: now,
            publishedAt: prevEbay?.publishedAt || now,
            endedAt: '',
            createdAt: prevEbay?.createdAt || now,
            updatedAt: now,
          };
          upsertLocalListing(liveListing);
          void upsertMarketplaceListing(uid, liveListing).catch(() => {});

          if (!celebratedLiveItemsRef.current.has(sJob.itemId)) {
            celebratedLiveItemsRef.current.add(sJob.itemId);
            setLiveCelebration((prev) => ({ itemId: sJob.itemId, key: prev.key + 1 }));
            if (userPrefsRef.current.publishSoundEnabled) {
              void playPublishSuccessChime();
            }
          }
        }
      }
    } catch {
      // Quietly ignore transient offline polling blips; next poll or visibilitychange will catch up
    }
  }, []);

  // Initial sync on sign-in + immediate resync whenever user returns from Camera/Gallery or regains signal
  useEffect(() => {
    if (!user) return;
    void syncServerJobs();

    const handleResume = () => {
      if (document.visibilityState !== 'hidden') {
        void syncServerJobs();
      }
    };
    window.addEventListener('online', handleResume);
    document.addEventListener('visibilitychange', handleResume);
    return () => {
      window.removeEventListener('online', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [user, syncServerJobs]);

  const activeBackgroundCount = countActiveJobs(backgroundJobs);

  // Poll server gently while items are working on the server
  useEffect(() => {
    if (!user || activeBackgroundCount === 0) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void syncServerJobs();
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [user, activeBackgroundCount, syncServerJobs]);

  // Politely keep the phone screen awake while active server jobs are running
  useEffect(() => {
    if (activeBackgroundCount === 0) return;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) return;
    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;

    const acquire = () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      void nav.wakeLock
        ?.request('screen')
        .then((s) => {
          if (cancelled) {
            void s.release().catch(() => {});
          } else {
            sentinel = s;
          }
        })
        .catch(() => {});
    };

    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', acquire);
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, [activeBackgroundCount]);

  const handleEnqueueBackgroundItem = async (
    draftToQueue: SellerItem,
    options: { autoPublish: boolean; startFreshNext?: boolean; clarifyingAnswers?: string },
  ) => {
    if (!user || draftToQueue.photos.length === 0) return;

    const now = new Date().toISOString();
    const label =
      draftToQueue.title.trim() ||
      `Item (${draftToQueue.photos.length} ${draftToQueue.photos.length === 1 ? 'photo' : 'photos'})`;

    // Show immediately in the queue bar and open a blank next item right away for 0ms feel
    updateJobState({
      itemId: draftToQueue.id,
      label,
      thumbnailUrl: draftToQueue.photos[0]?.url || '',
      stage: 'queued',
      autoPublish: options.autoPublish,
      message: options.autoPublish
        ? 'Queued on server · Auto-post to eBay UK'
        : 'Queued on server · Writing listing…',
      startedAt: now,
      updatedAt: now,
    });

    if (options.startFreshNext) {
      setActiveDraft(createBlankDraft(user.uid, settings, instructions.versionNumber));
      setDestination('sell');
    }

    // Persist draft to Firestore & send lightweight enqueue request to server with automatic retries
    void handleUpdateDraft(draftToQueue, true).catch(() => {});

    try {
      const headers = await getAuthHeader();
      const serverPhotoIds = draftToQueue.photos
        .filter((p) => p.id.startsWith('ph_'))
        .map((p) => p.id);

      const inlinePhotos: Array<{ mimeType: string; base64Data: string }> = [];
      if (serverPhotoIds.length === 0) {
        for (const photo of draftToQueue.photos.slice(0, 4)) {
          if (photo.url.startsWith('data:image/')) {
            const [prefix, b64] = photo.url.split(',');
            const mimeMatch = /^data:(image\/[a-z]+);base64$/i.exec(prefix || '');
            if (b64 && mimeMatch) {
              inlinePhotos.push({ mimeType: mimeMatch[1], base64Data: b64 });
            }
          } else {
            const converted = await urlToBase64Jpeg(photo.url);
            inlinePhotos.push(converted);
          }
        }
      }

      const resp = await resilientFetch('/api/jobs/enqueue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          item: draftToQueue,
          autoPublish: options.autoPublish,
          listingInstructions: instructionsRef.current.text,
          instructionVersion: instructionsRef.current.versionNumber,
          sellerDefaults: settingsRef.current,
          clarifyingAnswers: options.clarifyingAnswers || '',
          inlinePhotos,
        }),
      });

      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not queue this item right now.');
      }

      void syncServerJobs();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Network interrupted before queueing. Tap Retry to send it again.';
      updateJobState({
        itemId: draftToQueue.id,
        label,
        thumbnailUrl: draftToQueue.photos[0]?.url || '',
        stage: 'failed',
        autoPublish: options.autoPublish,
        message: msg,
        startedAt: now,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const handleRetryBackgroundJob = async (itemId: string) => {
    if (!user) return;
    const existingJob = backgroundJobsRef.current.find((j) => j.itemId === itemId);
    const now = new Date().toISOString();

    if (existingJob) {
      updateJobState({
        ...existingJob,
        stage: 'queued',
        message: 'Retrying on server…',
        updatedAt: now,
      });
    }

    try {
      const headers = await getAuthHeader();
      const resp = await resilientFetch(`/api/jobs/${encodeURIComponent(itemId)}/retry`, {
        method: 'POST',
        headers,
      });

      if (resp.status === 404) {
        // Job wasn't on server (e.g., initial enqueue dropped or server restarted) — re-enqueue full item
        const foundItem =
          itemsRef.current.find((i) => i.id === itemId) ??
          (activeDraftRef.current.id === itemId ? activeDraftRef.current : null);
        if (foundItem && foundItem.photos.length > 0) {
          await handleEnqueueBackgroundItem(foundItem, {
            autoPublish: existingJob?.autoPublish ?? userPrefsRef.current.autoPublishToEbay,
            startFreshNext: false,
          });
          return;
        }
      }

      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Could not retry right now.');
      }

      void syncServerJobs();
    } catch (err) {
      if (existingJob) {
        updateJobState({
          ...existingJob,
          stage: 'failed',
          message: err instanceof Error ? err.message : 'Could not retry right now.',
          updatedAt: new Date().toISOString(),
        });
      }
    }
  };

  const handleRetryAllFailedJobs = () => {
    const failedIds = backgroundJobsRef.current
      .filter((j) => j.stage === 'failed')
      .map((j) => j.itemId);
    for (const id of failedIds) {
      void handleRetryBackgroundJob(id);
    }
  };

  const handleDismissBackgroundJob = (itemId: string) => {
    setBackgroundJobs((prev) => {
      const next = prev.filter((j) => j.itemId !== itemId);
      backgroundJobsRef.current = next;
      return next;
    });
    if (user) {
      void getAuthHeader().then((headers) =>
        fetch(`/api/jobs/${encodeURIComponent(itemId)}`, { method: 'DELETE', headers }).catch(
          () => {},
        ),
      );
    }
  };

  const handleClearFinishedBackgroundJobs = () => {
    setBackgroundJobs((prev) => {
      const next = removeFinishedJobs(prev);
      backgroundJobsRef.current = next;
      return next;
    });
    if (user) {
      void getAuthHeader().then((headers) =>
        fetch('/api/jobs/clear-finished', { method: 'POST', headers }).catch(() => {}),
      );
    }
  };

  const handleConfirmAssistedLink = async (
    itemId: string,
    marketplace: MarketplaceId,
    normalizedUrl: string,
  ) => {
    if (!user) return;
    const ownerId = user.uid;
    const item = items.find((i) => i.id === itemId) ?? activeDraft;
    const prev = (listingsByItem[itemId] ?? []).find((l) => l.marketplace === marketplace);
    const now = new Date().toISOString();

    const record: MarketplaceListing = {
      id: marketplace,
      ownerId,
      itemId,
      marketplace,
      mode: 'assisted',
      status: 'live',
      externalListingId: prev?.externalListingId || '',
      listingUrl: normalizedUrl,
      verificationSource: 'user_confirmed',
      accountIdentity: '',
      priceGbp: item.priceGbp,
      operationId: '',
      lastError: '',
      lastCheckedAt: now,
      publishedAt: now,
      endedAt: '',
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    };

    await upsertMarketplaceListing(user.uid, record);

    const nextList = [
      ...(listingsByItem[itemId] ?? []).filter((l) => l.id !== record.id),
      record,
    ];
    upsertLocalListing(record);

    const nextStatus = reconcileItemStatus(item, nextList);
    const nextItem: SellerItem = { ...item, status: nextStatus, updatedAt: now };
    setItems((prevItems) => prevItems.map((i) => (i.id === itemId ? nextItem : i)));
    if (activeDraft.id === itemId) setActiveDraft(nextItem);
    await saveItemDraft(user.uid, nextItem, false);
  };

  const handleMarkSold = async (itemId: string) => {
    const item = items.find((i) => i.id === itemId);
    if (!item || !user) return;
    const now = new Date().toISOString();
    const itemListings = listingsByItem[itemId] ?? [];

    // Notify server to cancel queued jobs & attempt supported automatic removals
    let serverResults: Array<{
      marketplace: MarketplaceId;
      outcome: 'ended' | 'manual_removal_needed' | 'failed';
      message: string;
    }> = [];

    if (user) {
      try {
        const headers = await getAuthHeader();
        const resp = await fetch('/api/items/mark-sold', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            itemId,
            activeListings: itemListings.map((l) => ({
              marketplace: l.marketplace,
              mode: l.mode,
              externalListingId: l.externalListingId,
              status: l.status,
            })),
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { results?: typeof serverResults };
          serverResults = data.results ?? [];
        }
      } catch {
        // Fallback below preserves honest manual removal tasks
      }
      await markItemSoldInFirestore(user.uid, itemId, now);
    }

    const updatedListings: MarketplaceListing[] = itemListings.map((l) => {
      if (l.status === 'ended' || l.status === 'not_started') return l;
      const srv = serverResults.find((r) => r.marketplace === l.marketplace);
      if (srv?.outcome === 'ended') {
        return { ...l, status: 'ended', endedAt: now, lastError: '', updatedAt: now };
      }
      if (srv?.outcome === 'failed') {
        return {
          ...l,
          status: 'manual_removal_needed',
          lastError: srv.message,
          updatedAt: now,
        };
      }
      // Assisted channels or offline fallback always stay conspicuous as manual_removal_needed
      return {
        ...l,
        status: 'manual_removal_needed',
        lastError: '',
        updatedAt: now,
      };
    });

    if (user) {
      await Promise.all(updatedListings.map((l) => upsertMarketplaceListing(user.uid, l)));
    }

    const nextListingsMap = { ...listingsByItem, [itemId]: updatedListings };
    const nextItems = items.map((i) =>
      i.id === itemId ? { ...i, status: 'sold' as const, soldAt: now, updatedAt: now } : i,
    );
    setListingsByItem(nextListingsMap);
    setItems(nextItems);
  };

  const handleConfirmManualRemoval = async (itemId: string, marketplace: MarketplaceId) => {
    const now = new Date().toISOString();
    const list = listingsByItem[itemId] ?? [];
    const target = list.find((l) => l.marketplace === marketplace);
    if (!target) return;
    const updated: MarketplaceListing = {
      ...target,
      status: 'ended',
      endedAt: now,
      lastError: '',
      updatedAt: now,
    };
    if (user) {
      await upsertMarketplaceListing(user.uid, updated);
    }
    upsertLocalListing(updated);
  };

  const handleEndEbayListing = async (itemId: string, externalListingId: string) => {
    if (!user) return;
    const headers = await getAuthHeader();
    const resp = await fetch('/api/listings/end', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ marketplace: 'ebay', externalListingId }),
    });
    const data = (await resp.json().catch(() => ({}))) as { success?: boolean; error?: string };
    const now = new Date().toISOString();
    const target = (listingsByItem[itemId] ?? []).find((l) => l.marketplace === 'ebay');
    if (!target) return;

    const updated: MarketplaceListing = data.success
      ? { ...target, status: 'ended', endedAt: now, lastError: '', updatedAt: now }
      : { ...target, lastError: data.error || 'Could not end on eBay.', updatedAt: now };

    await upsertMarketplaceListing(user.uid, updated);
    upsertLocalListing(updated);
  };

  const handleCheckEbayStatus = async (itemId: string, externalListingId: string) => {
    if (!user) return;
    const headers = await getAuthHeader();
    const resp = await fetch('/api/listings/check-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ marketplace: 'ebay', externalListingId }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      found?: boolean;
      state?: 'active' | 'ended' | 'sold' | 'unknown';
      listingUrl?: string;
    };
    const now = new Date().toISOString();
    const target = (listingsByItem[itemId] ?? []).find((l) => l.marketplace === 'ebay');
    if (!target) return;

    const updated: MarketplaceListing = {
      ...target,
      status:
        data.state === 'active'
          ? 'live'
          : data.state === 'ended' || data.state === 'sold'
            ? 'ended'
            : target.status,
      listingUrl: data.listingUrl || target.listingUrl,
      verificationSource: data.found ? 'provider_verified' : target.verificationSource,
      lastCheckedAt: now,
      updatedAt: now,
    };
    await upsertMarketplaceListing(user.uid, updated);
    upsertLocalListing(updated);
  };

  const handleArchiveItem = async (itemId: string) => {
    if (!user) return;
    const nextItems = items.map((i) =>
      i.id === itemId ? { ...i, status: 'archived' as const, updatedAt: new Date().toISOString() } : i,
    );
    setItems(nextItems);
    await archiveItemInFirestore(user.uid, itemId);
  };

  const handleDeleteDraft = async (itemId: string) => {
    if (!user) return;
    const nextItems = items.filter((i) => i.id !== itemId);
    setItems(nextItems);
    if (persistedItemIds.has(itemId)) {
      await deleteDraftItemInFirestore(user.uid, itemId);
    }
  };

  const handleStartNewItem = () => {
    if (!user) return;
    setActiveDraft(createBlankDraft(user.uid, settings, instructions.versionNumber));
    setDestination('sell');
  };

  const handleEditItem = (itemId: string) => {
    const found = items.find((i) => i.id === itemId);
    if (!found) return;
    setActiveDraft(found);
    setDestination('sell');
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAF8] p-6">
        <p className="text-xl font-medium text-[#374151]">Opening Simple Seller…</p>
      </div>
    );
  }

  // Calm, high-contrast sign-in screen when not signed in
  if (!user) {
    return (
      <div className="min-h-screen bg-[#FAFAF8]">
        <header className="border-b border-[#D6D3CD] bg-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4">
            <span className="text-xl font-bold tracking-tight text-[#111827] sm:text-2xl whitespace-nowrap shrink-0">
              Simple Seller
            </span>
            <div className="flex items-center gap-2 sm:gap-2.5">
              <PWAInstallButton variant="compact" />
              <button
                type="button"
                onClick={handleQuickToggleTheme}
                aria-label={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                title={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#D6D3CD] bg-white text-[#111827] hover:bg-[#F3F2EE] sm:h-12 sm:w-12 shrink-0"
              >
                {effectiveTheme === 'dark' ? (
                  <Sun className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Moon className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={signingIn}
                className="min-h-[44px] rounded-lg bg-[#14532D] px-4 py-2 text-base font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-60 sm:min-h-[48px] sm:px-5 sm:py-2.5 whitespace-nowrap shrink-0"
              >
                {signingIn ? 'Signing in…' : 'Sign in'}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-3xl px-6 py-14">
          <section className="rounded-2xl border border-[#D6D3CD] bg-white p-8 sm:p-10">
            <h1 className="text-4xl font-bold leading-tight text-[#111827]">
              Sell your second-hand things without the fuss
            </h1>
            <p className="mt-4 text-xl leading-relaxed text-[#374151]">
              Add photos of one item, press Start, and Simple Seller checks live UK prices and
              prepares your listing ready to post to eBay UK.
            </p>

            <ol className="mt-8 space-y-4 border-y border-[#E5E3DD] py-6 text-lg text-[#1F2937]">
              <li>
                <span className="font-bold text-[#14532D]">1.</span> Sign in with Google to save
                your items — then connect your eBay UK account in Settings.
              </li>
              <li>
                <span className="font-bold text-[#14532D]">2.</span> Add your photos one at a time
                and press Start to auto-fill the title, description, price and UK postage.
              </li>
              <li>
                <span className="font-bold text-[#14532D]">3.</span> Click Post to eBay UK, then
                open or revise your live listing anytime from My items.
              </li>
            </ol>

            {authError && (
              <div
                role="alert"
                className="mt-6 rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-4 text-base text-[#991B1B]"
              >
                <p>{authError}</p>
                {popupBlocked && (
                  <button
                    type="button"
                    onClick={() => void signInWithGoogleRedirectFallback()}
                    className="mt-3 min-h-[48px] rounded-lg bg-[#991B1B] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#7F1D1D]"
                  >
                    Continue with full-page Google sign-in
                  </button>
                )}
              </div>
            )}

            <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={signingIn}
                className="min-h-[56px] rounded-lg bg-[#14532D] px-8 py-3.5 text-lg font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-60 whitespace-nowrap"
              >
                {signingIn ? 'Opening Google sign-in…' : 'Sign in with Google'}
              </button>
            </div>

            <div className="mt-6 flex items-start gap-3 text-base text-[#4B5563]">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#14532D]" aria-hidden="true" />
              <p>
                Google sign-in signs you into your own private Simple Seller profile only.
                Connecting eBay is a separate optional step in Settings.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-5 border-t border-[#E5E3DD] pt-4 text-sm font-medium text-[#4B5563]">
              <a
                href="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-[#111827]"
              >
                Privacy Policy
              </a>
              <a
                href="/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-[#111827]"
              >
                Terms of Use
              </a>
            </div>
          </section>
        </main>
        <OfflineIndicator />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAF8]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[#14532D] focus:px-4 focus:py-3 focus:text-white"
      >
        Skip to main content
      </a>

      {/* Strict 3-zone desktop Top Bar Contract with clean non-overflowing mobile reflow */}
      <header className="border-b border-[#D6D3CD] bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-8 gap-y-2 px-4 py-3 sm:px-6 md:flex-nowrap">
          {/* Zone 1: Single text brand wordmark */}
          <button
            type="button"
            onClick={() => setDestination('sell')}
            className="min-h-[48px] text-left text-xl font-bold tracking-tight text-[#111827] sm:text-2xl whitespace-nowrap shrink-0"
          >
            Simple Seller
          </button>

          {/* Zone 3 (ordered right on desktop, top-right on mobile so header stays compact) */}
          <div className="flex shrink-0 items-center gap-2 md:order-3">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={handleQuickToggleTheme}
              aria-label={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-12 w-12 items-center justify-center rounded-lg border border-[#D6D3CD] bg-white text-[#111827] hover:bg-[#F3F2EE] shrink-0"
            >
              {effectiveTheme === 'dark' ? (
                <Sun className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Moon className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              aria-label="Sign out of Simple Seller"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap shrink-0"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          </div>

          {/* Zone 2: Exactly three primary destinations */}
          <nav
            aria-label="Main navigation"
            className="flex w-full items-center justify-between border-t border-[#E5E3DD] pt-1 md:order-2 md:w-auto md:justify-center md:gap-6 md:border-t-0 md:pt-0"
          >
            {(
              [
                { id: 'sell', label: 'Sell an item' },
                { id: 'items', label: 'My items' },
                { id: 'settings', label: 'Settings' },
              ] as Array<{ id: PrimaryDestination; label: string }>
            ).map((navItem) => {
              const active = destination === navItem.id;
              return (
                <button
                  key={navItem.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setDestination(navItem.id)}
                  className={`min-h-[48px] border-b-2 px-2 py-2 text-base font-semibold sm:text-lg whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#14532D] text-[#14532D]'
                      : 'border-transparent text-[#374151] hover:border-[#9CA3AF] hover:text-[#111827]'
                  }`}
                >
                  {navItem.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {!loadingData && backgroundJobs.length > 0 && (
          <BackgroundQueueBar
            jobs={backgroundJobs}
            activeItemId={activeDraft.id}
            onOpenItem={handleEditItem}
            onRetryJob={(itemId) => void handleRetryBackgroundJob(itemId)}
            onRetryAllFailed={handleRetryAllFailedJobs}
            onDismissJob={handleDismissBackgroundJob}
            onClearFinished={handleClearFinishedBackgroundJobs}
          />
        )}

        {loadingData ? (
          <div className="rounded-xl border border-[#D6D3CD] bg-white p-10 text-center">
            <p className="text-xl font-medium text-[#374151]">Loading your items…</p>
          </div>
        ) : destination === 'sell' ? (
          <SellItemFlow
            key={activeDraft.id}
            draft={activeDraft}
            draftListings={listingsByItem[activeDraft.id] ?? []}
            settings={settings}
            instructions={instructions}
            instructionVersions={instructionVersions}
            ebayStatus={ebayStatus}
            userPrefs={userPrefs}
            activeBackgroundJob={backgroundJobs.find((j) => j.itemId === activeDraft.id)}
            externalCelebrateKey={
              liveCelebration.itemId === activeDraft.id ? liveCelebration.key : 0
            }
            onUpdateUserPrefs={updateUserPrefs}
            onEnqueueBackgroundItem={handleEnqueueBackgroundItem}
            onUpdateDraft={handleUpdateDraft}
            onSaveGlobalInstructions={handleSaveGlobalInstructions}
            onPublishDraft={handlePublishDraft}
            onConfirmAssistedLink={handleConfirmAssistedLink}
            onCheckEbayStatus={handleCheckEbayStatus}
            onStartNewItem={handleStartNewItem}
            onGoToMyItems={() => setDestination('items')}
            onGoToSettings={() => setDestination('settings')}
          />
        ) : destination === 'items' ? (
          <MyItemsView
            items={items}
            listingsByItem={listingsByItem}
            onEditItem={handleEditItem}
            onStartSelling={handleStartNewItem}
            onConfirmAssistedLink={handleConfirmAssistedLink}
            onMarkSold={handleMarkSold}
            onConfirmManualRemoval={handleConfirmManualRemoval}
            onEndEbayListing={handleEndEbayListing}
            onCheckEbayStatus={handleCheckEbayStatus}
            onArchiveItem={handleArchiveItem}
            onDeleteDraft={handleDeleteDraft}
          />
        ) : (
          <SettingsView
            userDisplayName={user.displayName || ''}
            userEmail={user.email || ''}
            settings={settings}
            instructions={instructions}
            instructionVersions={instructionVersions}
            ebayStatus={ebayStatus}
            userPrefs={userPrefs}
            onUpdateUserPrefs={updateUserPrefs}
            onSaveSettings={handleSaveSettings}
            onSaveGlobalInstructions={handleSaveGlobalInstructions}
            onRefreshEbayStatus={refreshCapabilities}
            onDeleteAccountData={handleDeleteAccountData}
          />
        )}
      </main>
      <OfflineIndicator />
    </div>
  );
}
