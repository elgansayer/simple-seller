import { useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'card';
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isFirefoxAndroid, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [installNotice, setInstallNotice] = useState('');

  const handleInstallClick = async () => {
    if (isInstallable) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        setInstallNotice('Simple Seller is being added to your home screen.');
      }
      return;
    }
    setShowGuide(true);
  };

  if (variant === 'compact') {
    if (isInstalled) return null;
    if (!isInstallable && !isIOS && !isFirefoxAndroid) return null;

    return (
      <>
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#14532D] bg-[#F0FDF4] px-3.5 py-2 text-sm font-semibold text-[#14532D] hover:bg-[#DCFCE7] sm:min-h-[48px] sm:px-4 sm:text-base whitespace-nowrap shrink-0"
        >
          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Install app</span>
        </button>

        {showGuide && (
          <InstallGuideModal
            isIOS={isIOS}
            isFirefoxAndroid={isFirefoxAndroid}
            onClose={() => setShowGuide(false)}
          />
        )}
      </>
    );
  }

  // Full Settings card variant
  return (
    <div className="rounded-xl border border-[#E5E3DD] bg-[#FAFAF8] p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Smartphone className="mt-0.5 h-6 w-6 shrink-0 text-[#14532D]" aria-hidden="true" />
          <div>
            <p className="text-lg font-bold text-[#111827]">
              {isInstalled ? 'Installed as an app on this device' : 'Install Simple Seller on your phone'}
            </p>
            <p className="mt-1 text-base text-[#374151]">
              {isInstalled
                ? 'You are running Simple Seller in full-screen app mode with instant launch from your home screen.'
                : 'Add Simple Seller to your home screen so it opens full-screen like a native app without browser bars.'}
            </p>
            {installNotice && (
              <p role="status" className="mt-2 text-sm font-semibold text-[#14532D]">
                {installNotice}
              </p>
            )}
          </div>
        </div>

        <div className="shrink-0">
          {isInstalled ? (
            <span className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#166534] bg-[#F0FDF4] px-4 py-2 text-sm font-semibold text-[#14532D] whitespace-nowrap">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              App installed
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void handleInstallClick()}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] whitespace-nowrap"
            >
              {isIOS ? (
                <Share className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              {isInstallable
                ? 'Install app'
                : isIOS
                  ? 'Add to iPhone Home Screen'
                  : 'How to install app'}
            </button>
          )}
        </div>
      </div>

      {showGuide && (
        <InstallGuideModal
          isIOS={isIOS}
          isFirefoxAndroid={isFirefoxAndroid}
          onClose={() => setShowGuide(false)}
        />
      )}
    </div>
  );
}

function InstallGuideModal({
  isIOS,
  isFirefoxAndroid,
  onClose,
}: {
  isIOS: boolean;
  isFirefoxAndroid: boolean;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-guide-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#D6D3CD] bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 id="install-guide-title" className="text-xl font-bold text-[#111827]">
            {isIOS
              ? 'Install on iPhone or iPad'
              : isFirefoxAndroid
                ? 'Install from Firefox on Android'
                : 'Add Simple Seller to your device'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#D6D3CD] bg-white text-[#111827] hover:bg-[#F3F2EE]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {isIOS ? (
          <ol className="mt-4 space-y-3 text-base text-[#374151]">
            <li>
              <strong className="text-[#111827]">1.</strong> Tap the{' '}
              <strong className="text-[#111827]">Share</strong> button at the bottom of Safari.
            </li>
            <li>
              <strong className="text-[#111827]">2.</strong> Scroll down and tap{' '}
              <strong className="text-[#111827]">Add to Home Screen</strong>.
            </li>
            <li>
              <strong className="text-[#111827]">3.</strong> Tap{' '}
              <strong className="text-[#111827]">Add</strong> — Simple Seller will appear on your
              home screen like a regular app.
            </li>
          </ol>
        ) : isFirefoxAndroid ? (
          <ol className="mt-4 space-y-3 text-base text-[#374151]">
            <li>
              <strong className="text-[#111827]">1.</strong> Tap the three-dot menu in the top-right
              or bottom-right of Firefox.
            </li>
            <li>
              <strong className="text-[#111827]">2.</strong> Tap{' '}
              <strong className="text-[#111827]">Install</strong> (or{' '}
              <strong className="text-[#111827]">Add app to Home screen</strong>).
            </li>
            <li>
              <strong className="text-[#111827]">3.</strong> Tap{' '}
              <strong className="text-[#111827]">Add</strong> to open Simple Seller full-screen from
              your home screen.
            </li>
          </ol>
        ) : (
          <ol className="mt-4 space-y-3 text-base text-[#374151]">
            <li>
              <strong className="text-[#111827]">1.</strong> Open your browser menu (three dots in
              Chrome, Edge, or Android browser).
            </li>
            <li>
              <strong className="text-[#111827]">2.</strong> Choose{' '}
              <strong className="text-[#111827]">Install app</strong> or{' '}
              <strong className="text-[#111827]">Add to Home screen</strong>.
            </li>
            <li>
              <strong className="text-[#111827]">3.</strong> Confirm to add Simple Seller as a
              standalone app icon.
            </li>
          </ol>
        )}

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-lg bg-[#14532D] px-5 py-2 text-base font-semibold text-white hover:bg-[#0F3F22]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
