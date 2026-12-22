import { moveItemInArray } from '@angular/cdk/drag-drop';
import { HttpErrorResponse } from '@angular/common/http';
import { computed, signal } from '@angular/core';
import { Observable, Subscription } from 'rxjs';
import { applyOrderMoves, buildOrderMoves, ListOrderMove, ListOrderUpdateResponse } from './lists-api.service';

const MAX_CONFLICT_RESETS = 2;
const MAX_MOVES_PER_SAVE = 100;

interface OrderRow {
  id: string;
  movable?: boolean;
}

interface OrderPage<T> {
  revision: string;
  nextCursor: string | null;
  items: T[];
}

interface PrefixRefresh {
  targetIds: string[];
  baselineIds: string[];
  revision: string;
}

interface OrderSessionOptions<T> {
  fetchPage: (cursor: string | null) => Observable<OrderPage<T>>;
  saveMoves: (request: { revision: string; moves: ListOrderMove[] }) => Observable<ListOrderUpdateResponse>;
  onConflict: () => void;
  onSaved?: (complete: boolean) => void;
  onSaveError?: () => void;
}

export class OrderSessionController<T extends OrderRow> {
  readonly draft = signal<T[]>([]);
  readonly initialIds = signal<string[]>([]);
  readonly revision = signal<string | null>(null);
  readonly nextCursor = signal<string | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal(false);
  readonly selectedId = signal<string | null>(null);
  readonly hasChanges = computed(() => {
    const baseline = this.initialIds();
    const rows = this.draft();
    return baseline.length !== rows.length || rows.some(({ id }, index) => id !== baseline[index]);
  });

  private active = false;
  private readonly loadedCursors = new Set<string>();
  private conflictResets = 0;
  private conflictNotified = false;
  private pageRequest?: Subscription;
  private saveRequest?: Subscription;
  private observer?: IntersectionObserver;
  private sentinel?: HTMLElement;
  private refresh?: PrefixRefresh;

  constructor(private readonly options: OrderSessionOptions<T>) {}

  start(): void {
    this.clear();
    this.active = true;
    this.loadMore();
  }

  clear(): void {
    this.active = false;
    this.pageRequest?.unsubscribe();
    this.saveRequest?.unsubscribe();
    this.observe(undefined);
    this.resetPages();
    this.conflictResets = 0;
    this.conflictNotified = false;
    this.loading.set(false);
    this.saving.set(false);
    this.error.set(false);
  }

