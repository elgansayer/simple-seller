import { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  Heading2,
  Italic,
  List,
  Undo2,
} from 'lucide-react';
import { htmlToPlainText, sanitizeEbayHtml } from '../domain/htmlSanitizer';

interface EbayRichTextEditorProps {
  html: string;
  onChange?: (nextHtml: string) => void;
  readOnly?: boolean;
  label?: string;
  helperText?: string;
  openEbayUrl?: string;
  onClipboardFallback?: (label: string, text: string) => void;
}

export function EbayRichTextEditor({
  html,
  onChange,
  readOnly = false,
  label = 'eBay listing description',
  helperText = 'Click anywhere below to edit in plain English — formatting carries over to eBay.',
  openEbayUrl,
  onClipboardFallback,
}: EbayRichTextEditorProps) {
  const [mode, setMode] = useState<'visual' | 'html'>('visual');
  const [copiedMode, setCopiedMode] = useState<'formatted' | 'html' | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastEmittedHtmlRef = useRef<string>('');

  const safeHtml = sanitizeEbayHtml(html);

  // Sync external HTML updates into the contentEditable without clobbering active typing
  useEffect(() => {
    if (mode !== 'visual' || !editorRef.current) return;
    if (safeHtml !== lastEmittedHtmlRef.current && editorRef.current.innerHTML !== safeHtml) {
      editorRef.current.innerHTML = safeHtml;
      lastEmittedHtmlRef.current = safeHtml;
    }
  }, [safeHtml, mode]);

  const emitFromEditor = () => {
    if (!editorRef.current || !onChange) return;
    const cleaned = sanitizeEbayHtml(editorRef.current.innerHTML);
    lastEmittedHtmlRef.current = cleaned;
    onChange(cleaned);
  };

  const applyFormatCommand = (command: string, value?: string) => {
    if (readOnly || mode !== 'visual' || !editorRef.current) return;
    editorRef.current.focus();
    try {
      document.execCommand(command, false, value);
    } catch {
      // Older or restricted environments can ignore unsupported execCommand calls
    }
    emitFromEditor();
  };

  const handleCopyFormatted = async () => {
    const cleanHtml = sanitizeEbayHtml(html);
    const plain = htmlToPlainText(cleanHtml);
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const item = new ClipboardItem({
          'text/html': new Blob([cleanHtml], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
      setCopiedMode('formatted');
      window.setTimeout(() => setCopiedMode(null), 2500);
    } catch {
      try {
        await navigator.clipboard.writeText(plain);
        setCopiedMode('formatted');
        window.setTimeout(() => setCopiedMode(null), 2500);
      } catch {
        onClipboardFallback?.('eBay Description', plain);
      }
    }
  };

  const handleCopyRawHtml = async () => {
    const cleanHtml = sanitizeEbayHtml(html);
    try {
      await navigator.clipboard.writeText(cleanHtml);
      setCopiedMode('html');
      window.setTimeout(() => setCopiedMode(null), 2500);
    } catch {
      onClipboardFallback?.('eBay HTML', cleanHtml);
    }
  };

  return (
    <div className="rounded-lg border border-[#E5E3DD] bg-[#FAFAF8] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="block text-base font-bold text-[#111827]">{label}</span>
          {helperText && <p className="mt-0.5 text-sm text-[#4B5563]">{helperText}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Segmented Visual vs HTML view switch */}
          <div
            role="group"
            aria-label="Description view mode"
            className="inline-flex rounded-lg border border-[#D6D3CD] bg-[#F3F2EE] p-0.5"
          >
            <button
              type="button"
              aria-pressed={mode === 'visual'}
              onClick={() => setMode('visual')}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'visual'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              Visual editor
            </button>
            <button
              type="button"
              aria-pressed={mode === 'html'}
              onClick={() => setMode('html')}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'html'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Code2 className="h-4 w-4" aria-hidden="true" />
              HTML code
            </button>
          </div>

          <button
            type="button"
            onClick={() => void (mode === 'html' ? handleCopyRawHtml() : handleCopyFormatted())}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#14532D] px-4 py-2 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
          >
            {copiedMode === 'formatted' || copiedMode === 'html' ? (
              <>
                <Check className="h-5 w-5" aria-hidden="true" />
                {copiedMode === 'html' ? 'Copied HTML' : 'Copied description'}
              </>
            ) : (
              <>
                <Copy className="h-5 w-5" aria-hidden="true" />
                {mode === 'html' ? 'Copy HTML' : 'Copy description'}
              </>
            )}
          </button>

          {openEbayUrl && (
            <a
              href={openEbayUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
            >
              Open eBay UK
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      {mode === 'visual' ? (
        <div className="mt-3 overflow-hidden rounded-lg border border-[#D6D3CD] bg-white focus-within:border-[#14532D] focus-within:ring-2 focus-within:ring-[#14532D]/20">
          {!readOnly && onChange && (
            <div
              role="toolbar"
              aria-label="Text formatting tools"
              className="flex flex-wrap items-center gap-1.5 border-b border-[#E5E3DD] bg-[#F8F7F4] px-3 py-2"
            >
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormatCommand('formatBlock', 'h3')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#D6D3CD] bg-white px-3 py-1 text-sm font-semibold text-[#111827] hover:bg-[#F0FDF4] hover:border-[#14532D]"
                title="Make heading"
              >
                <Heading2 className="h-4 w-4" aria-hidden="true" />
                Heading
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormatCommand('bold')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#D6D3CD] bg-white px-3 py-1 text-sm font-semibold text-[#111827] hover:bg-[#F0FDF4] hover:border-[#14532D]"
                title="Bold"
              >
                <Bold className="h-4 w-4" aria-hidden="true" />
                Bold
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormatCommand('italic')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#D6D3CD] bg-white px-3 py-1 text-sm font-semibold text-[#111827] hover:bg-[#F0FDF4] hover:border-[#14532D]"
                title="Italic"
              >
                <Italic className="h-4 w-4" aria-hidden="true" />
                Italic
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormatCommand('insertUnorderedList')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#D6D3CD] bg-white px-3 py-1 text-sm font-semibold text-[#111827] hover:bg-[#F0FDF4] hover:border-[#14532D]"
                title="Bullet list"
              >
                <List className="h-4 w-4" aria-hidden="true" />
                Bullets
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormatCommand('undo')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#D6D3CD] bg-white px-3 py-1 text-sm font-semibold text-[#374151] hover:bg-[#F3F2EE]"
                title="Undo last edit"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
                Undo
              </button>
            </div>
          )}

          <div
            ref={editorRef}
            role="textbox"
            aria-multiline="true"
            aria-label={label}
            contentEditable={!readOnly && Boolean(onChange)}
            suppressContentEditableWarning
            onInput={emitFromEditor}
            onBlur={emitFromEditor}
            onPaste={(e) => {
              if (readOnly || !onChange) return;
              e.preventDefault();
              const plain = e.clipboardData.getData('text/plain');
              try {
                document.execCommand('insertText', false, plain);
              } catch {
                // Fallback if insertText is unsupported
              }
              emitFromEditor();
            }}
            className="min-h-[180px] max-h-[380px] overflow-y-auto p-4 text-base leading-relaxed text-[#1F2937] focus:outline-none [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-[#111827] [&_h2:first-child]:mt-0 [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:text-lg [&_h3]:font-bold [&_h3]:text-[#111827] [&_h3:first-child]:mt-0 [&_h4]:mt-2.5 [&_h4]:mb-1 [&_h4]:text-base [&_h4]:font-bold [&_h4]:text-[#111827] [&_p]:my-2 [&_p:first-child]:mt-0 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-6 [&_strong]:font-bold [&_strong]:text-[#111827] [&_b]:font-bold [&_b]:text-[#111827] [&_hr]:my-3 [&_hr]:border-[#E5E3DD]"
          />
        </div>
      ) : (
        <div className="mt-3">
          <label htmlFor="ebay-raw-html-textarea" className="sr-only">
            eBay HTML source code
          </label>
          <textarea
            id="ebay-raw-html-textarea"
            rows={10}
            readOnly={readOnly || !onChange}
            value={safeHtml}
            onChange={(e) => {
              const cleaned = sanitizeEbayHtml(e.target.value);
              lastEmittedHtmlRef.current = cleaned;
              onChange?.(cleaned);
            }}
            className="w-full rounded-lg border border-[#D6D3CD] bg-white p-4 font-mono text-sm leading-relaxed text-[#1F2937] focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#14532D]/20"
          />
        </div>
      )}
    </div>
  );
}
