import { useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  Edit3,
  ExternalLink,
  ListChecks,
  Plus,
} from 'lucide-react';
import {
  buildEbayReviseUrl,
  formatConditionLabel,
  formatGbp,
} from '../domain/listingLogic';
import { MarketplaceListing, SellerItem } from '../domain/types';
import { ConfettiBurst } from './ConfettiBurst';
import { PrivatePhotoImg } from './PrivatePhotoImg';

interface PostedCelebrationCardProps {
  item: SellerItem;
  ebayListing: MarketplaceListing;
  celebrateBurstKey: number;
  onStartNewItem: () => void;
  onGoToMyItems: () => void;
}

export function PostedCelebrationCard({
  item,
  ebayListing,
  celebrateBurstKey,
  onStartNewItem,
  onGoToMyItems,
}: PostedCelebrationCardProps) {
  const [copiedLink, setCopiedLink] = useState(false);

  const mainPhoto = item.photos[0];
  const reviseUrl = buildEbayReviseUrl(
    ebayListing.externalListingId,
    ebayListing.listingUrl,
  );

  const handleCopyLink = async () => {
    if (!ebayListing.listingUrl) return;
    try {
      await navigator.clipboard.writeText(ebayListing.listingUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Ignore if clipboard permission is unavailable
    }
  };

  return (
    <>
      {celebrateBurstKey > 0 && <ConfettiBurst triggerKey={celebrateBurstKey} />}

      <motion.section
        aria-labelledby="posted-success-heading"
        initial={{ opacity: 0, y: 18, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
        className="overflow-hidden rounded-2xl border-2 border-[#14532D] bg-white shadow-sm"
      >
        {/* Celebratory top banner */}
        <div className="bg-gradient-to-b from-[#ECFDF5] to-white px-6 pt-8 pb-6 text-center sm:px-10 sm:pt-10">
          {/* Animated verified checkmark seal */}
          <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
            <motion.span
              aria-hidden="true"
              initial={{ scale: 0.7, opacity: 0.65 }}
              animate={{ scale: 1.45, opacity: 0 }}
              transition={{ duration: 0.9, ease: 'easeOut' }}
              className="absolute inset-0 rounded-full border-4 border-[#16A34A]"
            />
            <motion.div
              initial={{ scale: 0.5, rotate: -12 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 18, delay: 0.05 }}
              className="flex h-20 w-20 items-center justify-center rounded-full bg-[#14532D] text-white shadow-md"
            >
              <svg
                viewBox="0 0 36 36"
                className="h-11 w-11"
                fill="none"
                aria-hidden="true"
              >
                <motion.path
                  d="M8.5 18.5L15 25L27.5 11.5"
                  stroke="currentColor"
                  strokeWidth="3.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.45, delay: 0.18, ease: 'easeOut' }}
                />
              </svg>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.2 }}
          >
            <p className="mt-4 text-sm font-semibold tracking-wide text-[#14532D]">
              Posted &amp; verified by eBay UK
            </p>
            <h2
              id="posted-success-heading"
              className="mt-1 text-3xl font-bold text-[#111827] text-balance sm:text-4xl"
            >
              You’re live on eBay!
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-base text-[#374151]">
              Your listing is up and buyers across the UK can see it right now.
            </p>
          </motion.div>
        </div>

        {/* Item receipt summary */}
        <div className="border-t border-[#E5E3DD] px-6 py-5 sm:px-10">
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            {mainPhoto && (
              <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-[#D6D3CD] bg-[#FAFAF8]">
                <PrivatePhotoImg
                  src={mainPhoto.url}
                  alt={mainPhoto.caption || item.title || 'Posted item photo'}
                  className="h-full w-full object-cover"
                />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xl font-bold text-[#111827] leading-snug">
                {item.title}
              </p>
              <p className="text-base text-[#374151]">
                <span className="font-mono font-bold text-[#14532D] tabular-nums">
                  {formatGbp(item.priceGbp)}
                </span>
                <span aria-hidden="true"> · </span>
                <span>{formatConditionLabel(item.condition)}</span>
                {ebayListing.externalListingId && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono text-sm text-[#4B5563]">
                      Item #{ebayListing.externalListingId}
                    </span>
                  </>
                )}
              </p>
              {ebayListing.accountIdentity && (
                <p className="text-sm text-[#4B5563]">
                  Seller account: {ebayListing.accountIdentity}
                </p>
              )}
            </div>
          </div>

          {/* Direct eBay links */}
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            {ebayListing.listingUrl && (
              <a
                href={ebayListing.listingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border-2 border-[#14532D] bg-[#F0FDF4] px-5 py-3 text-base font-bold text-[#14532D] hover:bg-[#DCFCE7] transition-colors whitespace-nowrap"
              >
                View live on eBay
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
            {(ebayListing.externalListingId || ebayListing.listingUrl) && (
              <a
                href={reviseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[#9CA3AF] bg-white px-5 py-3 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] transition-colors whitespace-nowrap"
              >
                <Edit3 className="h-4 w-4" aria-hidden="true" />
                Edit listing on eBay
              </a>
            )}
            {ebayListing.listingUrl && (
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[#D6D3CD] bg-white px-4 py-3 text-base font-semibold text-[#374151] hover:bg-[#F3F2EE] transition-colors whitespace-nowrap"
              >
                {copiedLink ? (
                  <>
                    <Check className="h-4 w-4 text-[#14532D]" aria-hidden="true" />
                    Link copied
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    Copy eBay link
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Clear next-step footer: Sell another item (primary) + My items */}
        <div className="flex flex-col gap-3 border-t border-[#E5E3DD] bg-[#FAFAF8] px-6 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-10">
          <button
            type="button"
            onClick={onStartNewItem}
            className="inline-flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-[#14532D] px-7 py-3 text-lg font-bold text-white shadow-xs hover:bg-[#0F3F22] transition-colors whitespace-nowrap"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            Post another item
          </button>

          <button
            type="button"
            onClick={onGoToMyItems}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[#D6D3CD] bg-white px-5 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] transition-colors whitespace-nowrap"
          >
            <ListChecks className="h-4 w-4" aria-hidden="true" />
            View all my items
          </button>
        </div>
      </motion.section>
    </>
  );
}
