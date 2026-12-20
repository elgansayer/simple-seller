import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, Save, Sparkles } from 'lucide-react';
import {
  DEFAULT_LISTING_INSTRUCTIONS,
  ListingInstructionState,
  ListingInstructionVersion,
} from '../domain/types';

interface ListingInstructionsEditorProps {
  instructions: ListingInstructionState;
  versions: ListingInstructionVersion[];
  onSaveGlobal: (newText: string, note: string) => Promise<void>;
  /** Provided when opened beside a specific draft item */
  itemOnlyInstructions?: string;
  onChangeItemOnlyInstructions?: (text: string) => void;
  onTryOnCurrentItem?: (instructionsText: string, itemOnlyText: string) => Promise<void>;
  tryingPreview?: boolean;
  onClose?: () => void;
  heading?: string;
}

export function ListingInstructionsEditor({
  instructions,
  versions,
  onSaveGlobal,
  itemOnlyInstructions,
  onChangeItemOnlyInstructions,
  onTryOnCurrentItem,
  tryingPreview = false,
  onClose,
  heading = 'Listing instructions',
}: ListingInstructionsEditorProps) {
  const [draftText, setDraftText] = useState(instructions.text);
  const [localItemNote, setLocalItemNote] = useState(itemOnlyInstructions ?? '');
  const [showMore, setShowMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    setDraftText(instructions.text);
  }, [instructions.text, instructions.versionNumber]);

  useEffect(() => {
    setLocalItemNote(itemOnlyInstructions ?? '');
  }, [itemOnlyInstructions]);

  const hasUnsavedChanges = draftText.trim() !== instructions.text.trim();

  const handleSave = async () => {
    const trimmed = draftText.trim();
    if (trimmed.length < 10) {
      setErrorMessage('Please write at least a short sentence so the drafter knows how to write.');
      return;
    }
    setErrorMessage('');
    setStatusMessage('');
    setSaving(true);
    try {
      await onSaveGlobal(trimmed, 'Updated by seller');
      setStatusMessage(
        'Saved your listing instructions. They will be used for future drafts without changing older drafts or live listings.',
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not save instructions right now.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreDefault = async () => {
    setErrorMessage('');
    setStatusMessage('');
    setDraftText(DEFAULT_LISTING_INSTRUCTIONS);
    setSaving(true);
    try {
      await onSaveGlobal(DEFAULT_LISTING_INSTRUCTIONS, 'Restored default instructions');
      setStatusMessage('Restored the default UK instructions. Older drafts were left untouched.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not restore defaults right now.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUseVersion = (text: string, versionNumber: number) => {
    setDraftText(text);
    setStatusMessage(
      `Loaded version ${versionNumber} into the box above. Click “Save instructions” to make it your current wording.`,
    );
  };

  return (
    <section
      aria-labelledby="listing-instructions-heading"
      className="rounded-xl border border-[#D6D3CD] bg-white p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="listing-instructions-heading" className="text-2xl font-bold text-[#111827]">
            {heading}
          </h2>
          <p className="mt-1 text-base text-[#374151]">
            Plain-English guidance for how your listings are written. Editing these instructions
            only changes wording and never posts anything by itself.
          </p>
          <p className="mt-1 text-sm text-[#4B5563]">
            Current saved version {instructions.versionNumber}
            {hasUnsavedChanges ? ' · Unsaved edits' : ''}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] rounded-lg border border-[#D6D3CD] bg-white px-5 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap shrink-0"
          >
            Done
          </button>
        )}
      </div>

      <div className="mt-5">
        <label
          htmlFor="global-listing-instructions"
          className="block text-base font-semibold text-[#111827]"
        >
          How your future listings should be written
        </label>
        <textarea
          id="global-listing-instructions"
          rows={8}
          value={draftText}
          onChange={(e) => {
            setDraftText(e.target.value);
            setStatusMessage('');
          }}
          maxLength={4000}
          className="mt-2 w-full rounded-lg border border-[#9CA3AF] bg-white p-4 text-lg leading-relaxed text-[#111827] focus:border-[#14532D]"
        />
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-4 text-base text-[#991B1B]"
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 rounded-lg border border-[#166534] bg-[#F0FDF4] p-4 text-base text-[#14532D]"
        >
          {statusMessage}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-6 py-3 text-base font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-60 whitespace-nowrap"
        >
          <Save className="h-5 w-5" aria-hidden="true" />
          {saving ? 'Saving…' : 'Save instructions'}
        </button>

        {onTryOnCurrentItem && (
          <button
            type="button"
            onClick={() => void onTryOnCurrentItem(draftText, localItemNote)}
            disabled={tryingPreview || saving}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border-2 border-[#14532D] bg-white px-6 py-3 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] disabled:opacity-60 whitespace-nowrap"
          >
            <Sparkles className="h-5 w-5" aria-hidden="true" />
            {tryingPreview ? 'Drafting preview…' : 'Try on this item'}
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleRestoreDefault()}
          disabled={saving}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-5 py-3 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] disabled:opacity-60 whitespace-nowrap"
        >
          <RotateCcw className="h-5 w-5" aria-hidden="true" />
          Restore default
        </button>
      </div>

      <div className="mt-6 border-t border-[#E5E3DD] pt-4">
        <button
          type="button"
          aria-expanded={showMore}
          onClick={() => setShowMore((prev) => !prev)}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-lg px-3 py-2 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE]"
        >
          {showMore ? (
            <ChevronUp className="h-5 w-5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-5 w-5" aria-hidden="true" />
          )}
          More options
        </button>

        {showMore && (
          <div className="mt-4 space-y-6">
            {onChangeItemOnlyInstructions && (
              <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
                <label
                  htmlFor="item-only-instructions"
                  className="block text-base font-semibold text-[#111827]"
                >
                  For this item only
                </label>
                <p className="mt-1 text-sm text-[#4B5563]">
                  Extra wording notes just for this one item. This will not change your saved
                  instructions for other items.
                </p>
                <textarea
                  id="item-only-instructions"
                  rows={3}
                  value={localItemNote}
                  onChange={(e) => {
                    setLocalItemNote(e.target.value);
                    onChangeItemOnlyInstructions(e.target.value);
                  }}
                  placeholder="For example: Mention that it matches the matching milk jug I am keeping."
                  maxLength={2000}
                  className="mt-3 w-full rounded-lg border border-[#9CA3AF] bg-white p-3.5 text-base text-[#111827]"
                />
              </div>
            )}

            <div>
              <h3 className="text-lg font-bold text-[#111827]">Previous versions</h3>
              {versions.length === 0 ? (
                <p className="mt-2 text-base text-[#4B5563]">
                  No earlier versions saved yet. Each time you save instructions, a copy is kept
                  here so you can go back.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-[#E5E3DD] rounded-lg border border-[#E5E3DD]">
                  {versions.map((ver) => (
                    <li
                      key={ver.id}
                      className="flex flex-wrap items-center justify-between gap-4 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-semibold text-[#111827]">
                          Version {ver.versionNumber}
                          <span className="ml-2 font-normal text-[#4B5563]">
                            · {ver.note || 'Saved copy'}
                          </span>
                        </p>
                        <p className="mt-1 line-clamp-2 text-sm text-[#4B5563]">{ver.text}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleUseVersion(ver.text, ver.versionNumber)}
                        className="min-h-[48px] rounded-lg border border-[#9CA3AF] bg-white px-4 py-2 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap shrink-0"
                      >
                        Load version {ver.versionNumber}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
