import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Observable, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService, type ContentPageResult, type FollowingUser } from '../../../content/data-access/content-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { ProfileApiService } from '../../data-access/profile-api.service';
import { ConnectionsComponent } from './connections.component';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';
import { ProfileShellState } from '../../state/profile-shell.state';

const viewer = { id: 'viewer', username: 'Viewer' };
const peer = { id: 'peer', username: 'peer', name: 'Peer', profilePicture: null } as FollowingUser;
const page = { content: [peer], page: 1, size: 20, totalElements: 1, totalPages: 1, hasNext: false };

function open(username: string, initialPage = page, initialQuery = {}, state = new ProfileShellState(), mode = 'following') {
  const params = new BehaviorSubject(convertToParamMap({ username }));
  const data = new BehaviorSubject({ connectionsMode: mode });
  const mutation = new Subject<void>();
  const setFollow = vi.fn(() => mutation);
  const getFollowing = vi.fn((_userId: string, _page: number): Observable<ContentPageResult<FollowingUser>> => of(initialPage));
  const navigation = createQueryNavigation(initialQuery);
  const search = vi.fn(() => of({ users: [{ id: 'other', username: 'other' }] }));
  const getUser = vi.fn();
  const getHeader = vi.fn((handle: string) => of({ id: 'other', username: handle, access: 'VISIBLE' }));
  const getFollowers = vi.fn(() => of(initialPage));
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { parent: { paramMap: params }, data, queryParamMap: navigation.queryParamMap } },
    { provide: Router, useValue: navigation },
    { provide: AuthSessionService, useValue: { user: () => viewer, ensureUser: () => of(viewer) } },
    { provide: SearchApiService, useValue: { search } },
    { provide: ContentApiService, useValue: { getFollowing, getFollowers } },
    { provide: ProfileApiService, useValue: { setFollow, getUser, getHeader } },
    { provide: ToastNotificationsService, useValue: { error: vi.fn() } },
    { provide: ProfileShellState, useValue: state },
  ] });
  const component = runInInjectionContext(injector, () => new ConnectionsComponent());
  return { component, setFollow, mutation, params, getFollowing, navigation, search, getUser, getHeader, getFollowers, destroy: () => injector.destroy() };
}

describe('ConnectionsComponent following ownership', () => {
  it.each([
    ['other', false, '@other ainda não segue ninguém', 'As pessoas que @other seguir aparecerão aqui.'],
    ['viewer', true, 'Você ainda não segue ninguém', 'As pessoas que você seguir aparecerão aqui.'],
  ] as const)('returns to the profile and adapts empty following copy for %s', (username, own, title, description) => {
    const work = open(username);
    expect(work.component['profileBackRoute']()).toEqual(['/users', username]);
    expect(work.component['isOwnProfile']()).toBe(own);
    expect(work.component['emptyTitle']()).toBe(title);
    expect(work.component['emptyDescription']()).toBe(description);
    work.destroy();
  });

  it('does not unfollow from the list of another user', () => {
    const work = open('other');
    work.component['unfollow'](peer);
    expect(work.setFollow).not.toHaveBeenCalled();
    expect(work.component['page']()?.content).toEqual([peer]);
    work.destroy();
  });

  it('unfollows from the viewer list even when the URL uses another case', () => {
    const work = open('viewer');
    work.component['unfollow'](peer);
    expect(work.setFollow).toHaveBeenCalledOnce();
    expect(work.setFollow).toHaveBeenCalledWith(peer.id, false);
    work.mutation.next();
    expect(work.component['page']()?.totalElements).toBe(0);
    work.destroy();
  });

  it('never edits a third-party list when an unfollow completes after navigation', () => {
    const work = open('viewer');
    work.component['unfollow'](peer);
    work.params.next(convertToParamMap({ username: 'other' }));
    work.mutation.next();
    expect(work.component['page']()?.content).toEqual([peer]);
    expect(work.component['page']()?.totalElements).toBe(1);
    work.destroy();
  });

  it('backfills the current page after unfollow when the server has more results', () => {
    const next = { ...peer, id: 'next', username: 'next' };
    const work = open('viewer', { ...page, size: 1, totalElements: 2, totalPages: 2, hasNext: true });
    work.getFollowing.mockReturnValueOnce(of({ ...page, size: 1, content: [next] }));
    work.component['unfollow'](peer);
    work.mutation.next();
    expect(work.getFollowing.mock.calls).toEqual([[viewer.id, 1], [viewer.id, 1]]);
    expect(work.component['page']()?.content).toEqual([next]);
    expect(work.navigation.navigate).not.toHaveBeenCalled();
    work.destroy();
  });

  it('keeps the requested page when unfollow finishes during pagination', () => {
    const work = open('viewer', { ...page, size: 1, totalElements: 3, totalPages: 3, hasNext: true });
    const oldPageTwo = new Subject<ContentPageResult<FollowingUser>>();
    const next = { ...peer, id: 'next', username: 'next' };
    work.getFollowing.mockReturnValueOnce(oldPageTwo)
      .mockReturnValueOnce(of({ ...page, size: 1, page: 2, totalElements: 2, totalPages: 2, content: [next] }));
    work.component['unfollow'](peer);
    work.component['goToPage'](2);
    work.mutation.next();
    expect(oldPageTwo.observed).toBe(false);
    expect(work.getFollowing.mock.calls).toEqual([[viewer.id, 1], [viewer.id, 2], [viewer.id, 2]]);
    expect(work.component['page']()?.page).toBe(2);
    expect(work.component['page']()?.content).toEqual([next]);
    work.destroy();
  });

  it('reuses resolved shell identity without an extra search or getUser', () => {
    const state = new ProfileShellState();
    state.selectRoute(viewer.id, 'other', 'profile');
    state.setResolved({ id: 'canonical-id', username: 'other' }, 'NOT_FOLLOWING', 'ready');
    const work = open('other', page, {}, state);
    expect(work.getFollowing).toHaveBeenCalledExactlyOnceWith('canonical-id', 1);
    expect(work.search).not.toHaveBeenCalled();
    expect(work.getUser).not.toHaveBeenCalled();
    work.destroy();
  });

  it('resolves cold followers via the profile header before requesting the first page', () => {
    const work = open('ana', page, {}, new ProfileShellState(), 'followers');
    expect(work.getHeader).toHaveBeenCalledExactlyOnceWith('ana');
    expect(work.getFollowers).toHaveBeenCalledExactlyOnceWith('other', 1);
    expect(work.getHeader).toHaveBeenCalledBefore(work.getFollowers);
    expect(work.search).not.toHaveBeenCalled();
    expect(work.getUser).not.toHaveBeenCalled();
    work.destroy();
  });

  it('reuses the id returned by the header on subsequent connection pages', () => {
    const state = new ProfileShellState();
    const work = open('other', { ...page, totalPages: 2, hasNext: true }, {}, state);
    state.selectRoute(viewer.id, 'other', 'following');
    work.component['goToPage'](2);
    expect(work.getFollowing.mock.calls).toEqual([['other', 1], ['other', 2]]);
    expect(work.getHeader).toHaveBeenCalledExactlyOnceWith('other');
    expect(work.search).not.toHaveBeenCalled();
    expect(work.getUser).not.toHaveBeenCalled();
    expect(state.identity()).toBeNull();
    work.destroy();
  });
});
