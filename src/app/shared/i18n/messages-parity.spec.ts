import { describe, expect, it } from 'vitest';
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
  });
});
