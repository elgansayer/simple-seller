import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import {
  buildEbayReviseUrl,
  buildSafeCsvExport,
  formatConditionLabel,
  formatGbp,
  reconcileItemStatus,
} from '../domain/listingLogic';
import {
  MARKETPLACE_META,
  MarketplaceId,
  MarketplaceListing,
  SellerItem,
} from '../domain/types';
import { AssistedHandoffPanel } from './AssistedHandoffPanel';
import { PrivatePhotoImg } from './PrivatePhotoImg';

type FilterTab = 'all' | 'draft' | 'listed' | 'sold' | 'needs_attention';

interface MyItemsViewProps {
  items: SellerItem[];
  listingsByItem: Record<string, MarketplaceListing[]>;
  onEditItem: (itemId: string) => void;
  onStartSelling: () => void;
  onConfirmAssistedLink: (
    itemId: string,
    marketplace: MarketplaceId,
    normalizedUrl: string,
  ) => Promise<void>;
  onMarkSold: (itemId: string) => Promise<void>;
  onConfirmManualRemoval: (itemId: string, marketplace: MarketplaceId) => Promise<void>;
  onEndEbayListing: (itemId: string, externalListingId: string) => Promise<void>;
  onCheckEbayStatus: (itemId: string, externalListingId: string) => Promise<void>;
  onArchiveItem: (itemId: string) => Promise<void>;
  onDeleteDraft: (itemId: string) => Promise<void>;
}

function getListingStatusText(listing: MarketplaceListing): string {
  const name = MARKETPLACE_META[listing.marketplace].name;
  switch (listing.status) {
    case 'live':
      return listing.verificationSource === 'provider_verified'
        ? `Live · Verified by ${name}`
        : 'Live · Confirmed by you';
    case 'assisted_ready':
      return `Ready to finish on ${name}`;
    case 'reconciling':
      return 'Checking whether it posted';
    case 'queued':
    case 'publishing':
      return 'Posting in progress';
    case 'manual_removal_needed':
      return `Please remove on ${name}`;
    case 'ended':
      return 'Removed / Ended';
    case 'needs_reconnect':
      return 'Needs eBay reconnection';
    case 'failed':
      return 'Did not post';
    default:
      return 'Not started';
  }
}

