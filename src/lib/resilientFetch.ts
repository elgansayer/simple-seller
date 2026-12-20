export function isRetryableNetworkError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /NetworkError|Failed to fetch|Load failed|network|connection|timeout|ECONNRESET|ERR_NETWORK/i.test(
    msg,
  );
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 502 || status === 503 || status === 504;
}

function waitUntilTabActiveAndOnline(maxWaitMs = 15000): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve();
  }
  const onlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
  const visibleNow = document.visibilityState !== 'hidden';
  if (onlineNow && visibleNow) return Promise.resolve();

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
      window.clearTimeout(timer);
      resolve();
    };
    const check = () => {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      const visible = document.visibilityState !== 'hidden';
      if (online && visible) finish();
    };
    const timer = window.setTimeout(finish, maxWaitMs);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ResilientFetchOptions {
  maxRetries?: number;
  baseDelayMs?: number;
}

/**
 * Fetch wrapper designed for mobile web apps:
 * - If Android/iOS interrupts a request while the camera or gallery is open, waits until
 *   the browser tab is visible & online again and retries automatically with backoff.
 * - Retries transient 502/503/504 gateway blips cleanly.
 */
export async function resilientFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: ResilientFetchOptions,
): Promise<Response> {
  const maxRetries = options?.maxRetries ?? 4;
  const baseDelayMs = options?.baseDelayMs ?? 750;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0) {
      await waitUntilTabActiveAndOnline(15000);
      await sleep(Math.min(5000, baseDelayMs * Math.pow(1.8, attempt - 1)));
    }

    try {
      const response = await fetch(input, init);
      if (attempt < maxRetries && isRetryableHttpStatus(response.status)) {
        continue;
      }
      return response;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableNetworkError(err)) {
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Network connection was interrupted. Please try again.');
}
