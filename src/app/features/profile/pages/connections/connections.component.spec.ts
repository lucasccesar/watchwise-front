import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService, type FollowingUser } from '../../../content/data-access/content-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { ProfileApiService } from '../../data-access/profile-api.service';
import { ConnectionsComponent } from './connections.component';

const viewer = { id: 'viewer', username: 'Viewer' };
const peer = { id: 'peer', username: 'peer', name: 'Peer', profilePicture: null } as FollowingUser;
const page = { content: [peer], page: 1, size: 20, totalElements: 1, totalPages: 1, hasNext: false };

function open(username: string) {
  const params = new BehaviorSubject(convertToParamMap({ username }));
  const data = new BehaviorSubject({ connectionsMode: 'following' });
  const mutation = new Subject<void>();
  const setFollow = vi.fn(() => mutation);
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: params, data } },
    { provide: AuthSessionService, useValue: { user: () => viewer, ensureUser: () => of(viewer) } },
    { provide: SearchApiService, useValue: { search: () => of({ users: [{ id: 'other', username: 'other' }] }) } },
    { provide: ContentApiService, useValue: { getFollowing: () => of(page) } },
    { provide: ProfileApiService, useValue: { setFollow } },
    { provide: ToastNotificationsService, useValue: { error: vi.fn() } },
  ] });
  const component = runInInjectionContext(injector, () => new ConnectionsComponent());
  return { component, setFollow, mutation, params, destroy: () => injector.destroy() };
}

describe('ConnectionsComponent following ownership', () => {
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
});
