import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { movieMessages } from '../../features/content/i18n/movie.messages';
import { loadEnglishMessageCatalog, ptBrMessages } from './messages';

function flattenKeys(record: object, prefix = ''): string[] {
  return Object.entries(record).flatMap(([key, value]) => {
    const path = prefix + key;
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? flattenKeys(value, path + '.')
      : [path];
  }).sort();
}

describe('message catalog parity', () => {
  it('provides the same message keys in Brazilian Portuguese and lazy-loaded English', async () => {
    expect(flattenKeys(await loadEnglishMessageCatalog())).toEqual(flattenKeys(ptBrMessages));
    expect(flattenKeys(movieMessages.en)).toEqual(flattenKeys(movieMessages['pt-BR']));
  });

  it.each([
    'src/app/features/settings/pages/settings/settings.component.ts',
    'src/app/features/diary/pages/review-detail/review-detail.component.ts',
    'src/app/features/profile/pages/connections/connections.component.ts',
    'src/app/shared/components/share-preview/share-preview.component.ts',
  ])('uses catalog messages for toasts in %s', (file) => {
    const source = readFileSync(file, 'utf8');
    expect(source.match(/this\.toasts\.(success|error|warning|info)\(\s*['"`]/g) ?? []).toEqual([]);
  });
});
