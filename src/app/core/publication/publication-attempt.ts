import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { Observable, Subscription } from 'rxjs';
import { createUuid } from './random-uuid';

type Attempt<T> = { key: string; body: T };

export class PublicationAttempt<T extends object> {
  readonly pending = signal(false);
  readonly busy = signal(false);
  private subscription?: Subscription;

  constructor(private readonly scope: 'list' | 'picks-template', private readonly actor: () => string | undefined) {
    this.pending.set(this.load() !== null);
  }

  publish(body: T | undefined, send: (body: T, key: string) => Observable<{ id: string }>,
          complete: (id: string) => void, failed: (error: unknown) => void): void {
    if (this.busy()) return;
    const storageKey = this.storageKey();
    let attempt: Attempt<T>;
    try {
      if (!storageKey) throw new Error('Publication requires an authenticated user');
      const saved = this.load();
      if (saved && body !== undefined) {
        this.pending.set(true);
        return;
      }
      if (saved) {
        attempt = saved;
      } else {
        if (body === undefined) { this.pending.set(false); return; }
        attempt = { key: createUuid(), body };
        sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      }
    } catch (error) {
      failed(error);
      return;
    }

    this.busy.set(true);
    this.pending.set(true);
    this.subscription = send(attempt.body, attempt.key).subscribe({
      next: ({ id }) => {
        this.busy.set(false);
        this.clear(storageKey);
        if (this.storageKey() === storageKey) complete(id);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        if (this.isRejected(error)) this.clear(storageKey);
        if (this.storageKey() === storageKey) failed(error);
      },
    });
  }

  destroy(): void {
    this.subscription?.unsubscribe();
    this.busy.set(false);
  }

  private storageKey(): string | null {
    const actor = this.actor();
    return actor ? `watchwise:publication:${this.scope}:${actor}` : null;
  }

  private load(): Attempt<T> | null {
    const key = this.storageKey();
    if (!key) return null;
    let value: string | null;
    try {
      value = sessionStorage.getItem(key);
    } catch {
      return null;
    }
    if (value === null) return null;

    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === 'object' && parsed !== null
        && 'key' in parsed && typeof parsed.key === 'string' && parsed.key.trim()
        && 'body' in parsed && typeof parsed.body === 'object'
        && parsed.body !== null && !Array.isArray(parsed.body)) {
        return parsed as Attempt<T>;
      }
    } catch {
      // Discard invalid JSON below, along with invalid attempt records.
    }
    this.clear(key);
    return null;
  }

  private clear(key: string): void {
    try {
      sessionStorage.removeItem(key);
      if (this.storageKey() === key) this.pending.set(false);
    } catch {
      // Keep the recoverable state while storage is unavailable.
    }
  }

  private isRejected(error: unknown): boolean {
    return error instanceof HttpErrorResponse && [400, 404, 422].includes(error.status)
      && error.error?.status === error.status;
  }
}
