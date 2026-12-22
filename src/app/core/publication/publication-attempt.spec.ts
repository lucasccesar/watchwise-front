import '@angular/compiler';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicationAttempt } from './publication-attempt';
import { retryKeyFor } from './request-retry-key';

const storageKey = 'watchwise:publication:list:user-1';

function stubStorage(initialValue?: string) {
  const entries = new Map<string, string>();
  if (initialValue !== undefined) entries.set(storageKey, initialValue);
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  });
  return entries;
}

describe('publication retry state', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['{', '{"key":123}', '{"key":"","body":{}}', '{"key":"old","body":null}'])(
    'discards a malformed stored attempt %s',
    (value) => {
      const entries = stubStorage(value);
      const attempt = new PublicationAttempt<{ name: string }>('list', () => 'user-1');
      expect(attempt.pending()).toBe(false);
      expect(entries.has(storageKey)).toBe(false);
    },
  );

  it('retries a previously stored valid publication with its original key', () => {
    const entries = stubStorage('{"key":"existing-key","body":{"name":"Minha lista"}}');
    const attempt = new PublicationAttempt<{ name: string }>('list', () => 'user-1');
    const send = vi.fn(() => of({ id: 'created-list' }));
    const complete = vi.fn();
    attempt.publish(undefined, send, complete, vi.fn());
    expect(send).toHaveBeenCalledExactlyOnceWith({ name: 'Minha lista' }, 'existing-key');
    expect(complete).toHaveBeenCalledExactlyOnceWith('created-list');
    expect(entries.size).toBe(0);
  });

  it('derives a version 4 retry key when randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(255) });
    const body = { name: 'Minha lista' };
    const retry = retryKeyFor(body);
    expect(retry.key).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    expect(retryKeyFor(body, retry)).toBe(retry);
  });
});
