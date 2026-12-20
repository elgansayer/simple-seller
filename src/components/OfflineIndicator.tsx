import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-xl items-center gap-3 rounded-xl border border-[#D97706] bg-[#FFFBEB] px-4 py-3 text-sm font-semibold text-[#92400E] shadow-lg sm:text-base"
    >
      <WifiOff className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span>
        You appear to be offline. Any items already queued on the server will keep running, and your
        drafts will sync once signal returns.
      </span>
    </div>
  );
}
