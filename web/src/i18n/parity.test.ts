import { describe, it, expect } from 'vitest';
import { SUPPORTED_LANGUAGES } from './index';

// Every language must have exactly the keys English has: a missing key shows
// English to that reader, an extra one is a key nothing uses.
function keys(o: Record<string, unknown>, p = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]).sort();
}
const files = import.meta.glob<Record<string, unknown>>('./locales/*/common.json', { eager: true, import: 'default' });
const load = (lng: string) => files[`./locales/${lng}/common.json`];

describe('locale parity', () => {
  const en = keys(load('en'));
  for (const lng of SUPPORTED_LANGUAGES.filter((l) => l !== 'en')) {
    it(`${lng} has the same keys as en`, () => {
      expect(keys(load(lng))).toEqual(en);
    });
  }
});
