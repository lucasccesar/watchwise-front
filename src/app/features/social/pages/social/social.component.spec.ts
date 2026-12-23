import '@angular/compiler';
import { UserFollowStateCacheService } from '../../../../shared/data-access/user-follow-state-cache.service';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { PicksApiService } from '../../../picks/data-access/picks-api.service';
import { ProfileApiService } from '../../../profile/data-access/profile-api.service';
import { SettingsApiService } from '../../../settings/data-access/settings-api.service';
import { FeedActivity, FeedApiService, FeedPage } from '../../data-access/feed-api.service';
import { ReportApiService } from '../../data-access/report-api.service';
import { SocialActionsMenuComponent } from '../../../../shared/components/social-actions-menu/social-actions-menu.component';
import { SocialComponent } from './social.component';

function activity(id: string, overrides: Partial<FeedActivity> = {}): FeedActivity {
  return {
    id, eventType: 'DIARY_ENTRY', createdAt: '2026-12-20T10:00:00Z',
    user: { id, username: id }, content: null, targetLabel: null, card: null,
    likesCount: 0, commentsCount: 0, ...overrides,
  };
}

function page(content: FeedActivity[], nextCursor: string | null = null): FeedPage {
  return { content, size: 20, hasNext: !!nextCursor, nextCursor, followingCount: 0, followedUsersPreview: [] };
}

function setup(initial: FeedPage) {
  const feedApi = { getFeed: vi.fn<FeedApiService['getFeed']>().mockReturnValue(of(initial)) };
  const session = { user: () => ({ id: 'viewer' }) } as AuthSessionService;
  const profileApi = {
    getUser: vi.fn(() => of({ viewerRelation: 'NOT_FOLLOWING' })),
    setFollow: vi.fn(() => of({ status: 'ACCEPTED' })),
  };
  const settingsApi = { blockUser: vi.fn().mockReturnValue(of(undefined)) };
  const contentApi = { setReviewLike: vi.fn<ContentApiService['setReviewLike']>() };
  const injector = Injector.create({ providers: [
    UserFollowStateCacheService,
    { provide: AuthSessionService, useValue: session },
    { provide: ProfileApiService, useValue: profileApi },
    { provide: SettingsApiService, useValue: settingsApi },
    { provide: ReportApiService, useValue: {} },
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
  ] });
  const component = runInInjectionContext(injector, () => new SocialComponent(
    feedApi as unknown as FeedApiService, contentApi as unknown as ContentApiService, {} as PicksApiService,
    session, {} as Router,
    profileApi as unknown as ProfileApiService, settingsApi as unknown as SettingsApiService, {} as ReportApiService,
  ));
  component.ngOnInit();
  return { component, feedApi, settingsApi, contentApi, injector, profileApi, destroy: () => {
    component.ngOnDestroy();
    injector.destroy();
  } };
}

