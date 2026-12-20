import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  HelpCircle,
  PoundSterling,
  RefreshCw,
  Tag,
} from 'lucide-react';
import {
  GeneratedDraftProposal,
  MARKETPLACE_META,
  MarketplaceId,
} from '../domain/types';
import { EbayRichTextEditor } from './EbayRichTextEditor';

interface MultiPlatformCopyPackProps {
  proposal: GeneratedDraftProposal;
  generating: boolean;
  onApplySuggestedPrice: (priceGbp: number) => void;
  onSubmitClarifyingAnswers: (answers: string) => Promise<void>;
  onUpdateEbayTitle?: (title: string) => void;
  onUpdateEbayHtml?: (htmlBody: string) => void;
}

type CopyTab = 'ebay' | 'facebook' | 'vinted' | 'gumtree';

export function MultiPlatformCopyPack({
  proposal,
  generating,
  onApplySuggestedPrice,
  onSubmitClarifyingAnswers,
  onUpdateEbayTitle,
  onUpdateEbayHtml,
}: MultiPlatformCopyPackProps) {
  const [activeTab, setActiveTab] = useState<CopyTab>('ebay');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clipboardFallback, setClipboardFallback] = useState<{
    label: string;
    text: string;
  } | null>(null);
  const [answersText, setAnswersText] = useState('');

  const handleCopy = async (key: string, label: string, text: string) => {
    setClipboardFallback(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2500);
    } catch {
      setClipboardFallback({ label, text });
    }
  };

  const handleAnswersSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!answersText.trim()) return;
    await onSubmitClarifyingAnswers(answersText.trim());
    setAnswersText('');
  };

  const pricing = proposal.pricingGuidance;
  const flawNote = proposal.privateFlawReminder || proposal.suggestedDefectsNote;

  const tabs: Array<{ id: CopyTab; label: string }> = [
    { id: 'ebay', label: 'eBay UK' },
    { id: 'facebook', label: 'Facebook Marketplace' },
    { id: 'vinted', label: 'Vinted UK' },
    { id: 'gumtree', label: 'Gumtree UK' },
  ];

  const openUrl = (mp: MarketplaceId) => MARKETPLACE_META[mp].createListingUrl;

  return (
    <div className="space-y-6">
      {/* Phase 1 Clarifying Questions (vital missing specs only) */}
      {proposal.missingQuestions.length > 0 && (
        <section
          aria-labelledby="clarifying-questions-heading"
          className="rounded-xl border-2 border-[#14532D] bg-[#F0FDF4] p-6"
        >
          <div className="flex items-start gap-3">
            <HelpCircle className="mt-0.5 h-6 w-6 shrink-0 text-[#14532D]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h3 id="clarifying-questions-heading" className="text-xl font-bold text-[#14532D]">
                Quick questions to sharpen your listings
              </h3>
              <p className="mt-1 text-base text-[#1F2937]">
                These details weren’t clear in the photos. Answer any you know below to regenerate
                your listings with zero guesswork (no need to mention condition or postage).
              </p>
              <ul className="mt-3 list-disc space-y-1.5 pl-6 text-base font-medium text-[#111827]">
                {proposal.missingQuestions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>

              <form onSubmit={(e) => void handleAnswersSubmit(e)} className="mt-4 space-y-3">
                <label htmlFor="clarifying-answers-input" className="sr-only">
                  Your answers to the questions above
                </label>
                <textarea
                  id="clarifying-answers-input"
                  rows={2}
                  value={answersText}
                  onChange={(e) => setAnswersText(e.target.value)}
                  placeholder="Type your answers here, e.g. Model RD60, height 18cm, mains lead included…"
                  className="w-full rounded-lg border border-[#14532D] bg-white p-3.5 text-base text-[#111827]"
                />
                <button
                  type="submit"
                  disabled={generating || !answersText.trim()}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-50"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {generating ? 'Updating all listings…' : 'Update all listings with my answers'}
                </button>
              </form>
            </div>
          </div>
        </section>
      )}

      {/* Phase 2: Ready-to-Paste Multi-Platform Listing Pack */}
      <section
        aria-labelledby="multi-platform-pack-heading"
        className="space-y-5 rounded-xl border border-[#D6D3CD] bg-white p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="multi-platform-pack-heading" className="text-2xl font-bold text-[#111827]">
              Ready-to-paste listings
              {proposal.isBundle && (
                <span className="ml-2 text-base font-semibold text-[#14532D]">
                  · Job Lot / Bundle
                </span>
              )}
            </h3>
            <p className="mt-1 text-base text-[#374151]">
              Tailored listings for eBay UK, Facebook Marketplace (+ 20 tags), Vinted UK (no
              hashtags), and Gumtree UK — edit straight here or copy across.
            </p>
          </div>
        </div>

        {/* Platform tabs */}
        <div
          role="tablist"
          aria-label="Choose marketplace copy format"
          className="flex flex-wrap gap-2 rounded-xl border border-[#D6D3CD] bg-[#F3F2EE] p-1.5"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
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

        {/* Tab 1: eBay UK (Visual Editor + Optional HTML View) */}
        {activeTab === 'ebay' && proposal.ebayHtml && (
          <div className="space-y-4">
            <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label
                  htmlFor="ebay-pack-title-input"
                  className="text-base font-bold text-[#111827]"
                >
                  eBay Title ({proposal.ebayHtml.title.length} / 80 characters)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy('ebay-title', 'eBay Title', proposal.ebayHtml!.title)
                  }
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#14532D] px-4 py-2 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                >
                  {copiedKey === 'ebay-title' ? (
                    <>
                      <Check className="h-5 w-5" aria-hidden="true" />
                      Copied title
                    </>
                  ) : (
                    <>
                      <Copy className="h-5 w-5" aria-hidden="true" />
                      Copy eBay title
                    </>
                  )}
                </button>
              </div>
              {onUpdateEbayTitle ? (
                <input
                  id="ebay-pack-title-input"
                  type="text"
                  maxLength={80}
                  value={proposal.ebayHtml.title}
                  onChange={(e) => onUpdateEbayTitle(e.target.value)}
                  className="mt-2 min-h-[48px] w-full rounded-lg border border-[#D6D3CD] bg-white px-4 py-2.5 text-lg font-medium text-[#111827] focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#14532D]/20"
                />
              ) : (
                <p className="mt-2 text-lg font-medium text-[#111827]">{proposal.ebayHtml.title}</p>
              )}
            </div>

            <EbayRichTextEditor
              html={proposal.ebayHtml.htmlBody}
              onChange={onUpdateEbayHtml}
              label="eBay listing description"
              helperText="Edit straight in the box below — headings and bullet points carry over when you post to eBay."
              openEbayUrl={openUrl('ebay')}
              onClipboardFallback={(label, text) => setClipboardFallback({ label, text })}
            />
          </div>
        )}

        {/* Tab 2: Facebook Marketplace */}
        {activeTab === 'facebook' && proposal.facebookListing && (
          <div className="space-y-4">
            <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-base font-bold text-[#111827]">
                  Facebook Title ({proposal.facebookListing.title.length} / 65 characters)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy('fb-title', 'Facebook Title', proposal.facebookListing!.title)
                  }
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                >
                  {copiedKey === 'fb-title' ? (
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
              <p className="mt-2 text-lg font-medium text-[#111827]">
                {proposal.facebookListing.title}
              </p>
            </div>

            <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-base font-bold text-[#111827]">
                  Facebook Marketplace Description
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        'fb-body',
                        'Facebook Description',
                        proposal.facebookListing!.body,
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                  >
                    {copiedKey === 'fb-body' ? (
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
                  <a
                    href={openUrl('facebook')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                  >
                    Open Facebook Marketplace
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>
              <p className="mt-3 whitespace-pre-wrap rounded-lg border border-[#D6D3CD] bg-white p-4 text-base leading-relaxed text-[#1F2937]">
                {proposal.facebookListing.body}
              </p>
            </div>

            {proposal.facebookListing.tags.length > 0 && (
              <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-base font-bold text-[#111827]">
                    <Tag className="h-5 w-5 text-[#14532D]" aria-hidden="true" />
                    Tags ({proposal.facebookListing.tags.length} comma-separated keywords)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        'fb-tags',
                        'Facebook Tags',
                        proposal.facebookListing!.tags.join(', '),
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border-2 border-[#14532D] bg-white px-5 py-2.5 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
                  >
                    {copiedKey === 'fb-tags' ? (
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
                <p className="mt-2 rounded-lg border border-[#D6D3CD] bg-white p-3.5 text-base text-[#1F2937]">
                  {proposal.facebookListing.tags.join(', ')}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Vinted UK */}
        {activeTab === 'vinted' && proposal.vintedListing && (
          <div className="space-y-4">
            <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-base font-bold text-[#111827]">
                  Vinted Title ({proposal.vintedListing.title.length} / 60 characters)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy('vinted-title', 'Vinted Title', proposal.vintedListing!.title)
                  }
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                >
                  {copiedKey === 'vinted-title' ? (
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
              <p className="mt-2 text-lg font-medium text-[#111827]">
                {proposal.vintedListing.title}
              </p>
            </div>

            <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-base font-bold text-[#111827]">
                  Vinted Description (natural keywords, zero hashtags)
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        'vinted-body',
                        'Vinted Description',
                        proposal.vintedListing!.body,
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                  >
                    {copiedKey === 'vinted-body' ? (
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
                  <a
                    href={openUrl('vinted')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                  >
                    Open Vinted UK
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>
              <p className="mt-3 whitespace-pre-wrap rounded-lg border border-[#D6D3CD] bg-white p-4 text-base leading-relaxed text-[#1F2937]">
                {proposal.vintedListing.body}
              </p>
            </div>
          </div>
        )}

        {/* Tab 4: Gumtree UK */}
        {activeTab === 'gumtree' && proposal.gumtreeListing && (
          <div className="space-y-4">
            <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-base font-bold text-[#111827]">
                  Gumtree Title ({proposal.gumtreeListing.title.length} / 70 characters)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      'gumtree-title',
                      'Gumtree Title',
                      proposal.gumtreeListing!.title,
                    )
                  }
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                >
                  {copiedKey === 'gumtree-title' ? (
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
              <p className="mt-2 text-lg font-medium text-[#111827]">
                {proposal.gumtreeListing.title}
              </p>
            </div>

            <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-base font-bold text-[#111827]">Gumtree UK Description</span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        'gumtree-body',
                        'Gumtree Description',
                        proposal.gumtreeListing!.body,
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
                  >
                    {copiedKey === 'gumtree-body' ? (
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
                  <a
                    href={openUrl('gumtree')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                  >
                    Open Gumtree UK
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>
              <p className="mt-3 whitespace-pre-wrap rounded-lg border border-[#D6D3CD] bg-white p-4 text-base leading-relaxed text-[#1F2937]">
                {proposal.gumtreeListing.body}
              </p>
            </div>
          </div>
        )}

        {clipboardFallback && (
          <div className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-4">
            <p className="text-base font-semibold text-[#92400E]">
              Select the {clipboardFallback.label} text below and press Ctrl+C (or Cmd+C):
            </p>
            <textarea
              readOnly
              rows={4}
              value={clipboardFallback.text}
              onFocus={(e) => e.currentTarget.select()}
              className="mt-2 w-full rounded-lg border border-[#D97706] bg-white p-3 font-mono text-sm text-[#111827]"
            />
          </div>
        )}
      </section>

      {/* Live UK Pricing Guidance & Private Seller Flaw Note */}
      {pricing && (
        <section
          aria-labelledby="pricing-guidance-heading"
          className="space-y-5 rounded-xl border border-[#D6D3CD] bg-white p-6"
        >
          <div className="flex items-start gap-3">
            <PoundSterling className="mt-0.5 h-6 w-6 shrink-0 text-[#14532D]" aria-hidden="true" />
            <div>
              <h3 id="pricing-guidance-heading" className="text-2xl font-bold text-[#111827]">
                Live UK pricing guidance
              </h3>
              {pricing.marketSummary && (
                <p className="mt-1 text-base text-[#374151]">{pricing.marketSummary}</p>
              )}
            </div>
          </div>

          {/* Buy It Now tiers with 1-click Apply */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {[
              {
                label: 'Buy It Now · Quick Sale',
                value: pricing.buyItNowQuickSale,
                num: pricing.suggestedQuickSaleGbp,
              },
              {
                label: 'Buy It Now · Market Average',
                value: pricing.buyItNowMarketAverage,
                num: pricing.suggestedMarketAverageGbp,
                featured: true,
              },
              {
                label: 'Buy It Now · Top End',
                value: pricing.buyItNowTopEnd,
                num: pricing.suggestedTopEndGbp,
              },
            ].map((tier) => (
              <div
                key={tier.label}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-4 ${
                  tier.featured
                    ? 'border-2 border-[#14532D] bg-[#F0FDF4]'
                    : 'border-[#E5E3DD] bg-[#FAFAF8]'
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-[#4B5563]">{tier.label}</p>
                  <p className="mt-1 font-mono text-xl font-bold text-[#111827] tabular-nums">
                    {tier.value || 'Check live listings'}
                  </p>
                </div>
                {tier.num > 0 && (
                  <button
                    type="button"
                    onClick={() => onApplySuggestedPrice(tier.num)}
                    className="min-h-[44px] w-full rounded-lg border border-[#14532D] bg-white px-3 py-2 text-base font-semibold text-[#14532D] hover:bg-[#14532D] hover:text-white transition-colors"
                  >
                    Use £{tier.num.toFixed(2)}
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Channel-specific pricing breakdown */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5E3DD] bg-[#FAFAF8] p-4 sm:grid-cols-2">
            <div>
              <p className="text-sm font-semibold text-[#4B5563]">eBay Auction</p>
              <p className="mt-0.5 text-base font-medium text-[#111827]">
                Start: {pricing.ebayAuctionStart || '—'} · Expected hammer:{' '}
                {pricing.ebayAuctionExpected || '—'}
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#4B5563]">Vinted UK</p>
              <p className="mt-0.5 text-base font-medium text-[#111827]">
                {pricing.vintedPrice || '—'}
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#4B5563]">Facebook Marketplace</p>
              <p className="mt-0.5 text-base font-medium text-[#111827]">
                {pricing.facebookMarketplacePrice || '—'}
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#4B5563]">Gumtree UK</p>
              <p className="mt-0.5 text-base font-medium text-[#111827]">
                {pricing.gumtreePrice || '—'}
              </p>
            </div>
          </div>

          {/* Grounding web search sources */}
          {pricing.sources.length > 0 && (
            <div className="border-t border-[#E5E3DD] pt-4">
              <p className="text-sm font-bold text-[#374151]">
                Live UK listings checked during price search:
              </p>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm">
                {pricing.sources.map((src) => (
                  <li key={src.uri}>
                    <a
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#14532D] underline underline-offset-2 hover:text-[#0F3F22]"
                    >
                      {src.title}
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Private Seller Note (Visible Flaws — kept separate from public copy) */}
          {flawNote && (
            <div
              role="note"
              className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-4 text-[#92400E]"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-base font-bold">
                    Private seller reminder — visible wear spotted
                  </p>
                  <p className="mt-1 text-base">{flawNote}</p>
                  <p className="mt-1 text-sm">
                    Remember to choose the matching condition in each marketplace’s dropdown — this
                    reminder is private and was kept out of the public listing wording.
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
