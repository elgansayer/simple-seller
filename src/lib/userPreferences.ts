export type ThemePreference = 'light' | 'dark' | 'system';
export type PhotoSourcePreference = 'ask' | 'gallery' | 'camera' | 'files';

export interface UserPreferences {
  theme: ThemePreference;
  publishSoundEnabled: boolean;
  autoPublishToEbay: boolean;
  preferredPhotoSource: PhotoSourcePreference;
}

export const LEGACY_USER_PREFS_STORAGE_KEY = 'simple_seller_prefs_v1';
export const USER_PREFS_STORAGE_PREFIX = 'simple_seller_prefs_v2:';
export const SIGNED_OUT_PREFS_STORAGE_KEY = 'simple_seller_prefs_signed_out_v2';
export const LAST_THEME_STORAGE_KEY = 'simple_seller_last_theme';

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  theme: 'system',
  publishSoundEnabled: true,
  autoPublishToEbay: false,
  preferredPhotoSource: 'ask',
};

export function getUserPrefsStorageKey(uid?: string | null): string {
  const clean = typeof uid === 'string' ? uid.trim() : '';
  return clean ? `${USER_PREFS_STORAGE_PREFIX}${clean}` : SIGNED_OUT_PREFS_STORAGE_KEY;
}

export function normalizeUserPreferences(raw: unknown): UserPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_USER_PREFERENCES };
  }
  const obj = raw as Record<string, unknown>;
  const theme: ThemePreference =
    obj.theme === 'light' || obj.theme === 'dark' || obj.theme === 'system'
      ? obj.theme
      : DEFAULT_USER_PREFERENCES.theme;

  const preferredPhotoSource: PhotoSourcePreference =
    obj.preferredPhotoSource === 'ask' ||
    obj.preferredPhotoSource === 'gallery' ||
    obj.preferredPhotoSource === 'camera' ||
    obj.preferredPhotoSource === 'files'
      ? obj.preferredPhotoSource
      : DEFAULT_USER_PREFERENCES.preferredPhotoSource;

  return {
    theme,
    publishSoundEnabled:
      typeof obj.publishSoundEnabled === 'boolean'
        ? obj.publishSoundEnabled
        : DEFAULT_USER_PREFERENCES.publishSoundEnabled,
    autoPublishToEbay:
      typeof obj.autoPublishToEbay === 'boolean'
        ? obj.autoPublishToEbay
        : DEFAULT_USER_PREFERENCES.autoPublishToEbay,
    preferredPhotoSource,
  };
}

export function resolveEffectiveTheme(
  pref: ThemePreference,
  systemPrefersDark: boolean,
): 'light' | 'dark' {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function loadUserPreferences(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): UserPreferences {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return { ...DEFAULT_USER_PREFERENCES };
  try {
    const key = getUserPrefsStorageKey(uid);
    const raw = store.getItem(key);
    if (raw) {
      return normalizeUserPreferences(JSON.parse(raw));
    }
    // One-time migration from legacy unscoped key into the first signed-in profile only,
    // then clear legacy key so other profiles on the same device start cleanly isolated.
    if (uid && uid.trim()) {
      const legacy = store.getItem(LEGACY_USER_PREFS_STORAGE_KEY);
      if (legacy) {
        const migrated = normalizeUserPreferences(JSON.parse(legacy));
        store.setItem(key, JSON.stringify(migrated));
        store.removeItem(LEGACY_USER_PREFS_STORAGE_KEY);
        return migrated;
      }
    }
    return { ...DEFAULT_USER_PREFERENCES };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function saveUserPreferences(
  prefs: UserPreferences,
  uid?: string | null,
  storage?: Pick<Storage, 'setItem'>,
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return;
  try {
    const key = getUserPrefsStorageKey(uid);
    store.setItem(key, JSON.stringify(prefs));
    store.setItem(LAST_THEME_STORAGE_KEY, prefs.theme);
  } catch {
    // Storage quota or private browsing
  }
}

export function clearUserPreferences(
  uid?: string | null,
  storage?: Pick<Storage, 'removeItem'>,
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return;
  try {
    store.removeItem(getUserPrefsStorageKey(uid));
  } catch {
    // Ignore
  }
}

export function applyThemeToDocument(pref: ThemePreference): 'light' | 'dark' {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return pref === 'dark' ? 'dark' : 'light';
  }
  const systemDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effective = resolveEffectiveTheme(pref, systemDark);
  const root = document.documentElement;
  if (effective === 'dark') {
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  }
  try {
    window.localStorage.setItem(LAST_THEME_STORAGE_KEY, pref);
  } catch {
    // Ignore
  }
  return effective;
}