export function MyItemsView({
  items,
  listingsByItem,
  onEditItem,
  onStartSelling,
  onConfirmAssistedLink,
  onMarkSold,
  onConfirmManualRemoval,
  onEndEbayListing,
  onCheckEbayStatus,
  onArchiveItem,
  onDeleteDraft,
}: MyItemsViewProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openHandoff, setOpenHandoff] = useState<{
    itemId: string;
    marketplace: MarketplaceId;
  } | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const visibleItems = useMemo(() => {
    const active = items.filter((item) => item.status !== 'archived');
    const q = searchQuery.trim().toLowerCase();

    return active.filter((item) => {
      const listings = listingsByItem[item.id] ?? [];
      const derived = reconcileItemStatus(item, listings);
      const hasManualRemoval = listings.some((l) => l.status === 'manual_removal_needed');

      if (filter === 'draft' && derived !== 'draft') return false;
      if (filter === 'listed' && derived !== 'listed') return false;
      if (filter === 'sold' && item.status !== 'sold') return false;
      if (filter === 'needs_attention' && derived !== 'needs_attention' && !hasManualRemoval) {
        return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [items, listingsByItem, filter, searchQuery]);

  const counts = useMemo(() => {
    const active = items.filter((i) => i.status !== 'archived');
    let drafts = 0;
    let listed = 0;
    let sold = 0;
    let attention = 0;
    for (const item of active) {
      const listings = listingsByItem[item.id] ?? [];
      const derived = reconcileItemStatus(item, listings);
      const hasManualRemoval = listings.some((l) => l.status === 'manual_removal_needed');
      if (item.status === 'sold') sold += 1;
      else if (derived === 'draft') drafts += 1;
      else if (derived === 'listed') listed += 1;
      if (derived === 'needs_attention' || hasManualRemoval) attention += 1;
    }
    return { all: active.length, drafts, listed, sold, attention };
  }, [items, listingsByItem]);

  const handleExportCsv = () => {
    const csv = buildSafeCsvExport(
      items.filter((i) => i.status !== 'archived'),
      listingsByItem,
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `simple-seller-items-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setNotice('Downloaded your items and saved links as a spreadsheet (CSV).');
  };

  const handleMarkSoldClick = async (itemId: string) => {
    setBusyItemId(itemId);
    setNotice('');
    try {
      await onMarkSold(itemId);
      setNotice(
        'Marked as sold. Any supported listings were ended, and any assisted listings that still need removing are highlighted below.',
      );
    } finally {
      setBusyItemId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E5E3DD] pb-5">
        <div>
          <h1 className="text-3xl font-bold text-[#111827]">My items</h1>
          <p className="mt-1 text-lg text-[#374151]">
            Every draft, live listing link and sold item in one place.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={counts.all === 0}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-5 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-5 w-5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={onStartSelling}
            className="min-h-[48px] rounded-lg bg-[#14532D] px-6 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
          >
            Sell an item
          </button>
        </div>
      </div>

      {/* Search & Filter controls */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 lg:max-w-md">
          <label htmlFor="my-items-search" className="sr-only">
            Search your items
          </label>
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#4B5563]"
            aria-hidden="true"
          />
          <input
            id="my-items-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search your items…"
            className="min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white py-2.5 pl-12 pr-4 text-base text-[#111827]"
          />
        </div>

        <div
          role="group"
          aria-label="Filter items by status"
          className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#D6D3CD] bg-[#F3F2EE] p-1.5"
        >
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'draft', label: `Drafts (${counts.drafts})` },
              { id: 'listed', label: `Listed (${counts.listed})` },
              { id: 'sold', label: `Sold (${counts.sold})` },
              { id: 'needs_attention', label: `Needs attention (${counts.attention})` },
            ] as Array<{ id: FilterTab; label: string }>
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(tab.id)}
                className={`min-h-[44px] rounded-lg px-4 py-2 text-base font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#374151] hover:text-[#111827]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-[#166534] bg-[#F0FDF4] p-4 text-base font-medium text-[#14532D]"
        >
          {notice}
        </div>
      )}

      {/* Empty state */}
      {visibleItems.length === 0 ? (
        <div className="rounded-xl border border-[#D6D3CD] bg-white p-10 text-center">
          <ShoppingBag className="mx-auto h-10 w-10 text-[#4B5563]" aria-hidden="true" />
          <h2 className="mt-4 text-2xl font-bold text-[#111827]">
            {counts.all === 0 ? 'No items saved yet' : 'No items match this view'}
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-base text-[#374151]">
            {counts.all === 0
              ? 'When you add photographs and create a draft, your item and all of its listing links will stay right here.'
              : 'Try clearing your search or choosing “All” above.'}
          </p>
          <button
            type="button"
            onClick={counts.all === 0 ? onStartSelling : () => {
              setFilter('all');
              setSearchQuery('');
            }}
            className="mt-6 min-h-[48px] rounded-lg bg-[#14532D] px-6 py-3 text-base font-semibold text-white hover:bg-[#0F3F22]"
          >
            {counts.all === 0 ? 'Start your first item' : 'Show all items'}
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleItems.map((item) => {
            const listings = listingsByItem[item.id] ?? [];
            const mainPhoto = item.photos[0];
            const manualRemovals = listings.filter((l) => l.status === 'manual_removal_needed');
            const isDraftOnly =
              item.status === 'draft' &&
              listings.every((l) => l.status === 'not_started' || l.status === 'assisted_ready');
            const isBusy = busyItemId === item.id;

            return (
              <article
                key={item.id}
                className="rounded-xl border border-[#D6D3CD] bg-white p-6"
              >
                <div className="flex flex-col gap-5 md:flex-row">
                  <div className="w-full shrink-0 self-start overflow-hidden rounded-lg border border-[#E5E3DD] md:w-52">
                    <PrivatePhotoImg
                      src={mainPhoto?.url || ''}
                      alt={mainPhoto?.caption || item.title || 'Item photograph'}
                      className="aspect-[4/3] w-full object-cover"
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h2 className="text-2xl font-bold text-[#111827]">
                          {item.title || 'Untitled draft'}
                        </h2>
                        <p className="mt-1 text-base text-[#4B5563]">
                          <span className="font-mono font-semibold text-[#111827] tabular-nums">
                            {item.priceConfirmed ? formatGbp(item.priceGbp) : 'Price not set'}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span>{formatConditionLabel(item.condition)}</span>
                          <span aria-hidden="true"> · </span>
                          <span>
                            {item.status === 'sold'
                              ? 'Sold'
                              : reconcileItemStatus(item, listings) === 'listed'
                                ? 'Listed'
                                : reconcileItemStatus(item, listings) === 'needs_attention'
                                  ? 'Needs attention'
                                  : 'Draft'}
                          </span>
                        </p>
                      </div>
                    </div>

                    {/* Conspicuous manual-removal reminder on sold items */}
                    {manualRemovals.length > 0 && (
                      <div
                        role="alert"
                        className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-4 text-[#92400E]"
                      >
                        <div className="flex items-start gap-3">
                          <AlertTriangle
                            className="mt-0.5 h-5 w-5 shrink-0"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-base font-bold">
                              Action still needed: remove your assisted listings
                            </p>
                            <p className="mt-1 text-base">
                              This item is marked sold, but Simple Seller cannot automatically
                              remove listings on{' '}
                              {manualRemovals
                                .map((l) => MARKETPLACE_META[l.marketplace].name)
                                .join(' and ')}
                              . Open each link below, remove it there, and then confirm here.
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Per-marketplace rows (separate outcomes per channel) */}
                    {listings.length > 0 && (
                      <div className="divide-y divide-[#E5E3DD] rounded-lg border border-[#E5E3DD] bg-[#FAFAF8]">
                        {listings.map((listing) => {
                          const meta = MARKETPLACE_META[listing.marketplace];
                          const isManualRemoval = listing.status === 'manual_removal_needed';
                          const isReadyAssisted = listing.status === 'assisted_ready';
                          const isLive = listing.status === 'live';

                          return (
                            <div
                              key={listing.id}
                              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-base font-bold text-[#111827]">
                                  {meta.name}
                                  <span
                                    className={`ml-2 font-semibold ${
                                      isLive
                                        ? 'text-[#14532D]'
                                        : isManualRemoval || listing.status === 'failed'
                                          ? 'text-[#92400E]'
                                          : 'text-[#374151]'
                                    }`}
                                  >
                                    · {getListingStatusText(listing)}
                                  </span>
                                </p>
                                {listing.accountIdentity && (
                                  <p className="text-sm text-[#4B5563]">
                                    Account: {listing.accountIdentity}
                                    {listing.externalListingId
                                      ? ` · Ref ${listing.externalListingId}`
                                      : ''}
                                  </p>
                                )}
                                {listing.lastError && (
                                  <p className="mt-1 text-sm text-[#991B1B]">{listing.lastError}</p>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {listing.listingUrl && (
                                  <a
                                    href={listing.listingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-lg border border-[#14532D] bg-white px-4 py-2 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
                                  >
                                    Open listing
                                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                                  </a>
                                )}

                                {listing.marketplace === 'ebay' &&
                                  isLive &&
                                  (listing.externalListingId || listing.listingUrl) && (
                                    <a
                                      href={buildEbayReviseUrl(
                                        listing.externalListingId,
                                        listing.listingUrl,
                                      )}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex min-h-[48px] items-center gap-1.5 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                                    >
                                      <Edit3 className="h-4 w-4" aria-hidden="true" />
                                      Revise on eBay
                                    </a>
                                  )}

                                {isReadyAssisted && item.status !== 'sold' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenHandoff(
                                        openHandoff?.itemId === item.id &&
                                          openHandoff?.marketplace === listing.marketplace
                                          ? null
                                          : { itemId: item.id, marketplace: listing.marketplace },
                                      )
                                    }
                                    className="min-h-[48px] rounded-lg bg-[#14532D] px-4 py-2 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                                  >
                                    Finish on {meta.name}
                                  </button>
                                )}

                                {isManualRemoval && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void onConfirmManualRemoval(item.id, listing.marketplace)
                                    }
                                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#92400E] px-4 py-2 text-base font-semibold text-white hover:bg-[#78350F] whitespace-nowrap"
                                  >
                                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                                    I removed it on {meta.name}
                                  </button>
                                )}

                                {listing.marketplace === 'ebay' &&
                                  listing.mode === 'direct' &&
                                  isLive &&
                                  listing.externalListingId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onEndEbayListing(item.id, listing.externalListingId)
                                      }
                                      className="min-h-[48px] rounded-lg border border-[#DC2626] bg-white px-4 py-2 text-base font-semibold text-[#991B1B] hover:bg-[#FEF2F2] whitespace-nowrap"
                                    >
                                      Remove eBay listing
                                    </button>
                                  )}

                                {listing.marketplace === 'ebay' &&
                                  listing.status === 'reconciling' &&
                                  listing.externalListingId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onCheckEbayStatus(item.id, listing.externalListingId)
                                      }
                                      className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                                    >
                                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                                      Check status
                                    </button>
                                  )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Item actions */}
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap items-center gap-3">
                        {item.status !== 'sold' && (
                          <button
                            type="button"
                            onClick={() => onEditItem(item.id)}
                            aria-label={`${listings.length === 0 ? 'Continue draft' : 'Edit item'} — ${item.title || 'Untitled draft'}`}
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-5 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                          >
                            <Edit3 className="h-5 w-5" aria-hidden="true" />
                            {listings.length === 0 ? 'Continue draft' : 'Edit item'}
                          </button>
                        )}

                        {item.status !== 'sold' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleMarkSoldClick(item.id)}
                            aria-label={`Mark sold — ${item.title || 'Untitled draft'}`}
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#111827] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#1F2937] disabled:opacity-50 whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                            {isBusy ? 'Updating…' : 'Mark sold'}
                          </button>
                        )}

                        {isDraftOnly ? (
                          <button
                            type="button"
                            onClick={() => void onDeleteDraft(item.id)}
                            aria-label={`Delete draft — ${item.title || 'Untitled draft'}`}
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#DC2626] bg-white px-4 py-2.5 text-base font-semibold text-[#991B1B] hover:bg-[#FEF2F2] whitespace-nowrap"
                          >
                            <Trash2 className="h-5 w-5" aria-hidden="true" />
                            Delete draft
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void onArchiveItem(item.id)}
                            aria-label={`Hide from list — ${item.title || 'item'}`}
                            title="Hiding an item here does not remove live listings on eBay or Vinted."
                            className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#D6D3CD] bg-white px-4 py-2.5 text-base font-semibold text-[#374151] hover:bg-[#F3F2EE] whitespace-nowrap"
                          >
                            <Archive className="h-5 w-5" aria-hidden="true" />
                            Hide from list
                          </button>
                        )}
                      </div>

                      {item.status !== 'sold' && (
                        <p className="text-sm text-[#4B5563]">
                          Mark sold: This will remove your other listings where possible and show
                          anything you need to remove yourself.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Inline assisted handoff drawer when clicking "Finish on Vinted" */}
                {openHandoff?.itemId === item.id && (
                  <div className="mt-6 border-t border-[#E5E3DD] pt-6">
                    <AssistedHandoffPanel
                      item={item}
                      marketplace={openHandoff.marketplace}
                      listing={listings.find((l) => l.marketplace === openHandoff.marketplace)}
                      onConfirmPostedLink={async (mp, url) => {
                        await onConfirmAssistedLink(item.id, mp, url);
                        setOpenHandoff(null);
                      }}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