describe('SocialComponent', () => {
  it('uses the follow status embedded in a comment author', () => {
    const { component, profileApi, destroy } = setup(page([]));
    const comment = { id: 'comment', text: 'Test', user: { id: 'author', viewerFollowStatus: 'ACCEPTED' as const } };

    component['toggleCommentMenu'](comment, { stopPropagation: vi.fn() } as unknown as MouseEvent);

    expect(profileApi.getUser).not.toHaveBeenCalled();
    expect(component['commentFollowState'](comment)).toBe('FOLLOWING');
    destroy();
  });

  it('uses the parent series title for a season activity', () => {
    const season = activity('season', {
      seriesTitle: 'Parent series',
      content: { id: 'season', type: 'SEASON', tmdbId: null, seriesTmdbId: '42', seasonNumber: 2, episodeNumber: null },
    });
    const { component, destroy } = setup(page([season]));

    expect(component['activitySubtitle'](season)).toBe('Parent series · T2');
    destroy();
  });

  it('shares an author lookup and the resulting follow action with a standalone menu', () => {
    const { component, injector, profileApi, destroy } = setup(page([]));
    const menu = runInInjectionContext(injector, () => new SocialActionsMenuComponent());
    const comment = { id: 'comment', text: 'Comentário', user: { id: 'author', username: 'author' } };
    const click = { stopPropagation: vi.fn() } as unknown as MouseEvent;
    menu.author = comment.user;

    component['toggleCommentMenu'](comment, click);
    menu['toggleMenu'](click);
    expect(profileApi.getUser).toHaveBeenCalledExactlyOnceWith('author');

    component['toggleFollowCommentAuthor'](comment, click);
    expect(menu['followState']()).toBe('following');
    expect(profileApi.getUser).toHaveBeenCalledOnce();
    destroy();
  });


  it('groups activities with malformed dates under the unavailable date label', () => {
    const malformed = activity('bad', { createdAt: 'invalid' });
    const { component, destroy } = setup(page([malformed]));
    expect(component['activityGroups']()).toEqual([
      { key: 'unknown', label: 'Data indisponível', activities: [malformed] },
    ]);
    destroy();
  });

  it('appends unique activity IDs and cancels a pending next page on feed reload', () => {
    const first = activity('first');
    const second = activity('second');
    const { component, feedApi, destroy } = setup(page([first], 'cursor-1'));
    feedApi.getFeed.mockReturnValueOnce(of(page([first, second, second], 'cursor-2')));
    component['showMore']();
    expect(component['activityGroups']().flatMap(group => group.activities)).toEqual([first, second]);

    const pending = new Subject<FeedPage>();
    feedApi.getFeed.mockReturnValueOnce(pending);
    component['showMore']();
    expect(feedApi.getFeed).toHaveBeenLastCalledWith({ cursor: 'cursor-2', size: 20 });
    const current = activity('current');
    feedApi.getFeed.mockReturnValueOnce(of(page([current])));
    component['load']();
    expect(pending.observed).toBe(false);
    expect(component['busyMore']()).toBe(false);
    expect(component['activityGroups']().flatMap(group => group.activities)).toEqual([current]);
    destroy();
  });

  it('removes comments from a user blocked through an activity menu', () => {
    const blocked = activity('blocked');
    const visible = activity('visible', {
      commentsCount: 2,
      recentComments: [
        { id: 'removed', text: 'Blocked user', user: blocked.user },
        { id: 'retained', text: 'Other user', user: { id: 'other' } },
      ],
    });
    const { component, settingsApi, destroy } = setup(page([blocked, visible]));
    component['blockActivityUser'](blocked, { stopPropagation: vi.fn() } as unknown as MouseEvent);
    component['confirmUserAction']();
    expect(settingsApi.blockUser).toHaveBeenCalledWith('blocked');
    const activities = component['activityGroups']().flatMap(group => group.activities);
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ id: visible.id, commentsCount: 1, recentComments: [{ id: 'retained' }] });
    destroy();
  });

  it('cancels pending pagination and mutations when destroyed', () => {
    const first = activity('first');
    const { component, feedApi, contentApi, destroy } = setup(page([first], 'cursor'));
    const pagination = new Subject<FeedPage>();
    const like = new Subject<void>();
    feedApi.getFeed.mockReturnValueOnce(pagination);
    contentApi.setReviewLike.mockReturnValueOnce(like);
    component['showMore']();
    component['toggleLike'](first);
    expect(pagination.observed).toBe(true);
    expect(like.observed).toBe(true);
    destroy();
    expect(pagination.observed).toBe(false);
    expect(like.observed).toBe(false);
  });

  it('keeps daily game activity visible without a link to the disabled games route', () => {
    const result = activity('daily', { eventType: 'DAILY_GAME_RESULT' });
    const { component, destroy } = setup(page([result]));
    expect(component['activityGroups']()[0].activities).toEqual([result]);
    expect(component['activityLink'](result)).toBeNull();
    destroy();
  });
});
