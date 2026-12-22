import { Injectable, computed, signal, type Signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import type { ShareCardModel, ShareProfileContentType } from '../../../shared/components/share-preview/share-preview.component';
import type { SearchUserView } from '../../search-content/data-access/search-api.service';
import type { ProfileIdentity } from '../data-access/profile-api.service';

export type ProfileSection = 'profile' | 'progress' | 'history' | 'reviews' | 'lists' | 'watchlist' | 'picks'
  | 'episode-ratings-map' | 'episode-ratings-map-show' | 'month-in-review' | 'year-in-review' | 'all-time-stats';
export type ProfileShellSection = ProfileSection | 'followers' | 'following';
export type ProfileFollowState = 'SELF' | 'FOLLOWING' | 'PENDING' | 'NOT_FOLLOWING';
export type ProfileShellStatus = 'loading' | 'ready' | 'private' | 'error';

export interface ResolvedProfile {
  identity: ProfileIdentity | null;
  foundUser: SearchUserView | null;
  followState: ProfileFollowState;
  followsViewer: boolean;
  status: 'ready' | 'private';
}

interface ProfileSharePreview {
  model: Signal<ShareCardModel>;
  url: string;
  returnFocusTarget: HTMLElement | null;
  requestVariant?: (type: ShareProfileContentType) => void;
}

export function normalizeProfileUsername(username: string): string {
  return username.replace(/^@/, '').toLocaleLowerCase('pt-BR');
}

@Injectable()
export class ProfileShellState {
  private readonly routeUsername = signal('');
  private readonly routeSection = signal<ProfileShellSection>('profile');
  private readonly resolved = signal<ResolvedProfile | null>(null);
  private readonly unresolvedStatus = signal<'loading' | 'error'>('loading');
  private readonly identityChanges = new BehaviorSubject<void>(undefined);
  private readonly profiles = new Map<string, ResolvedProfile>();
  private readonly connectionIds = new Map<string, string>();
  private viewerId: string | null = null;
  private currentKey: string | null = null;

  readonly username = this.routeUsername.asReadonly();
  readonly activeSection = this.routeSection.asReadonly();
  readonly identity = computed(() => this.resolved()?.identity ?? null);
  readonly foundUser = computed(() => this.resolved()?.foundUser ?? null);
  readonly followState = computed<ProfileFollowState>(() => this.resolved()?.followState ?? 'NOT_FOLLOWING');
  readonly followsViewer = computed(() => this.resolved()?.followsViewer ?? false);
  readonly status = computed<ProfileShellStatus>(() => this.resolved()?.status ?? this.unresolvedStatus());
  readonly isSelf = computed(() => this.followState() === 'SELF');
  readonly identityChanges$ = this.identityChanges.asObservable();
  readonly overviewBackdrop = signal<string | null | undefined>(undefined);
  readonly sharePreview = signal<ProfileSharePreview | null>(null);
  openOverviewShare?: (event?: Event) => void;

  selectRoute(viewerId: string | null, username: string, section: ProfileShellSection): void {
    const accountChanged = this.viewerId !== viewerId;
    const usernameChanged = normalizeProfileUsername(this.username()) !== normalizeProfileUsername(username);
    if (this.activeSection() !== section || usernameChanged || accountChanged) this.sharePreview.set(null);
    this.routeUsername.set(username);
    this.routeSection.set(section);
    if (accountChanged && this.viewerId !== null) {
      this.profiles.clear();
      this.connectionIds.clear();
    }
    this.viewerId = viewerId;
    if (!accountChanged && !usernameChanged) return;
    this.currentKey = this.identityKey(viewerId, username);
    this.overviewBackdrop.set(undefined);
    this.unresolvedStatus.set('loading');
    this.resolved.set(this.currentKey ? this.profiles.get(this.currentKey) ?? null : null);
    this.identityChanges.next();
  }

  hasResolvedUsername(username: string): boolean {
    const key = this.identityKey(this.viewerId, username);
    return key !== null && this.profiles.has(key);
  }

  setResolved(
    identity: ProfileIdentity | null,
    followState: ProfileFollowState,
    status: ResolvedProfile['status'],
    foundUser: SearchUserView | null = null,
    followsViewer = false,
  ): void {
    const profile = { identity, foundUser, followState, followsViewer, status };
    if (this.currentKey) this.profiles.set(this.currentKey, profile);
    this.resolved.set(profile);
    this.identityChanges.next();
  }

  setUnresolved(status: 'loading' | 'error'): void {
    if (this.currentKey) this.profiles.delete(this.currentKey);
    this.unresolvedStatus.set(status);
    this.resolved.set(null);
    this.identityChanges.next();
  }

  connectionId(viewerId: string | null, username: string): string | null {
    const key = this.identityKey(viewerId, username);
    if (!key) return null;
    const profile = this.profiles.get(key);
    return profile?.identity?.id ?? profile?.foundUser?.id ?? this.connectionIds.get(key) ?? null;
  }

  rememberConnectionId(viewerId: string | null, username: string, id: string): void {
    const key = this.identityKey(viewerId, username);
    if (key) this.connectionIds.set(key, id);
  }

  clear(): void {
    this.selectRoute(null, '', 'profile');
    this.sharePreview.set(null);
    this.openOverviewShare = undefined;
    this.setUnresolved('loading');
  }

  private identityKey(viewerId: string | null, username: string): string | null {
    const normalized = normalizeProfileUsername(username);
    return viewerId && normalized ? JSON.stringify([viewerId, normalized]) : null;
  }
}
