import { Device, Utils } from '@nativescript/core';
import { I18N_TABLES } from './i18n-data';

let cachedContext: android.content.Context | undefined;
let cachedResources: android.content.res.Resources | undefined;
let cachedPackageName: string | undefined;

function ensureAndroidResources(): boolean {
  if (!cachedContext) {
    cachedContext = Utils.android.getApplicationContext();
  }
  if (!cachedContext) {
    return false;
  }
  if (!cachedResources) {
    cachedResources = cachedContext.getResources();
  }
  if (!cachedPackageName) {
    cachedPackageName = cachedContext.getPackageName();
  }
  return Boolean(cachedResources && cachedPackageName);
}

function encodeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_]/g, '_');
}

function formatMessage(template: string, args: string[]): string {
  if (args.length === 0) {
    return template;
  }
  let index = 0;
  return template.replace(/%(?:(\d+)\$)?[sdf]/g, (_match, pos?: string) => {
    const idx = pos ? Number(pos) - 1 : index++;
    return args[idx] ?? '';
  });
}

function activeLocaleTag(): string {
  try {
    const tag = java.util.Locale.getDefault().toLanguageTag();
    if (tag) {
      return tag;
    }
  } catch {
    // Fall back to Device.language.
  }
  return Device.language || 'en';
}

function lookupBundled(key: string): string | undefined {
  const tag = activeLocaleTag();
  const exact = I18N_TABLES[tag];
  if (exact && exact[key] !== undefined) {
    return exact[key];
  }
  const base = tag.split('-')[0];
  const baseTable = I18N_TABLES[base];
  if (baseTable && baseTable[key] !== undefined) {
    return baseTable[key];
  }
  const fallback = I18N_TABLES.en;
  return fallback ? fallback[key] : undefined;
}

export function localize(key: string, ...args: string[]): string {
  if (ensureAndroidResources() && cachedResources && cachedPackageName) {
    const encoded = encodeKey(key);
    let id = cachedResources.getIdentifier(encoded, 'string', cachedPackageName);
    if (id === 0) {
      id = cachedResources.getIdentifier(`_${encoded}`, 'string', cachedPackageName);
    }
    if (id !== 0) {
      return formatMessage(cachedResources.getString(id), args);
    }
  }
  const bundled = lookupBundled(key);
  return formatMessage(bundled ?? key, args);
}

export function androidLaunchEventLocalizationHandler(): void {
  // Handled via Application.android / Locale in app/localization.ts.
}

export function overrideLocale(_locale: string): boolean {
  return false;
}
