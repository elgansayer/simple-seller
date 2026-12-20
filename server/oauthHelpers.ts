import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;

interface PendingStateEntry {
  uid: string;
  nonceHash: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __simpleSellerOAuthStates?: Map<string, PendingStateEntry>;
};

const pendingStates = (globalStore.__simpleSellerOAuthStates ??= new Map());

export const STATE_COOKIE_NAME = 'ss_ebay_oauth_nonce';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  requestHostHeader?: string | undefined,
): boolean {
  if (!originHeader) return false;
  if (originHeader === getExpectedOrigin() || originHeader === 'http://localhost:3000') {
    return true;
  }
  if (requestHostHeader) {
    const cleanHost = requestHostHeader.split(',')[0].trim();
    if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(cleanHost)) {
      return originHeader === `https://${cleanHost}` || originHeader === `http://${cleanHost}`;
    }
  }
  return false;
}

export function getCallbackUrl(): string {
  return `${getAppUrl()}/auth/callback`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createEbayOAuthState(uid: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    uid,
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeEbayOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): {
  valid: boolean;
  uid?: string;
  reason?: 'missing_state' | 'missing_cookie' | 'expired_or_unknown_state' | 'cookie_mismatch';
} {
  if (!incomingState) return { valid: false, reason: 'missing_state' };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false, reason: 'expired_or_unknown_state' };
  if (!cookieNonce) {
    // Do not throw away state blindly until we report the cookie issue, or consume once to prevent replay
    pendingStates.delete(incomingState);
    return { valid: false, reason: 'missing_cookie' };
  }
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false, reason: 'expired_or_unknown_state' };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return { valid: false, reason: 'cookie_mismatch' };
  }
  return { valid: true, uid: entry.uid };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const safeError = errorMessage || 'Could not connect eBay. Please try again.';
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'ebay' }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider: 'ebay',
        error: safeError,
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const heading = success ? 'eBay account connected' : 'eBay connection did not complete';
  const body = success
    ? 'This window will close automatically and return you to Simple Seller.'
    : 'Please read the reason below, then close this window and try again.';

  const autoCloseScript = success
    ? `setTimeout(function () { try { window.close(); } catch (e) {} }, 350);`
    : '';

  const errorBlock = success
    ? ''
    : `<div class="err"><strong>Reason:</strong> ${escapeHtml(safeError)}</div>`;

  return `<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <title>${heading}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; font-size: 18px; line-height: 1.5; padding: 32px; color: #111827; background: #FAFAF8; max-width: 560px; margin: 0 auto; }
      .err { margin-top: 16px; padding: 14px 16px; border-radius: 8px; border: 1px solid #DC2626; background: #FEF2F2; color: #991B1B; font-size: 16px; word-break: break-word; }
      button, a { display: inline-block; margin-top: 20px; margin-right: 12px; padding: 12px 20px; border-radius: 8px; font-size: 16px; font-weight: 600; text-decoration: none; cursor: pointer; }
      button { background: #14532D; color: #fff; border: none; }
      a { background: #fff; color: #111827; border: 1px solid #9CA3AF; }
    </style>
  </head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var ch = new BroadcastChannel('simple_seller_oauth');
            ch.postMessage(msg);
            ch.close();
          }
        } catch (e) {}
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
          }
        } catch (e) {}
        ${autoCloseScript}
      })();
    </script>
    <h1>${heading}</h1>
    <p>${body}</p>
    ${errorBlock}
    <button type="button" onclick="window.close()">Close this window</button>
    <a href="/">Return to Simple Seller</a>
  </body>
</html>`;
}
