// Safe allowlist sanitizer & plain-text converter for eBay UK listing descriptions.
// Strips scripts, event handlers, inline styles, and unsafe URLs while preserving
// clean formatting (headings, paragraphs, bold, italic, lists, line breaks).

const ALLOWED_TAGS = new Set([
  'h2',
  'h3',
  'h4',
  'p',
  'br',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'hr',
  'div',
]);

const VOID_TAGS = new Set(['br', 'hr']);

const DANGEROUS_BLOCK_RE =
  /<\s*(script|style|iframe|object|embed|svg|math|form|input|button|textarea|select|meta|link|base)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;

const DANGEROUS_SELF_CLOSING_RE =
  /<\s*(script|style|iframe|object|embed|svg|math|form|input|button|textarea|select|meta|link|base)\b[^>]*\/?>/gi;

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;

export function sanitizeEbayHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';

  const withoutDangerous = rawHtml
    .replace(HTML_COMMENT_RE, '')
    .replace(DANGEROUS_BLOCK_RE, '')
    .replace(DANGEROUS_SELF_CLOSING_RE, '');

  // Strip all attributes from allowed tags and remove disallowed tags (keeping their inner text).
  const cleaned = withoutDangerous.replace(
    /<(\/?)\s*([a-zA-Z0-9]+)(?:\s+[^>]*)?(\/?)>/g,
    (_match, closingSlash: string, rawTag: string, selfSlash: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        return '';
      }
      if (VOID_TAGS.has(tag)) {
        return closingSlash ? '' : `<${tag}>`;
      }
      if (closingSlash) {
        return `</${tag}>`;
      }
      if (selfSlash) {
        return '';
      }
      return `<${tag}>`;
    },
  );

  return cleaned.trim();
}

export function htmlToPlainText(html: string): string {
  if (!html || typeof html !== 'string') return '';
  return sanitizeEbayHtml(html)
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li\s*>/gi, '• ')
    .replace(/<\s*\/(p|div|h2|h3|h4|li|ul|ol)\s*>/gi, '\n')
    .replace(/<\s*hr\s*\/?>/gi, '\n---\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function plainTextToEbayHtml(text: string): string {
  if (!text || typeof text !== 'string') return '';
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const blocks = escaped.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return blocks
    .map((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const isBulletBlock = lines.length > 0 && lines.every((l) => /^[•*-]\s+/.test(l));
      if (isBulletBlock) {
        return `<ul>${lines.map((l) => `<li>${l.replace(/^[•*-]\s+/, '')}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.join('<br>')}</p>`;
    })
    .join('\n');
}