  observe(element?: HTMLElement): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.sentinel = element;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (this.observer === observer && !this.error() && entries.some((entry) => entry.isIntersecting)) {
        this.loadMore();
      }
    }, { rootMargin: '240px 0px' });
    this.observer = observer;
    observer.observe(element);
  }

  loadMore(): void {
    if (!this.active || this.loading() || this.saving()) return;
    const cursor = this.nextCursor();
    if (this.revision() !== null && cursor === null) return;
    if (this.error()) {
      this.conflictResets = 0;
      this.conflictNotified = false;
    }
    this.loadPage(cursor);
  }

  save(): void {
    const revision = this.revision();
    if (!this.active || !revision || !this.hasChanges() || this.loading() || this.saving() || this.refresh) return;
    const baseline = this.initialIds();
    const rows = this.draft();
    const target = rows.map(({ id }) => id);
    const movable = rows.filter((row) => row.movable !== false).map(({ id }) => id);
    const allMoves = buildOrderMoves(baseline, target, movable);
    const moves = allMoves.slice(0, MAX_MOVES_PER_SAVE);
    if (!moves.length) return;

    this.saving.set(true);
    const request = new Subscription();
    this.saveRequest = request;
    request.add(this.options.saveMoves({ revision, moves }).subscribe({
      next: (response) => {
        this.saving.set(false);
        const complete = moves.length === allMoves.length;
        const savedBaseline = applyOrderMoves(baseline, moves);
        this.initialIds.set(savedBaseline);
        this.revision.set(response.revision);
        this.options.onSaved?.(complete);
        if (!complete && this.active) this.refreshLoadedPrefix(target, savedBaseline, response.revision);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        if (!this.isConflict(error) && this.options.onSaveError) {
          this.options.onSaveError();
          this.conflictNotified = true;
        }
        this.resetAfterConflict();
      },
    }));
  }

  move(fromIndex: number, toIndex: number): boolean {
    if (!this.canMove(fromIndex, toIndex) || fromIndex === toIndex) return false;
    const rows = [...this.draft()];
    moveItemInArray(rows, fromIndex, toIndex);
    this.draft.set(rows);
    return true;
  }

  drop(fromIndex: number, toIndex: number): void {
    if (this.move(fromIndex, toIndex)) this.selectedId.set(null);
  }

  selectOrDropAfter(id: string): void {
    if (this.loading() || this.saving() || this.refresh) return;
    const rows = this.draft();
    const anchorIndex = rows.findIndex((item) => item.id === id);
    if (anchorIndex < 0 || rows[anchorIndex].movable === false) return;
    const selected = this.selectedId();
    if (!selected || selected === id) {
      this.selectedId.set(selected ? null : id);
      return;
    }
    const fromIndex = rows.findIndex((item) => item.id === selected);
    if (!this.canMove(fromIndex, anchorIndex)) return;
    const targetIndex = fromIndex < anchorIndex ? anchorIndex : anchorIndex + 1;
    this.move(fromIndex, targetIndex);
    this.selectedId.set(null);
  }

  refreshLoadedPrefix(targetIds: string[], baselineIds: string[], revision: string): void {
    this.active = true;
    this.resetPages();
    this.refresh = { targetIds, baselineIds, revision };
    this.loadPage(null);
  }

  private canMove(fromIndex: number, toIndex: number): boolean {
    if (!this.active || this.loading() || this.saving() || this.refresh) return false;
    const start = Math.min(fromIndex, toIndex);
    const end = Math.max(fromIndex, toIndex);
    const rows = this.draft();
    return start >= 0 && end < rows.length && rows.slice(start, end + 1).every((row) => row.movable !== false);
  }

  private loadPage(cursor: string | null): void {
    this.loading.set(true);
    this.error.set(false);
    this.pageRequest?.unsubscribe();
    // Keep the current request even when a synchronous result starts another load.
    const request = new Subscription();
    this.pageRequest = request;
    request.add(this.options.fetchPage(cursor).subscribe({
      next: (page) => this.acceptPage(page, cursor),
      error: (error: unknown) => {
        if (this.isConflict(error)) {
          this.resetAfterConflict();
          return;
        }
        this.loading.set(false);
        this.error.set(true);
      },
    }));
  }

  private acceptPage(page: OrderPage<T>, cursor: string | null): void {
    const expected = this.refresh?.revision ?? this.revision();
    if (expected !== null && expected !== page.revision) {
      this.resetAfterConflict();
      return;
    }
    if (page.nextCursor !== null && (page.nextCursor === cursor || this.loadedCursors.has(page.nextCursor))) {
      this.loading.set(false);
      this.error.set(true);
      return;
    }
    if (cursor !== null) this.loadedCursors.add(cursor);
    const current = this.draft();
    const seen = new Set(current.map(({ id }) => id));
    const additions = page.items.filter(({ id }) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const combined = [...current, ...additions];
    this.revision.set(page.revision);
    this.nextCursor.set(page.nextCursor);

    if (this.refresh) {
      const { targetIds, baselineIds } = this.refresh;
      if (combined.length < targetIds.length && page.nextCursor !== null) {
        this.conflictResets = 0;
        this.conflictNotified = false;
        this.draft.set(combined);
        this.loadPage(page.nextCursor);
        return;
      }
      if (combined.length < baselineIds.length || baselineIds.some((id, index) => id !== combined[index].id)) {
        this.resetAfterConflict();
        return;
      }
      const prefix = new Map(combined.slice(0, baselineIds.length).map((row) => [row.id, row]));
      const orderedPrefix = targetIds.map((id) => prefix.get(id)!);
      this.draft.set([...orderedPrefix, ...combined.slice(baselineIds.length)]);
      this.initialIds.set(combined.map(({ id }) => id));
      this.refresh = undefined;
    } else {
      this.draft.set(combined);
      this.initialIds.update((ids) => [...ids, ...additions.map(({ id }) => id)]);
    }

    const recoveredFromConflict = this.conflictResets > 0;
    this.conflictResets = 0;
    this.conflictNotified = false;
    this.loading.set(false);
    const finishedRequest = this.pageRequest;
    queueMicrotask(() => {
      // A recovered first page waits for the next user action before reusing its cursor.
      if (this.pageRequest === finishedRequest && !recoveredFromConflict) this.checkSentinelVisibility();
    });
  }

  private checkSentinelVisibility(): void {
    if (!this.active || this.error() || this.loading() || this.saving() || !this.nextCursor() || !this.sentinel) return;
    // A new observation gets fresh intersection geometry after the rows render.
    this.observer?.unobserve(this.sentinel);
    this.observer?.observe(this.sentinel);
  }

  private isConflict(error: unknown): boolean {
    return error instanceof HttpErrorResponse && error.status === 409;
  }

  private resetAfterConflict(): void {
    this.conflictResets++;
    if (!this.conflictNotified) {
      this.conflictNotified = true;
      this.options.onConflict();
    }
    this.resetPages();
    if (this.conflictResets > MAX_CONFLICT_RESETS) {
      this.loading.set(false);
      this.error.set(true);
      return;
    }
    if (this.active) this.loadPage(null);
  }

  private resetPages(): void {
    this.loadedCursors.clear();
    this.refresh = undefined;
    this.draft.set([]);
    this.initialIds.set([]);
    this.revision.set(null);
    this.nextCursor.set(null);
    this.selectedId.set(null);
  }
}
