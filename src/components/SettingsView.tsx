import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  Images,
  Link2,
  Monitor,
  Moon,
  Save,
  ShieldCheck,
  Sun,
  Trash2,
  Unlink,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import {
  EbayConnectionStatus,
  ListingInstructionState,
  ListingInstructionVersion,
  MARKETPLACE_META,
  PostageType,
  SellerSettings,
  TriState,
} from '../domain/types';
import { getAuthHeader } from '../lib/firebase';
import { playPublishSuccessChime } from '../lib/publishSound';
import {
  PhotoSourcePreference,
  ThemePreference,
  UserPreferences,
} from '../lib/userPreferences';
import { ListingInstructionsEditor } from './ListingInstructionsEditor';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  userDisplayName: string;
  userEmail: string;
  settings: SellerSettings;
  instructions: ListingInstructionState;
  instructionVersions: ListingInstructionVersion[];
  ebayStatus: EbayConnectionStatus;
  userPrefs: UserPreferences;
  onUpdateUserPrefs: (patch: Partial<UserPreferences>) => void;
  onSaveSettings: (next: SellerSettings) => Promise<void>;
  onSaveGlobalInstructions: (text: string, note: string) => Promise<void>;
  onRefreshEbayStatus: () => Promise<void>;
  onDeleteAccountData: () => Promise<void>;
}

