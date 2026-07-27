/**
 * App locale selection on top of @nativescript/localize.
 *
 * The plugin handles resource generation and lookup, but its overrideLocale()
 * intentionally keeps only the language portion of a tag. Keeping our own full
 * tag lets Android distinguish en-AU from en-GB; iOS reads the persisted
 * AppleLanguages preference when the process is next launched.
 */

import {
  Application,
  ApplicationSettings,
  Device,
  isAndroid,
  isIOS,
} from '@nativescript/core';
import { localize } from '@nativescript/localize';

export { localize };

export const LOCALE_SYSTEM = 'system' as const;
export const SUPPORTED_LOCALES = ['en', 'en-AU', 'en-GB', 'zh'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type LocalePreference = SupportedLocale | typeof LOCALE_SYSTEM;

const LOCALE_KEY = 'fosi.locale';

export function localePreference(): LocalePreference {
  const stored = ApplicationSettings.getString(LOCALE_KEY);
  return SUPPORTED_LOCALES.includes(stored as SupportedLocale)
    ? stored as SupportedLocale
    : LOCALE_SYSTEM;
}

export function effectiveLocale(): string {
  const preferred = localePreference();
  return preferred === LOCALE_SYSTEM ? Device.language : preferred;
}

export function localeName(locale: LocalePreference): string {
  const names: Record<LocalePreference, string> = {
    system: localize('language.system'),
    en: 'English',
    'en-AU': 'English (Australia)',
    'en-GB': 'English (UK)',
    zh: '简体中文',
  };
  return names[locale];
}

export function localeShortName(locale: LocalePreference): string {
  const names: Record<LocalePreference, string> = {
    system: localize('language.auto'),
    en: 'EN',
    'en-AU': 'EN-AU',
    'en-GB': 'EN-UK',
    zh: '中文',
  };
  return names[locale];
}

export function setLocalePreference(locale: LocalePreference): void {
  if (locale === LOCALE_SYSTEM) {
    ApplicationSettings.remove(LOCALE_KEY);
  } else {
    ApplicationSettings.setString(LOCALE_KEY, locale);
  }

  if (isIOS) {
    if (locale === LOCALE_SYSTEM) {
      NSUserDefaults.standardUserDefaults.removeObjectForKey('AppleLanguages');
    } else {
      NSUserDefaults.standardUserDefaults.setObjectForKey([locale], 'AppleLanguages');
    }
    NSUserDefaults.standardUserDefaults.synchronize();
  }
}

/**
 * Apply the persisted full locale tag before Android creates its first page.
 * With "system" selected we leave the configuration untouched.
 */
export function applyStoredLocale(): void {
  if (!isAndroid) {
    return;
  }
  const preferred = localePreference();
  if (preferred === LOCALE_SYSTEM) {
    return;
  }

  const locale = java.util.Locale.forLanguageTag(preferred);
  java.util.Locale.setDefault(locale);
  const resources = Application.android.context.getResources();
  const configuration = resources.getConfiguration();
  configuration.setLocale(locale);
  resources.updateConfiguration(configuration, resources.getDisplayMetrics());
}
