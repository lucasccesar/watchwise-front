import type { ViewerFollowStatus } from '../../features/content/data-access/content-api.service';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, Subject, defer, finalize, map, of, shareReplay, takeUntil, tap } from 'rxjs';
import { ProfileApiService } from '../../features/profile/data-access/profile-api.service';

export type CachedFollowState = 'following' | 'not-following' | 'pending';

@Injectable({ providedIn: 'root' })
export class UserFollowStateCacheService {
  private readonly profileApi = inject(ProfileApiService);
  private readonly states = signal<ReadonlyMap<string, CachedFollowState>>(new Map());
  private readonly inflight = new Map<string, Observable<CachedFollowState>>();
  private readonly sessionReset = new Subject<void>();

  peek(userId: string): CachedFollowState | null {
    return this.states().get(userId) ?? null;
  }

  getFollowState(userId: string, preview?: ViewerFollowStatus): Observable<CachedFollowState> {
    return defer(() => {
      const cached = this.peek(userId);
      if (cached) return of(cached);
      if (preview) {
        const state = preview === 'ACCEPTED' ? 'following' : preview === 'PENDING' ? 'pending' : 'not-following';
        this.setFollowState(userId, state);
        return of<CachedFollowState>(state);
      }
      const pending = this.inflight.get(userId);
      if (pending) return pending;

      const request = this.profileApi.getUser(userId).pipe(
        takeUntil(this.sessionReset),
        map((profile): CachedFollowState =>
          this.peek(userId) ?? (profile.viewerRelation === 'FOLLOWING' ? 'following' : 'not-following'),
        ),
        tap(state => this.setFollowState(userId, state)),
        finalize(() => this.inflight.delete(userId)),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
      this.inflight.set(userId, request);
      return request;
    });
  }

  setFollowState(userId: string, state: CachedFollowState): void {
    this.states.update(states => states.get(userId) === state ? states : new Map(states).set(userId, state));
  }

  clear(): void {
    this.sessionReset.next();
    this.states.set(new Map());
  }
}
