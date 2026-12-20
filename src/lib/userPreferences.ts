export type ThemePreference = 'light' | 'dark' | 'system';
export type PhotoSourcePreference = 'ask' | 'gallery' | 'camera' | 'files';

export interface UserPreferences {
  theme: ThemePreference;
  publishSoundEnabled: boolean;
  autoPublishToEbay: boolean;
  preferredPhotoSource: PhotoSourcePreference;
}

export const USER_PREFS_STORAGE_KEY = 'simple_seller_prefs_v1';

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  theme: 'system',
  publishSoundEnabled: true,
  autoPublishToEbay: false,
  preferredPhotoSource: 'ask',
};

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

export function loadUserPreferences(): UserPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_USER_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(USER_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_PREFERENCES };
    return normalizeUserPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(USER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Storage quota or private browsing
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
  return effective;
}
