import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import enCommon from './locales/en/common.json';

// Same set as nexum. Every user-facing string goes in ALL of these
// (locales/<code>/common.json); `yarn test` checks they have the same keys.
export const SUPPORTED_LANGUAGES = ['en', 'de', 'nl', 'fr', 'es', 'pt', 'zh', 'ko', 'ja', 'ru'] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  en: 'English', de: 'Deutsch', nl: 'Nederlands', fr: 'Français', es: 'Español',
  pt: 'Português', zh: '简体中文', ko: '한국어', ja: '日本語', ru: 'Русский',
};

// EVE game data (ship, module and skill names) is canonical English and is not
// translated; only the app's own text goes through i18n.
export const resources = { en: { common: enCommon } } as const;

// English is bundled (it is the fallback); every other language is its own
// chunk, fetched only for the one a pilot reads.
const LOADERS: Record<string, () => Promise<{ default: object }>> = {
  de: () => import('./locales/de/common.json'),
  nl: () => import('./locales/nl/common.json'),
  fr: () => import('./locales/fr/common.json'),
  es: () => import('./locales/es/common.json'),
  pt: () => import('./locales/pt/common.json'),
  zh: () => import('./locales/zh/common.json'),
  ko: () => import('./locales/ko/common.json'),
  ja: () => import('./locales/ja/common.json'),
  ru: () => import('./locales/ru/common.json'),
};

const loaded = new Map<string, Promise<void>>();

/** Load a language's strings. Resolves (never rejects) so a failed chunk leaves English in place. */
export function ensureLanguage(lng: string): Promise<void> {
  const base = (lng || '').split('-')[0];
  const load = LOADERS[base];
  if (!load) return Promise.resolve();
  let p = loaded.get(base);
  if (!p) {
    p = load()
      .then((m) => {
        i18n.addResourceBundle(base, 'common', m.default, true, true);
        if (i18n.resolvedLanguage !== base && (i18n.language || '').split('-')[0] === base) void i18n.changeLanguage(base);
      })
      .catch(() => {});
    loaded.set(base, p);
  }
  return p;
}

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGUAGES,
    load: 'languageOnly',
    nonExplicitSupportedLngs: true,
    defaultNS: 'common',
    ns: ['common'],
    detection: { order: ['localStorage', 'navigator'], lookupLocalStorage: 'canifly.lang', caches: ['localStorage'] },
    interpolation: { escapeValue: false },
    returnNull: false,
  });

export default i18n;