export function SettingsView({
  userDisplayName,
  userEmail,
  settings,
  instructions,
  instructionVersions,
  ebayStatus,
  userPrefs,
  onUpdateUserPrefs,
  onSaveSettings,
  onSaveGlobalInstructions,
  onRefreshEbayStatus,
  onDeleteAccountData,
}: SettingsViewProps) {
  const [form, setForm] = useState<SellerSettings>(settings);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [defaultsNotice, setDefaultsNotice] = useState('');
  const [defaultsError, setDefaultsError] = useState('');
  const [soundTestNotice, setSoundTestNotice] = useState('');

  const [connectingEbay, setConnectingEbay] = useState(false);
  const [showEbaySetupHelp, setShowEbaySetupHelp] = useState(false);
  const [copiedField, setCopiedField] = useState<'callback' | 'privacy' | 'runame' | null>(null);
  const [ebayError, setEbayError] = useState('');
  const [ebayNotice, setEbayNotice] = useState('');
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const handleOAuthPayload = (payload: { type?: string; provider?: string; error?: string }) => {
      if (payload?.provider !== 'ebay') return;
      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingEbay(false);
        setEbayError('');
        setEbayNotice('Your eBay UK account is now connected.');
        void onRefreshEbayStatus();
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingEbay(false);
        setEbayError(payload.error || 'Could not complete eBay connection.');
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      handleOAuthPayload(event.data as { type?: string; provider?: string; error?: string });
    };

    window.addEventListener('message', handleMessage);
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('simple_seller_oauth');
        channel.onmessage = (evt) => {
          handleOAuthPayload(evt.data as { type?: string; provider?: string; error?: string });
        };
      }
    } catch {
      // BroadcastChannel unavailable
    }

    return () => {
      window.removeEventListener('message', handleMessage);
      channel?.close();
      stopPolling();
    };
  }, [onRefreshEbayStatus]);

  const handleConnectEbay = async () => {
    setEbayError('');
    setEbayNotice('');
    if (!ebayStatus.configured) {
      setShowEbaySetupHelp((prev) => !prev);
      return;
    }
    setConnectingEbay(true);
    try {
      const headers = await getAuthHeader();
      const resp = await fetch('/api/auth/ebay/url', {
        credentials: 'include',
        headers,
      });
      const data = (await resp.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || 'eBay connection is not available yet.');
      }

      const popup = window.open(data.url, 'ebay_connect_popup', 'width=640,height=740');
      if (!popup) {
        setConnectingEbay(false);
        setEbayError(
          'Your browser blocked the eBay sign-in window. Please allow pop-ups for this site and click Connect eBay account again.',
        );
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingEbay(false);
        void onRefreshEbayStatus();
      }, 500);
    } catch (err) {
      setConnectingEbay(false);
      setEbayError(err instanceof Error ? err.message : 'Could not start eBay connection.');
    }
  };

  const handleDisconnectEbay = async () => {
    setEbayError('');
    setEbayNotice('');
    try {
      const headers = await getAuthHeader();
      const resp = await fetch('/api/auth/ebay/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers,
      });
      if (!resp.ok) {
        throw new Error('Could not disconnect eBay right now.');
      }
      setEbayNotice(
        'Disconnected your eBay account. Your existing drafts and saved links remain safely in My items.',
      );
      await onRefreshEbayStatus();
    } catch (err) {
      setEbayError(err instanceof Error ? err.message : 'Could not disconnect eBay.');
    }
  };

  const handleSaveDefaultsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDefaultsError('');
    setDefaultsNotice('');
    setSavingDefaults(true);
    try {
      await onSaveSettings(form);
      setDefaultsNotice('Saved your selling defaults. New items will use these automatically.');
    } catch (err) {
      setDefaultsError(
        err instanceof Error ? err.message : 'Could not save your selling defaults.',
      );
    } finally {
      setSavingDefaults(false);
    }
  };

  const callbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback';
  const privacyUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/privacy` : '/privacy';

  const handleCopyValue = async (field: 'callback' | 'privacy' | 'runame', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2500);
    } catch {
      // Fallback: user can select directly from the read-only input
    }
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-[#E5E3DD] pb-5">
        <h1 className="text-3xl font-bold text-[#111827]">Settings</h1>
        <p className="mt-1 text-lg text-[#374151]">
          Appearance, sound, photo picker, connected accounts, selling defaults and listing skill.
        </p>
      </div>

      {/* Profile isolation & phone app installation */}
      <section
        aria-labelledby="profile-install-heading"
        className="space-y-5 rounded-xl border border-[#D6D3CD] bg-white p-6"
      >
        <div>
          <h2 id="profile-install-heading" className="text-2xl font-bold text-[#111827]">
            Your profile &amp; mobile app
          </h2>
          <p className="mt-1 text-base text-[#374151]">
            Everything in Simple Seller is strictly scoped to your signed-in profile.
          </p>
        </div>

        <div className="flex items-start gap-3 rounded-xl border border-[#E5E3DD] bg-[#FAFAF8] p-5">
          <UserCheck className="mt-0.5 h-6 w-6 shrink-0 text-[#14532D]" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-lg font-bold text-[#111827]">
              {userDisplayName || userEmail || 'Signed-in seller'}
            </p>
            {userDisplayName && userEmail && (
              <p className="text-base text-[#374151]">{userEmail}</p>
            )}
            <p className="mt-1 text-sm text-[#4B5563]">
              Your drafts, uploaded photos, eBay UK connection, background queue, and device
              preferences stay private to this profile — switching Google accounts starts a clean,
              separate workspace.
            </p>
          </div>
        </div>

        <PWAInstallButton variant="card" />
      </section>

      {/* 0. Appearance & workflow preferences (stored per profile on this device) */}
      <section
        aria-labelledby="appearance-workflow-heading"
        className="space-y-6 rounded-xl border border-[#D6D3CD] bg-white p-6"
      >
        <div>
          <h2 id="appearance-workflow-heading" className="text-2xl font-bold text-[#111827]">
            Appearance &amp; workflow
          </h2>
          <p className="mt-1 text-base text-[#374151]">
            Saved automatically for this profile on this device so Simple Seller works the way you
            like every time.
          </p>
        </div>

        {/* Theme picker */}
        <fieldset>
          <legend className="text-base font-semibold text-[#111827]">Theme</legend>
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {(
              [
                { value: 'light', label: 'Light', Icon: Sun },
                { value: 'dark', label: 'Dark', Icon: Moon },
                { value: 'system', label: 'Match device', Icon: Monitor },
              ] as Array<{ value: ThemePreference; label: string; Icon: typeof Sun }>
            ).map(({ value, label, Icon }) => {
              const selected = userPrefs.theme === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onUpdateUserPrefs({ theme: value })}
                  className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-base font-semibold ${
                    selected
                      ? 'border-2 border-[#14532D] bg-[#F0FDF4] text-[#14532D]'
                      : 'border-[#D6D3CD] bg-[#FAFAF8] text-[#111827] hover:bg-[#F3F2EE]'
                  }`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Publish notification sound */}
        <div className="flex flex-col gap-3 rounded-xl border border-[#E5E3DD] bg-[#FAFAF8] p-4 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex min-h-[44px] cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={userPrefs.publishSoundEnabled}
              onChange={(e) => onUpdateUserPrefs({ publishSoundEnabled: e.target.checked })}
              className="mt-1 h-5 w-5 shrink-0 accent-[#14532D]"
            />
            <span>
              <span className="block text-base font-semibold text-[#111827]">
                Play chime when an item is published
              </span>
              <span className="block text-sm text-[#4B5563]">
                Plays a gentle chime whenever an item goes live on eBay UK, including background items.
              </span>
            </span>
          </label>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void playPublishSuccessChime().then((ok) => {
                  setSoundTestNotice(ok ? 'Played chime!' : 'Sound blocked by browser.');
                  window.setTimeout(() => setSoundTestNotice(''), 2200);
                });
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#14532D] bg-white px-4 py-2 text-sm font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              Test sound
            </button>
            {soundTestNotice && (
              <span className="text-sm font-semibold text-[#14532D]">{soundTestNotice}</span>
            )}
          </div>
        </div>

        {/* Auto-publish to eBay UK */}
        <div className="rounded-xl border border-[#E5E3DD] bg-[#FAFAF8] p-4">
          <label className="flex min-h-[44px] cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={userPrefs.autoPublishToEbay}
              onChange={(e) => onUpdateUserPrefs({ autoPublishToEbay: e.target.checked })}
              className="mt-1 h-5 w-5 shrink-0 accent-[#14532D]"
            />
            <span>
              <span className="block text-base font-semibold text-[#111827]">
                Auto-post straight to eBay UK once ready
              </span>
              <span className="block text-sm text-[#4B5563]">
                When ticked (and eBay UK is connected), items post automatically right after their
                listing is generated — great when queueing 10+ items at once.
              </span>
            </span>
          </label>
        </div>

        {/* Remembered photo picker source */}
        <fieldset>
          <legend className="text-base font-semibold text-[#111827]">
            Default photo source
          </legend>
          <p className="mt-0.5 text-sm text-[#4B5563]">
            Choose what opens first when you tap Add photos so your phone stops asking every time.
          </p>
          <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {(
              [
                { value: 'gallery', label: 'Photo gallery', Icon: Images },
                { value: 'camera', label: 'Camera', Icon: Camera },
                { value: 'files', label: 'Files', Icon: FolderOpen },
                { value: 'ask', label: 'Show all 3', Icon: Check },
              ] as Array<{ value: PhotoSourcePreference; label: string; Icon: typeof Images }>
            ).map(({ value, label, Icon }) => {
              const selected = userPrefs.preferredPhotoSource === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onUpdateUserPrefs({ preferredPhotoSource: value })}
                  className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold sm:text-base ${
                    selected
                      ? 'border-2 border-[#14532D] bg-[#F0FDF4] text-[#14532D]'
                      : 'border-[#D6D3CD] bg-[#FAFAF8] text-[#111827] hover:bg-[#F3F2EE]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>
        </fieldset>
      </section>

      {/* 1. Connected accounts & marketplaces */}
      <section
        aria-labelledby="connected-accounts-heading"
        className="space-y-5 rounded-xl border border-[#D6D3CD] bg-white p-6"
      >
        <div>
          <h2 id="connected-accounts-heading" className="text-2xl font-bold text-[#111827]">
            Marketplaces &amp; connected accounts
          </h2>
          <p className="mt-1 text-base text-[#374151]">
            Sign in with Google to save your items and connect eBay UK for direct posting. Vinted
            UK, Facebook Marketplace and Gumtree UK do not offer automatic login for personal
            accounts, so Simple Seller prepares ready-to-paste copy, tags and photos to drop straight
            into your own browser tab (we never ask for your marketplace passwords).
          </p>
        </div>

        <div className="divide-y divide-[#E5E3DD] rounded-xl border border-[#E5E3DD] bg-[#FAFAF8]">
          {/* Google account row */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold text-[#111827]">
                1. Google account (Simple Seller sign-in)
              </p>
              <p className="mt-0.5 text-base text-[#374151]">
                Signed in as {userEmail}
              </p>
            </div>
          </div>

          {/* eBay UK row */}
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-lg font-bold text-[#111827]">
                  eBay UK
                  <span
                    className={`ml-2 text-base font-semibold ${
                      ebayStatus.connected ? 'text-[#14532D]' : 'text-[#4B5563]'
                    }`}
                  >
                    ·{' '}
                    {ebayStatus.connected
                      ? `Connected as ${ebayStatus.accountIdentity}`
                      : ebayStatus.needsReconnect
                        ? 'Needs reconnection'
                        : ebayStatus.configured
                          ? 'Ready to connect'
                          : 'Copy & paste ready (direct posting optional)'}
                  </span>
                </p>
                <p className="mt-1 text-base text-[#374151]">
                  {ebayStatus.connected
                    ? ebayStatus.message
                    : 'You can copy ready-made eBay HTML listings immediately, or connect your eBay UK account to post directly in one click.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {!ebayStatus.connected ? (
                  <button
                    type="button"
                    disabled={connectingEbay}
                    onClick={() => void handleConnectEbay()}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-60 whitespace-nowrap"
                  >
                    <Link2 className="h-5 w-5" aria-hidden="true" />
                    {connectingEbay
                      ? 'Waiting for eBay…'
                      : ebayStatus.needsReconnect
                        ? 'Reconnect eBay UK'
                        : 'Connect eBay UK'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleDisconnectEbay()}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#DC2626] bg-white px-5 py-2.5 text-base font-semibold text-[#991B1B] hover:bg-[#FEF2F2] whitespace-nowrap"
                  >
                    <Unlink className="h-5 w-5" aria-hidden="true" />
                    Disconnect eBay
                  </button>
                )}

                <a
                  href={MARKETPLACE_META.ebay.createListingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] whitespace-nowrap"
                >
                  Open eBay UK
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            </div>

            {!ebayStatus.connected && (
              <div className="pt-1">
                <button
                  type="button"
                  aria-expanded={showEbaySetupHelp}
                  onClick={() => setShowEbaySetupHelp((prev) => !prev)}
                  className="text-sm font-semibold text-[#374151] underline underline-offset-4 hover:text-[#111827]"
                >
                  {showEbaySetupHelp
                    ? 'Hide eBay callback URL'
                    : 'Having trouble connecting eBay? Copy exact callback URL'}
                </button>
              </div>
            )}

            {showEbaySetupHelp && !ebayStatus.connected && (
              <div className="space-y-4 rounded-lg border border-[#D97706] bg-[#FFFBEB] p-4 text-base text-[#92400E]">
                <div>
                  <p className="font-bold">eBay Developer Portal setup check</p>
                  <p className="mt-1 text-sm sm:text-base">
                    Open eBay Developer Portal → <strong>User Tokens</strong> → make sure you are on
                    the{' '}
                    <strong>
                      {ebayStatus.environment === 'production' ? 'Production' : 'Sandbox'}
                    </strong>{' '}
                    tab
                    {ebayStatus.ruName ? (
                      <>
                        {' '}
                        and expand this exact RuName:{' '}
                        <code className="break-all rounded bg-white px-1.5 py-0.5 font-mono text-sm font-semibold text-[#111827]">
                          {ebayStatus.ruName}
                        </code>
                      </>
                    ) : (
                      ' and expand your RuName'
                    )}
                    . Copy these exact URLs using the buttons below, then click <strong>Save</strong>{' '}
                    at the bottom of eBay’s page:
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-sm font-bold text-[#92400E]">
                    1. Your auth accepted URL
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      readOnly
                      value={callbackUrl}
                      aria-label="eBay callback URL"
                      onFocus={(e) => e.currentTarget.select()}
                      className="min-h-[44px] flex-1 rounded-lg border border-[#D97706] bg-white px-3 py-2 font-mono text-sm text-[#111827]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyValue('callback', callbackUrl)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#92400E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#78350F] whitespace-nowrap"
                    >
                      {copiedField === 'callback' ? (
                        <>
                          <Check className="h-4 w-4" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" aria-hidden="true" />
                          Copy URL
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-sm font-bold text-[#92400E]">
                    2. Your privacy policy URL
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      readOnly
                      value={privacyUrl}
                      aria-label="Simple Seller privacy policy URL"
                      onFocus={(e) => e.currentTarget.select()}
                      className="min-h-[44px] flex-1 rounded-lg border border-[#D97706] bg-white px-3 py-2 font-mono text-sm text-[#111827]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyValue('privacy', privacyUrl)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#92400E] bg-white px-4 py-2 text-sm font-semibold text-[#92400E] hover:bg-[#FEF3C7] whitespace-nowrap"
                    >
                      {copiedField === 'privacy' ? (
                        <>
                          <Check className="h-4 w-4" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" aria-hidden="true" />
                          Copy URL
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {!ebayStatus.configured && (
                  <p className="text-sm sm:text-base">
                    Also make sure <code className="font-mono font-semibold">EBAY_APP_ID</code>,{' '}
                    <code className="font-mono font-semibold">EBAY_CERT_ID</code>, and{' '}
                    <code className="font-mono font-semibold">EBAY_RUNAME</code> are saved in your
                    deployment environment variables.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Vinted UK row */}
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold text-[#111827]">
                Vinted UK
                <span className="ml-2 text-base font-semibold text-[#14532D]">
                  · Ready (guided copy &amp; paste)
                </span>
              </p>
              <p className="mt-1 text-base text-[#374151]">
                Personal Vinted accounts do not support automatic login from other apps. Simple
                Seller writes your tailored Vinted title and hashtag-free description to copy
                straight into your Vinted tab and saves your live link in My items.
              </p>
            </div>
            <a
              href={MARKETPLACE_META.vinted.createListingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#14532D] bg-white px-5 py-2.5 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
            >
              Open Vinted UK
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>

          {/* Facebook Marketplace row */}
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold text-[#111827]">
                Facebook Marketplace
                <span className="ml-2 text-base font-semibold text-[#14532D]">
                  · Ready (guided copy &amp; paste)
                </span>
              </p>
              <p className="mt-1 text-base text-[#374151]">
                Personal Facebook accounts do not support direct third-party posting. Simple Seller
                prepares your Facebook title, description and 20 comma-separated tags ready to paste
                straight into Facebook Marketplace.
              </p>
            </div>
            <a
              href={MARKETPLACE_META.facebook.createListingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#14532D] bg-white px-5 py-2.5 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
            >
              Open Facebook Marketplace
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>

          {/* Gumtree UK row */}
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold text-[#111827]">
                Gumtree UK
                <span className="ml-2 text-base font-semibold text-[#14532D]">
                  · Ready (guided copy &amp; paste)
                </span>
              </p>
              <p className="mt-1 text-base text-[#374151]">
                Personal Gumtree accounts do not offer an automatic connection button. Simple Seller
                prepares local-ready copy and photos to paste straight into Gumtree and saves your
                listing link in My items.
              </p>
            </div>
            <a
              href={MARKETPLACE_META.gumtree.createListingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border border-[#14532D] bg-white px-5 py-2.5 text-base font-semibold text-[#14532D] hover:bg-[#F0FDF4] whitespace-nowrap"
            >
              Open Gumtree UK
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </div>

        {ebayError && (
          <p role="alert" className="rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-4 text-base text-[#991B1B]">
            {ebayError}
          </p>
        )}
        {ebayNotice && (
          <p role="status" aria-live="polite" className="rounded-lg border border-[#166534] bg-[#F0FDF4] p-4 text-base text-[#14532D]">
            {ebayNotice}
          </p>
        )}
      </section>

      {/* 2. Selling defaults */}
      <section
        aria-labelledby="selling-defaults-heading"
        className="rounded-xl border border-[#D6D3CD] bg-white p-6"
      >
        <h2 id="selling-defaults-heading" className="text-2xl font-bold text-[#111827]">
          Selling defaults
        </h2>
        <p className="mt-1 text-base text-[#374151]">
          Save your usual UK location, postage and home details once so you do not have to re-type
          them for every item.
        </p>

        <form onSubmit={(e) => void handleSaveDefaultsSubmit(e)} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="default-town" className="block text-base font-semibold text-[#111827]">
                Town or city
              </label>
              <input
                id="default-town"
                type="text"
                maxLength={100}
                value={form.locationTown}
                onChange={(e) => setForm({ ...form, locationTown: e.target.value })}
                placeholder="For example: Bath"
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base text-[#111827]"
              />
            </div>

            <div>
              <label
                htmlFor="default-postcode"
                className="block text-base font-semibold text-[#111827]"
              >
                UK postcode (optional — pulled from eBay if saved there)
              </label>
              <input
                id="default-postcode"
                type="text"
                maxLength={16}
                value={form.postcodeArea}
                onChange={(e) => setForm({ ...form, postcodeArea: e.target.value.toUpperCase() })}
                placeholder="For example: IP28 6HX"
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base uppercase text-[#111827]"
              />
            </div>

            <div>
              <label
                htmlFor="default-postage-type"
                className="block text-base font-semibold text-[#111827]"
              >
                Usual delivery preference
              </label>
              <select
                id="default-postage-type"
                value={form.defaultPostageType}
                onChange={(e) =>
                  setForm({ ...form, defaultPostageType: e.target.value as PostageType })
                }
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base text-[#111827]"
              >
                <option value="postage">UK postage</option>
                <option value="collection">Collection in person only</option>
                <option value="both">UK postage or collection in person</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="default-postage-service"
                className="block text-base font-semibold text-[#111827]"
              >
                Usual UK postage service
              </label>
              <input
                id="default-postage-service"
                type="text"
                maxLength={120}
                value={form.defaultPostageService}
                onChange={(e) => setForm({ ...form, defaultPostageService: e.target.value })}
                placeholder="Royal Mail Tracked 48"
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base text-[#111827]"
              />
            </div>

            <div>
              <label
                htmlFor="default-postage-cost"
                className="block text-base font-semibold text-[#111827]"
              >
                Usual postage cost (£)
              </label>
              <input
                id="default-postage-cost"
                type="number"
                min="0"
                max="500"
                step="0.01"
                value={form.defaultPostageCostGbp}
                onChange={(e) =>
                  setForm({
                    ...form,
                    defaultPostageCostGbp: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 font-mono text-base text-[#111827] tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="default-dispatch-days"
                className="block text-base font-semibold text-[#111827]"
              >
                Working days to post
              </label>
              <select
                id="default-dispatch-days"
                value={form.defaultDispatchDays}
                onChange={(e) =>
                  setForm({ ...form, defaultDispatchDays: Number(e.target.value) || 2 })
                }
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base text-[#111827]"
              >
                <option value={1}>1 working day</option>
                <option value={2}>2 working days</option>
                <option value={3}>3 working days</option>
                <option value={5}>5 working days</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="default-smoke-free"
                className="block text-base font-semibold text-[#111827]"
              >
                Mention smoke-free home?
              </label>
              <select
                id="default-smoke-free"
                value={form.smokeFreeHome}
                onChange={(e) => setForm({ ...form, smokeFreeHome: e.target.value as TriState })}
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base text-[#111827]"
              >
                <option value="unset">Do not mention</option>
                <option value="yes">Yes — smoke-free home</option>
                <option value="no">No</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="default-pet-free"
                className="block text-base font-semibold text-[#111827]"
              >
                Mention pet-free home?
              </label>
              <select
                id="default-pet-free"
                value={form.petFreeHome}
                onChange={(e) => setForm({ ...form, petFreeHome: e.target.value as TriState })}
                className="mt-2 min-h-[48px] w-full rounded-lg border border-[#9CA3AF] bg-white px-4 py-2.5 text-base text-[#111827]"
              >
                <option value="unset">Do not mention</option>
                <option value="yes">Yes — pet-free home</option>
                <option value="no">No</option>
              </select>
            </div>
          </div>

          <label className="flex min-h-[48px] cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={form.defaultReturnsAccepted}
              onChange={(e) =>
                setForm({
                  ...form,
                  defaultReturnsAccepted: e.target.checked,
                  defaultReturnsDays: e.target.checked ? 14 : 0,
                })
              }
              className="h-5 w-5 accent-[#14532D]"
            />
            <span className="text-base font-medium text-[#111827]">
              Accept 14-day returns by default on eBay (buyer pays return postage)
            </span>
          </label>

          {defaultsError && (
            <p role="alert" className="rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-4 text-base text-[#991B1B]">
              {defaultsError}
            </p>
          )}
          {defaultsNotice && (
            <p role="status" aria-live="polite" className="inline-flex items-center gap-2 text-base font-semibold text-[#14532D]">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              {defaultsNotice}
            </p>
          )}

          <div>
            <button
              type="submit"
              disabled={savingDefaults}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-lg bg-[#14532D] px-6 py-3 text-base font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-60"
            >
              <Save className="h-5 w-5" aria-hidden="true" />
              {savingDefaults ? 'Saving…' : 'Save selling defaults'}
            </button>
          </div>
        </form>
      </section>

      {/* 3. Shared Listing instructions editor */}
      <ListingInstructionsEditor
        instructions={instructions}
        versions={instructionVersions}
        onSaveGlobal={onSaveGlobalInstructions}
      />

      {/* 4. Compact Help, Legal & Account Data Deletion */}
      <section
        aria-labelledby="help-privacy-heading"
        className="space-y-6 rounded-xl border border-[#D6D3CD] bg-white p-6"
      >
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-1 h-6 w-6 shrink-0 text-[#14532D]" aria-hidden="true" />
          <div className="space-y-2">
            <h2 id="help-privacy-heading" className="text-2xl font-bold text-[#111827]">
              Help, privacy &amp; your data
            </h2>
            <p className="text-base text-[#374151]">
              Your photographs have location details removed before saving and remain private to
              your profile. Simple Seller never asks for your eBay or Vinted password, never posts
              without your permission, and keeps every saved link in My items so you can check or
              end listings whenever you like.
            </p>
            <p className="text-base text-[#4B5563]">
              Remember: hiding or deleting an item inside Simple Seller does not automatically
              remove a live listing on eBay or Vinted. Use “Mark sold” or “Remove eBay listing” when
              you want to take a listing down.
            </p>
            <div className="flex flex-wrap items-center gap-5 pt-2 text-base font-semibold">
              <a
                href="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#14532D] underline underline-offset-4 hover:text-[#0F3F22]"
              >
                Privacy Policy
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
              <a
                href="/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#14532D] underline underline-offset-4 hover:text-[#0F3F22]"
              >
                Terms of Use
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>

        <div className="border-t border-[#E5E3DD] pt-5">
          <div className="flex flex-col gap-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-lg font-bold text-[#991B1B]">Delete my account &amp; data</p>
              <p className="mt-1 text-sm text-[#7F1D1D] sm:text-base">
                Permanently remove all drafts, uploaded photos, selling defaults, preferences, and
                stored eBay tokens for <strong>{userEmail}</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDeleteConfirmed(false);
                setDeleteError('');
                setShowDeleteModal(true);
              }}
              className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-lg border border-[#DC2626] bg-white px-5 py-2.5 text-base font-semibold text-[#991B1B] hover:bg-[#FEE2E2] whitespace-nowrap"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete my data
            </button>
          </div>
        </div>
      </section>

      {showDeleteModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!deletingAccount) setShowDeleteModal(false);
          }}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[#D6D3CD] bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-6 w-6 shrink-0 text-[#DC2626]" aria-hidden="true" />
                <h3 id="delete-account-modal-title" className="text-xl font-bold text-[#111827]">
                  Delete all Simple Seller data?
                </h3>
              </div>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setShowDeleteModal(false)}
                aria-label="Close delete confirmation"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#D6D3CD] bg-white text-[#111827] hover:bg-[#F3F2EE] disabled:opacity-50"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-base text-[#374151]">
              <p>
                This will permanently delete all Simple Seller records belonging to{' '}
                <strong className="text-[#111827]">{userEmail}</strong>:
              </p>
              <ul className="list-disc space-y-1 pl-5 text-sm sm:text-base">
                <li>All saved item drafts, listing history, and selling defaults</li>
                <li>All uploaded private item photographs and background queue items</li>
                <li>Your stored eBay UK connection tokens and device preferences</li>
              </ul>
              <p className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-3 text-sm text-[#92400E]">
                Listings that are already live on eBay or Vinted will stay live on those sites until
                you end them there. Other Google profiles on this device will not be affected.
              </p>
            </div>

            <label className="mt-5 flex min-h-[44px] cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={deleteConfirmed}
                disabled={deletingAccount}
                onChange={(e) => setDeleteConfirmed(e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 accent-[#991B1B]"
              />
              <span className="text-sm font-semibold text-[#111827] sm:text-base">
                I understand this permanently deletes my Simple Seller data and signs me out.
              </span>
            </label>

            {deleteError && (
              <p
                role="alert"
                className="mt-4 rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-3 text-sm text-[#991B1B]"
              >
                {deleteError}
              </p>
            )}

            <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setShowDeleteModal(false)}
                className="min-h-[48px] rounded-lg border border-[#9CA3AF] bg-white px-5 py-2.5 text-base font-semibold text-[#111827] hover:bg-[#F3F2EE] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!deleteConfirmed || deletingAccount}
                onClick={async () => {
                  setDeleteError('');
                  setDeletingAccount(true);
                  try {
                    await onDeleteAccountData();
                  } catch (err) {
                    setDeleteError(
                      err instanceof Error
                        ? err.message
                        : 'Could not delete your data right now. Please try again.',
                    );
                    setDeletingAccount(false);
                  }
                }}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg bg-[#991B1B] px-5 py-2.5 text-base font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {deletingAccount ? 'Deleting your data…' : 'Permanently delete my data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
