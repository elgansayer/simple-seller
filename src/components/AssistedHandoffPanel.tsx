import { useState } from 'react';
import { Check, Copy, Download, ExternalLink, Share2, Tag } from 'lucide-react';
import {
  buildAssistedMarketplaceCopy,
  validateMarketplaceUrl,
} from '../domain/listingLogic';
import {
  GeneratedDraftProposal,
  MARKETPLACE_META,
  MarketplaceId,
  MarketplaceListing,
  SellerItem,
} from '../domain/types';
import { getAuthHeader } from '../lib/firebase';
import { loadGeneratedPack } from '../lib/generatedPackCache';
import { EbayRichTextEditor } from './EbayRichTextEditor';
import { PrivatePhotoImg } from './PrivatePhotoImg';

interface AssistedHandoffPanelProps {
  item: SellerItem;
  marketplace: MarketplaceId;
  listing?: MarketplaceListing;
  generatedPack?: GeneratedDraftProposal | null;
  onConfirmPostedLink: (marketplace: MarketplaceId, normalizedUrl: string) => Promise<void>;
}

export function AssistedHandoffPanel({
  item,
  marketplace,
  listing,
  generatedPack,
  onConfirmPostedLink,
}: AssistedHandoffPanelProps) {
  const meta = MARKETPLACE_META[marketplace];
  const resolvedPack = generatedPack ?? loadGeneratedPack(item.ownerId, item.id);
  const copy = buildAssistedMarketplaceCopy(item, marketplace, resolvedPack);

  const [copiedField, setCopiedField] = useState<'title' | 'description' | 'html' | 'tags' | null>(
    null,
  );
  const [clipboardFallback, setClipboardFallback] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [photoStatus, setPhotoStatus] = useState('');
  const [pastedUrl, setPastedUrl] = useState(listing?.listingUrl || '');
  const [urlError, setUrlError] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');

  const handleCopy = async (
    field: 'title' | 'description' | 'html' | 'tags',
    text: string,
  ) => {
    setClipboardFallback(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2500);
    } catch {
      const labelMap = {
        title: 'Title',
        description: 'Description',
        html: 'eBay HTML',
        tags: '20 Tags',
      };
      setClipboardFallback({
        label: labelMap[field],
        text,
      });
    }
  };

  const fetchPhotoBlob = async (url: string): Promise<Blob> => {
    const headers = url.startsWith('/api/photos/') ? await getAuthHeader() : {};
    const resp = await fetch(url, { headers });
    if (!resp.ok) throw new Error('Could not load photograph.');
    return resp.blob();
  };

  const handleDownloadPhoto = async (photoUrl: string, index: number) => {
    setPhotoStatus('');
    try {
      const blob = await fetchPhotoBlob(photoUrl);
      const objUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objUrl;
      const safeName = (item.title || 'item')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 40);
      link.download = `${safeName}-photo-${index + 1}.jpg`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
      setPhotoStatus(`Saved photo ${index + 1} to your device.`);
    } catch {
      setPhotoStatus(`Could not download photo ${index + 1}. You can right-click or press and hold the photo to save it.`);
    }
  };

  const handleDownloadAllPhotos = async () => {
    for (let i = 0; i < item.photos.length; i += 1) {
      await handleDownloadPhoto(item.photos[i].url, i);
    }
    if (item.photos.length > 1) {
      setPhotoStatus(`Saved all ${item.photos.length} photos in order to your device.`);
    }
  };

  const handleSharePhoto = async (photoUrl: string, index: number) => {
    setPhotoStatus('');
    try {
      const blob = await fetchPhotoBlob(photoUrl);
      const file = new File([blob], `item-photo-${index + 1}.jpg`, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: item.title || 'Item photo',
        });
        setPhotoStatus(`Shared photo ${index + 1}.`);
      } else {
        await handleDownloadPhoto(photoUrl, index);
      }
    } catch {
      await handleDownloadPhoto(photoUrl, index);
    }
  };

  const handleSaveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlError('');
    setSavedNotice('');

    const check = validateMarketplaceUrl(marketplace, pastedUrl);
    if (!check.valid) {
      setUrlError(check.error || 'Please check the listing web address.');
      return;
    }

    setSavingUrl(true);
    try {
      await onConfirmPostedLink(marketplace, check.normalizedUrl);
      setSavedNotice(
        `Saved your ${meta.name} link. Recorded as Confirmed by you — your draft stays safely in My items.`,
      );
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Could not save the link right now.');
    } finally {
      setSavingUrl(false);
    }
  };

  const alreadyConfirmed =
    listing?.status === 'live' && listing?.verificationSource === 'user_confirmed';

  return (
    <section
      aria-labelledby={`handoff-heading-${marketplace}`}
      className="rounded-xl border border-[#D6D3CD] bg-white p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3
            id={`handoff-heading-${marketplace}`}
            className="text-2xl font-bold text-[#111827]"
          >
            Finish posting on {meta.name}
          </h3>
          <p className="mt-1 text-base text-[#374151]">
            {marketplace === 'vinted'
              ? 'Vinted does not allow automatic posting for personal accounts, so we have prepared your tailored wording and photos below.'
              : `We have prepared your tailored wording and photos below to copy straight into ${meta.name}.`}
            {' '}Opening {meta.name} does not mark this item as posted until you save your link below.
          </p>
        </div>
        {alreadyConfirmed && (
          <span className="text-base font-semibold text-[#14532D]">
            Posted · Confirmed by you
          </span>
        )}
      </div>

      {/* Step 1: Copy wording */}
      <div className="mt-6 space-y-4">
        <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-base font-semibold text-[#111827]">
              1. Title ({copy.title.length} characters)
            </span>
            <button
              type="button"
              onClick={() => void handleCopy('title', copy.title)}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
            >
              {copiedField === 'title' ? (
                <>
                  <Check className="h-5 w-5" aria-hidden="true" />
                  Copied title
                </>
              ) : (
                <>
                  <Copy className="h-5 w-5" aria-hidden="true" />
                  Copy title
                </>
              )}
            </button>
          </div>
          <p className="mt-2 text-lg font-medium text-[#111827]">{copy.title}</p>
        </div>

        {copy.htmlCode ? (
          <EbayRichTextEditor
            html={copy.htmlCode}
            readOnly
            label="2. eBay listing description"
            helperText="Switch to HTML code only if you are pasting into eBay’s HTML editor."
            onClipboardFallback={(label, text) => setClipboardFallback({ label, text })}
          />
        ) : (
          <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-base font-semibold text-[#111827]">2. Description</span>
              <button
                type="button"
                onClick={() => void handleCopy('description', copy.description)}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
              >
                {copiedField === 'description' ? (
                  <>
                    <Check className="h-5 w-5" aria-hidden="true" />
                    Copied description
                  </>
                ) : (
                  <>
                    <Copy className="h-5 w-5" aria-hidden="true" />
                    Copy description
                  </>
                )}
              </button>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-base leading-relaxed text-[#1F2937]">
              {copy.description}
            </p>
          </div>
        )}

        {copy.tags && copy.tags.length > 0 && (
          <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-base font-semibold text-[#111827]">
                <Tag className="h-5 w-5 text-[#14532D]" aria-hidden="true" />
                Facebook Marketplace tags ({copy.tags.length})
              </span>
              <button
                type="button"
                onClick={() => void handleCopy('tags', copy.tags!.join(', '))}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border-2 border-[#14532D] bg-white px-5 py-2.5 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
              >
                {copiedField === 'tags' ? (
                  <>
                    <Check className="h-5 w-5" aria-hidden="true" />
                    Copied tags
                  </>
                ) : (
                  <>
                    <Copy className="h-5 w-5" aria-hidden="true" />
                    Copy tags
                  </>
                )}
              </button>
            </div>
            <p className="mt-2 rounded-lg border border-[#E5E3DD] bg-white p-3 text-base text-[#1F2937]">
              {copy.tags.join(', ')}
            </p>
          </div>
        )}

        {clipboardFallback && (
          <div
            role="region"
            aria-label={`Copy ${clipboardFallback.label} manually`}
            className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-4"
          >
            <p className="text-base font-semibold text-[#92400E]">
              Your browser did not allow automatic copying. Select the {clipboardFallback.label} text
              below and press Ctrl+C (or Cmd+C on Mac):
            </p>
            <textarea
              readOnly
              rows={3}
              value={clipboardFallback.text}
              onFocus={(e) => e.currentTarget.select()}
              className="mt-2 w-full rounded-lg border border-[#D97706] bg-white p-3 text-base text-[#111827]"
            />
          </div>
        )}

        {/* Helpful details summary */}
        <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
          <p className="text-base font-semibold text-[#111827]">3. Details to select on {meta.name}</p>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-base text-[#374151]">
            {copy.checklist.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Step 2: Save or share photos */}
      {item.photos.length > 0 && (
        <div className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="text-lg font-bold text-[#111827]">
              4. Your photos ({item.photos.length})
            </h4>
            <button
              type="button"
              onClick={() => void handleDownloadAllPhotos()}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border-2 border-[#14532D] bg-white px-5 py-2.5 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
            >
              <Download className="h-5 w-5" aria-hidden="true" />
              Save photos
            </button>
          </div>
          {photoStatus && (
            <p role="status" aria-live="polite" className="mt-2 text-base text-[#14532D]">
              {photoStatus}
            </p>
          )}
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {item.photos.map((photo, idx) => (
              <div
                key={photo.id}
                className="overflow-hidden rounded-lg border border-[#E5E3DD] bg-[#FAFAF8]"
              >
                <PrivatePhotoImg
                  src={photo.url}
                  alt={photo.caption || `Item photograph ${idx + 1}`}
                  className="aspect-[4/3] w-full object-cover"
                />
                <div className="flex flex-wrap items-center gap-2 p-3">
                  <button
                    type="button"
                    onClick={() => void handleDownloadPhoto(photo.url, idx)}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#9CA3AF] bg-white px-3 py-2 text-sm font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Save photo {idx + 1}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSharePhoto(photo.url, idx)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#9CA3AF] bg-white px-3 py-2 text-sm font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                    Share
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 3: Open marketplace */}
      <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-[#E5E3DD] pt-6">
        <a
          href={meta.createListingUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#111827] px-6 py-3 text-base font-semibold text-white hover:bg-[#1F2937] whitespace-nowrap"
        >
          Open {meta.name}
          <ExternalLink className="h-5 w-5" aria-hidden="true" />
        </a>
        <p className="text-base text-[#4B5563]">
          Opens in a new tab. Your draft stays open here so you can paste the link once posted.
        </p>
      </div>

      {/* Step 4: Save resulting link */}
      <form
        onSubmit={(e) => void handleSaveLink(e)}
        className="mt-6 rounded-lg border border-[#D6D3CD] bg-[#FAFAF8] p-5"
      >
        <label
          htmlFor={`paste-url-${marketplace}`}
          className="block text-lg font-bold text-[#111827]"
        >
          5. Paste your {meta.name} listing link once posted
        </label>
        <p className="mt-1 text-base text-[#374151]">
          After posting on {meta.name}, copy the web address of your new listing and paste it here
          so you always know where to find it.
        </p>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            id={`paste-url-${marketplace}`}
            type="url"
            value={pastedUrl}
            onChange={(e) => {
              setPastedUrl(e.target.value);
              setUrlError('');
            }}
            placeholder={
              marketplace === 'vinted'
                ? 'https://www.vinted.co.uk/items/...'
                : `https://${meta.allowedHostnames[1] || meta.allowedHostnames[0]}/...`
            }
            aria-invalid={Boolean(urlError)}
            aria-describedby={urlError ? `url-error-${marketplace}` : undefined}
            className="min-h-[48px] flex-1 rounded-lg border border-[#9CA3AF] bg-white px-4 py-3 text-base text-[#111827]"
          />
          <button
            type="submit"
            disabled={savingUrl}
            className="min-h-[48px] rounded-lg bg-[#14532D] px-6 py-3 text-base font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-60 whitespace-nowrap"
          >
            {savingUrl ? 'Saving…' : 'Confirm I posted this'}
          </button>
        </div>

        {urlError && (
          <p
            id={`url-error-${marketplace}`}
            role="alert"
            className="mt-3 text-base font-medium text-[#991B1B]"
          >
            {urlError}
          </p>
        )}

        {savedNotice && (
          <p
            role="status"
            aria-live="polite"
            className="mt-3 text-base font-medium text-[#14532D]"
          >
            {savedNotice}
          </p>
        )}
      </form>
    </section>
  );
}
