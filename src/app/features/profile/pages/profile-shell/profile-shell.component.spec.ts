import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router, convertToParamMap } from '@angular/router';
import { Subject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { ProfileApiService, type ProfileHeader } from '../../data-access/profile-api.service';
import { ProfileShellState } from '../../state/profile-shell.state';
import { ProfileShellComponent } from './profile-shell.component';

const header: ProfileHeader = { id: 'other', username: 'alice', access: 'VISIBLE', blockRelationship: 'NONE' };
const viewer = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', username: 'viewer' };
const searched = { id: 'other', username: 'alice', profileDetailsVisible: true, ownedByViewer: false };

function open(section: string, username: string | null = 'alice') {
  const getHeader = vi.fn(() => of(header));
  const getUser = vi.fn((id: string) => of({
    id,
    username: id === viewer.id ? viewer.username : searched.username,
    viewerRelation: id === viewer.id ? 'SELF' : 'NOT_FOLLOWING',
    isProfilePublic: true,
  }));
  const search = vi.fn(() => of({ users: [searched] }));
  const routerEvents = new Subject<NavigationEnd>();
  let child = section;
  let target = username;
  let navigation = 0;
  const route = {
    get snapshot() {
      return {
        paramMap: convertToParamMap(target ? { username: target } : {}),
        firstChild: { data: { profileSection: child } },
      };
    },
  };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: route },
    { provide: Router, useValue: { events: routerEvents } },
    { provide: AuthSessionService, useValue: { user: () => viewer } },
    { provide: SessionLifecycleService, useValue: { clearAll: vi.fn() } },
    { provide: DOCUMENT, useValue: {} },
    { provide: ProfileApiService, useValue: { getHeader, getUser } },
    { provide: SearchApiService, useValue: { search } },
    { provide: ToastNotificationsService, useValue: { error: vi.fn() } },
    ProfileShellState,
  ] });
  const state = injector.get(ProfileShellState);
  runInInjectionContext(injector, () => new ProfileShellComponent());
  function navigate(nextSection: string, nextUsername: string | null = username) {
    child = nextSection;
    target = nextUsername;
    routerEvents.next(new NavigationEnd(++navigation, nextSection, nextSection));
  }
  return { state, getHeader, getUser, search, navigate, destroy: () => injector.destroy() };
}

describe('Profile shell identity reads', () => {
  it('loads the overview header once and reuses identity across lazy tabs', () => {
    const work = open('profile');
    try {
      work.navigate('progress');
      work.navigate('lists');
      work.navigate('followers');
      work.navigate('profile', 'ALICE');
      expect(work.getHeader).toHaveBeenCalledExactlyOnceWith('alice');
      expect(work.search).not.toHaveBeenCalled();
      expect(work.getUser).not.toHaveBeenCalled();
      expect(work.state.identity()).toBe(header);
    } finally { work.destroy(); }
  });

  it.each(['lists', 'history', 'watchlist'])('uses one header request on cold entry to %s', (section) => {
    const work = open(section);
    try {
      work.navigate('profile');
      expect(work.getHeader).toHaveBeenCalledExactlyOnceWith('alice');
      expect(work.search).not.toHaveBeenCalled();
      expect(work.getUser).not.toHaveBeenCalled();
      expect(work.state.identity()).toBe(header);
      expect(work.state.status()).toBe('ready');
    } finally { work.destroy(); }
  });

  it('keeps the direct session-ID path for the top-level progress route', () => {
    const work = open('progress', null);
    try {
      expect(work.getUser).toHaveBeenCalledExactlyOnceWith(viewer.id);
      expect(work.getHeader).not.toHaveBeenCalled();
      expect(work.search).not.toHaveBeenCalled();
      expect(work.state.status()).toBe('ready');
      expect(work.state.isSelf()).toBe(true);
    } finally { work.destroy(); }
  });

  it('leaves cold Connections identity resolution to its child', () => {
    const work = open('followers');
    try {
      expect(work.getHeader).not.toHaveBeenCalled();
      expect(work.search).not.toHaveBeenCalled();
      expect(work.getUser).not.toHaveBeenCalled();
      expect(work.state.activeSection()).toBe('followers');
    } finally { work.destroy(); }
  });
});
