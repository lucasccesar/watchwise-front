import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Injector, Renderer2, runInInjectionContext } from '@angular/core';
import { DomSanitizer, Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { NEVER, of, Subject, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../data-access/content-api.service';
import { EpisodeComponent } from './episode.component';

const result = (content: any[], page = 1, hasNext = true) => ({ content, page, size: 20, totalElements: 40, totalPages: 2, hasNext });
const episode = (episodeNumber = 1, contentId = 'episode-id') => ({
  details: { contentId, type: 'EPISODE', seriesTmdbId: 'show', seasonNumber: 2, episodeNumber, runtimeMinutes: 25 },
  viewerState: { myRating: 5, myReview: 'Anterior', latestDiaryEntryId: 'watch-id', lastWatchedDate: '2024-02-03', watchStatus: 'WATCHED' },
  navigation: { seriesTmdbId: 'show', seasonNumber: 2, episodeNumber, seasonEpisodeCount: 3,
    previousEpisode: { type: 'EPISODE', seriesTmdbId: 'show', seasonNumber: 1, episodeNumber: 9 },
    nextEpisode: { type: 'EPISODE', seriesTmdbId: 'show', seasonNumber: 2, episodeNumber: 2 } },
});
function episodePage() {
  const params = new Subject<ReturnType<typeof convertToParamMap>>();
  const api = {
    createEpisodeReference: vi.fn().mockReturnValue(of({ id: 'episode-id' })), createSeriesReference: vi.fn().mockReturnValue(of({ id: 'series-id' })),
    getEpisodePageByTmdb: vi.fn().mockImplementation(() => of(episode())),
    getEpisodePage: vi.fn().mockImplementation(() => of(episode())), getSeriesPage: vi.fn().mockReturnValue(of({ details: { episodes: [] } })),
    setReviewLike: vi.fn().mockReturnValue(of(undefined)),
    getReviews: vi.fn().mockReturnValue(of(result([{ id: 'review-1' }]))), getComments: vi.fn().mockReturnValue(of(result([{ id: 'comment-1' }]))),
    updateDiaryEntry: vi.fn().mockReturnValue(NEVER), createSeriesDiaryEntry: vi.fn().mockReturnValue(NEVER), createComment: vi.fn().mockReturnValue(NEVER),
    deleteDiaryEntry: vi.fn().mockReturnValue(of(undefined)),
    getListPickerOptions: vi.fn(),
  };
  const lifecycle = { clearAll: vi.fn() };
  const toasts = { success: vi.fn(), error: vi.fn() };
  const confirmation = { requestConfirmation: vi.fn().mockResolvedValue(false) };
  const router = { getCurrentNavigation: vi.fn().mockReturnValue(null), navigateByUrl: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ToastNotificationsService, useValue: toasts },
    { provide: DOCUMENT, useValue: { baseURI: 'http://localhost/', head: {} } },
    { provide: Renderer2, useValue: { createElement: vi.fn(() => ({})), setAttribute: vi.fn(), appendChild: vi.fn(), removeChild: vi.fn() } },
    { provide: Router, useValue: router },
    { provide: Title, useValue: { setTitle: vi.fn() } },
    { provide: DomSanitizer, useValue: { bypassSecurityTrustResourceUrl: vi.fn() } },
    { provide: ActivatedRoute, useValue: { paramMap: params } }, { provide: ContentApiService, useValue: api },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: SessionLifecycleService, useValue: lifecycle },
    { provide: ConfirmationDialogService, useValue: confirmation },
  ] });
  const page = runInInjectionContext(injector, () => new EpisodeComponent()) as any;
  params.next(convertToParamMap({ tmdbId: 'show', seasonNumber: '2', episodeNumber: '1' }));
  return { page, api, params, lifecycle, confirmation, router, toasts };
}

describe('Episode review fixes', () => {
  it('uses the TMDB coordinates without creating a reference on a cold load', () => {
    const { api } = episodePage();
    expect(api.getEpisodePageByTmdb).toHaveBeenCalledExactlyOnceWith('show', 2, 1);
    expect(api.createEpisodeReference).not.toHaveBeenCalled();
    expect(api.getEpisodePage).not.toHaveBeenCalled();
  });

  it('reports a failed background refresh as an error', () => {
    const { page, api, toasts } = episodePage();
    api.getEpisodePage.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
    page.reload();
    expect(toasts.error).toHaveBeenCalledOnce();
    expect(toasts.success).not.toHaveBeenCalled();
    expect(page.page()).not.toBeNull();
  });

  it('requests a list picker page only once while it is pending', () => {
    const { page, api } = episodePage();
    api.getListPickerOptions.mockReturnValueOnce(of(result([]))).mockReturnValue(new Subject());
    page.loadUserLists(1);
    page.loadMoreLists();
    page.loadMoreLists();
    expect(api.getListPickerOptions.mock.calls).toEqual([['episode-id', 1], ['episode-id', 2]]);
  });

  it('cancels pending list options on a replacement request, route load, and destruction', () => {
    const { page, api, params } = episodePage();
    const first = new Subject();
    const replacement = new Subject();
    const nextEpisode = new Subject();
    api.getListPickerOptions.mockReturnValueOnce(first).mockReturnValueOnce(replacement).mockReturnValueOnce(nextEpisode);

    page.loadUserLists(1);
    page.loadUserLists(1);
    expect(first.observed).toBe(false);
    expect(replacement.observed).toBe(true);

    api.getEpisodePageByTmdb.mockReturnValueOnce(of(episode(2, 'next')));
    params.next(convertToParamMap({ tmdbId: 'show', seasonNumber: '2', episodeNumber: '2' }));
    expect(replacement.observed).toBe(false);

    page.loadUserLists(1);
    expect(nextEpisode.observed).toBe(true);
    page.ngOnDestroy();
    expect(nextEpisode.observed).toBe(false);
  });

  it('lets the user retry canceled pagination after reloading the same episode', () => {
    const { page, api } = episodePage();
    const pending = new Subject();
    api.getListPickerOptions.mockReturnValueOnce(of(result([{ id: 'existing' }]))).mockReturnValueOnce(pending);
    page.loadUserLists(1);
    page.loadMoreLists();
    page.reload();
    expect(pending.observed).toBe(false);

    api.getListPickerOptions.mockReturnValueOnce(of(result([{ id: 'next' }], 2, false)));
    page.loadMoreLists();
    expect(api.getListPickerOptions).toHaveBeenCalledTimes(3);
    expect(page.userLists()).toEqual([{ id: 'existing' }, { id: 'next' }]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('clears session after an unrecoverable episode read 401', () => {
    const { page, api, lifecycle } = episodePage();
    api.getEpisodePage.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
    page.load('show', 2, 1, 'episode-id');
    expect(lifecycle.clearAll).toHaveBeenCalledWith({ navigateToLogin: true });
  });

  it('verifies router state content coordinates before fetching associated reviews and comments', () => {
    const { page, api } = episodePage();
    api.getEpisodePage.mockReturnValueOnce(of(episode(3, 'wrong')));
    api.getEpisodePageByTmdb.mockReturnValueOnce(of(episode(2, 'correct')));
    page.load('show', 2, 2, 'wrong');
    expect(api.getEpisodePageByTmdb).toHaveBeenLastCalledWith('show', 2, 2);
    expect(api.createEpisodeReference).not.toHaveBeenCalled();
    expect(page.page()?.details.contentId).toBe('correct');
    expect(api.getReviews).not.toHaveBeenCalledWith('wrong', 1, expect.any(String));
    expect(api.getComments).not.toHaveBeenCalledWith('wrong', 1);
  });

  it.each([400, 404])('recovers an episode reference that returns %i', (status) => {
    const { page, api } = episodePage();
    api.getEpisodePage.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));
    page.load('show', 2, 1, 'old-id');
    expect(api.getEpisodePageByTmdb).toHaveBeenLastCalledWith('show', 2, 1);
    expect(api.createEpisodeReference).not.toHaveBeenCalled();
    expect(page.status()).toBe('ready');
  });

  it('cancels pending comments when the route moves to a different episode', () => {
    const { page, api, params } = episodePage();
    const pending = new Subject<{ id: string }>();
    api.createComment.mockReturnValueOnce(pending);
    page.commentText.set('Comentário anterior');
    page.submitComment({ preventDefault: vi.fn() });
    api.getEpisodePageByTmdb.mockReturnValueOnce(of(episode(2, 'next')));
    params.next(convertToParamMap({ tmdbId: 'show', seasonNumber: '2', episodeNumber: '2' }));
    pending.next({ id: 'old' });
    expect(pending.observed).toBe(false);
    expect(page.comments()).toEqual([{ id: 'comment-1' }]);
    expect(page.busy()).toBe(false);
  });

  it('requires confirmation before deleting the latest diary entry', async () => {
    const { page, api, confirmation } = episodePage();
    await page.removeFromDiary();
    expect(confirmation.requestConfirmation).toHaveBeenCalledTimes(1);
    expect(api.deleteDiaryEntry).not.toHaveBeenCalled();

    confirmation.requestConfirmation.mockResolvedValueOnce(true);
    await page.removeFromDiary();
    expect(api.deleteDiaryEntry).toHaveBeenCalledWith('watch-id');
  });
  it('renders the episode before independent reviews and comments finish', () => {
    const { page, api } = episodePage();
    const episodeRequest = new Subject<ReturnType<typeof episode>>();
    const reviewsRequest = new Subject<ReturnType<typeof result>>();
    const commentsRequest = new Subject<ReturnType<typeof result>>();
    api.getEpisodePage.mockReturnValue(episodeRequest);
    api.getReviews.mockReturnValue(reviewsRequest);
    api.getComments.mockReturnValue(commentsRequest);

    page['load']('show', 2, 1, 'episode-id');
    episodeRequest.next(episode());

    expect(page['status']()).toBe('ready');
    expect(page['reviewsLoading']()).toBe(true);
    expect(page['commentsLoading']()).toBe(true);

    reviewsRequest.next(result([{ id: 'review-late' }]));
    commentsRequest.next(result([{ id: 'comment-late' }]));
    expect(page['reviews']()).toEqual([{ id: 'review-late' }]);
    expect(page['comments']()).toEqual([{ id: 'comment-late' }]);
  });
  it('edits the latest diary opinion without replacing its existing watch date or creating a watch', () => {
    const { page, api } = episodePage();
    page.openRating();
    page.selectedRating.set(8);
    page.reviewText.set('Alterada');
    page.saveWatch();
    expect(api.updateDiaryEntry).toHaveBeenCalledWith('watch-id', { watchedDate: '2024-02-03', score: 8, comment: 'Alterada' });
    expect(api.createSeriesDiaryEntry).not.toHaveBeenCalled();
    expect(page.page().viewerState.lastWatchedDate).toBe('2024-02-03');
  });
  it('can remove an existing review comment without creating a watch', () => {
    const { page, api } = episodePage();
    page.openRating();
    page.selectedRating.set(8);
    page.reviewText.set('  ');
    page.saveWatch();
    expect(api.updateDiaryEntry).toHaveBeenCalledWith('watch-id', { watchedDate: '2024-02-03', score: 8, comment: '' });
    expect(api.createSeriesDiaryEntry).not.toHaveBeenCalled();
  });
  it('uses POST for a first rating/viewing when no diary entry exists', () => {
    const { page, api } = episodePage();
    page.page.update((value: any) => ({ ...value, viewerState: { ...value.viewerState, latestDiaryEntryId: null } }));
    page.openRating();
    page.selectWatchDate('2024-02-04');
    page.selectedRating.set(7);
    page.saveWatch();
    expect(api.updateDiaryEntry).not.toHaveBeenCalled();
    expect(api.createSeriesDiaryEntry).toHaveBeenCalledWith(expect.objectContaining({ content: { type: 'EPISODE', seriesTmdbId: 'show', seasonNumber: 2, episodeNumber: 1 }, watchedDate: '2024-02-04', score: 7 }));
  });
  it('keeps explicit rewatch separate from editing', () => {
    vi.stubGlobal('HTMLElement', class {});
    const { page, api } = episodePage();
    page.markWatched();
    expect(page.watchLogOpen()).toBe(true);
    expect(api.createSeriesDiaryEntry).not.toHaveBeenCalled();
    page.saveWatchLog({ watchedDate: '2024-02-04', isRewatch: true });
    expect(api.createSeriesDiaryEntry).toHaveBeenCalledWith({
      content: { type: 'EPISODE', seriesTmdbId: 'show', seasonNumber: 2, episodeNumber: 1 },
      watchedDate: '2024-02-04', isRewatch: true,
    });
    expect(api.updateDiaryEntry).not.toHaveBeenCalled();
  });
  it('uses authoritative adjacent navigation even when series.details.episodes is empty', () => {
    const { page } = episodePage();
    expect(page.episodeRoute(page.adjacentEpisodes().previous)).toEqual(['/content/series', 'show', 'season', '1', 'episode', '9']);
    expect(page.episodeRoute(page.adjacentEpisodes().next)).toEqual(['/content/series', 'show', 'season', '2', 'episode', '2']);
    page.page.update((value: any) => ({ ...value, navigation: { previousEpisode: null, nextEpisode: null } }));
    expect(page.adjacentEpisodes()).toEqual({ previous: null, next: null });
  });
  it.each([281, 500])('rejects %s-character comments before requesting a write', length => {
    const { page, api } = episodePage();
    page.commentText.set('a'.repeat(length));
    page.submitComment({ preventDefault: vi.fn() });
    expect(api.createComment).not.toHaveBeenCalled();
    expect(page.busy()).toBe(false);
  });
  it('accepts the 280-character comment boundary', () => {
    const { page, api } = episodePage();
    page.commentText.set('a'.repeat(280));
    page.submitComment({ preventDefault: vi.fn() });
    expect(api.createComment).toHaveBeenCalledWith('episode-id', { text: 'a'.repeat(280), parentCommentId: null });
  });
  it.each(['Reviews', 'Comments'])('loads and appends the next %s page and stops at hasNext=false', section => {
    const { page, api } = episodePage();
    const kind = section.toLowerCase();
    const request = section === 'Reviews' ? api.getReviews : api.getComments;
    request.mockReturnValue(of(result([{ id: 'second' }], 2, false)));
    page[`loadMore${section}`]();
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1].slice(0, 2)).toEqual(['episode-id', 2]);
    expect(page[kind]().map((item: any) => item.id)).toEqual([section === 'Reviews' ? 'review-1' : 'comment-1', 'second']);
    page[`loadMore${section}`]();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it.each(['Reviews', 'Comments'])('retains %s on load-more failure and allows retry without duplicate pending requests', section => {
    const { page, api } = episodePage();
    const kind = section.toLowerCase();
    const request = section === 'Reviews' ? api.getReviews : api.getComments;
    const pending = new Subject<any>();
    request.mockReturnValue(pending);
    page[`loadMore${section}`]();
    page[`loadMore${section}`]();
    expect(request).toHaveBeenCalledTimes(2);
    pending.error(new Error('offline'));
    expect(page[kind]()).toHaveLength(1);
    request.mockReturnValue(of(result([{ id: 'retry' }], 2, false)));
    page[`loadMore${section}`]();
    expect(page[kind]()).toHaveLength(2);
  });
  it('replaces the first popular page with the server order after the reaction succeeds', () => {
    const { page, api } = episodePage();
    const before = { id: 'other', source: 'DIARY_ENTRY', likedByMe: false, likesCount: 0 };
    const target = { id: 'target', source: 'DIARY_ENTRY', likedByMe: false, likesCount: 0 };
    const pending = new Subject<void>();
    page.reviews.set([before, target]);
    api.setReviewLike.mockReturnValue(pending);
    api.getReviews.mockReturnValue(of(result([{ ...target, likedByMe: true, likesCount: 1 }, before])));

    page.toggleReviewLike(target);
    expect(api.setReviewLike).toHaveBeenCalledWith('target', 'DIARY_ENTRY', true);
    expect(api.getReviews).toHaveBeenCalledTimes(1);
    pending.next();
    pending.complete();

    expect(api.getReviews).toHaveBeenLastCalledWith('episode-id', 1, 'POPULAR');
    expect(page.reviews().map((review: any) => review.id)).toEqual(['target', 'other']);
    expect(page.reviews()[0].likedByMe).toBe(true);

    api.setReviewLike.mockReturnValue(of(undefined));
    api.getReviews.mockReturnValue(of(result([before, target])));
    page.toggleReviewLike(page.reviews()[0]);

    expect(api.setReviewLike).toHaveBeenLastCalledWith('target', 'DIARY_ENTRY', false);
    expect(api.getReviews).toHaveBeenLastCalledWith('episode-id', 1, 'POPULAR');
    expect(page.reviews()).toEqual([before, target]);
  });

  it('keeps the server sort currently selected if the older reaction refresh responds late', () => {
    const { page, api } = episodePage();
    const target = { id: 'target', source: 'DIARY_ENTRY', likedByMe: false, likesCount: 0 };
    const late = new Subject<any>();
    page.reviews.set([target]);
    api.getReviews.mockReturnValueOnce(late).mockReturnValueOnce(of(result([{ id: 'recent' }])));
    page.toggleReviewLike(target);
    page.changeReviewSort('RECENT');
    late.next(result([{ id: 'stale' }]));
    late.complete();

    expect(page.reviews().map((review: any) => review.id)).toEqual(['recent']);
    expect(api.getReviews).toHaveBeenLastCalledWith('episode-id', 1, 'RECENT');
  });

  it('keeps the current page and reverses the local reaction if the write fails', () => {
    const { page, api } = episodePage();
    const target = { id: 'target', source: 'DIARY_ENTRY', likedByMe: false, likesCount: 3 };
    page.reviews.set([target]);
    api.setReviewLike.mockReturnValue(throwError(() => new Error('offline')));
    page.toggleReviewLike(target);
    expect(page.reviews()).toEqual([target]);
    expect(api.getReviews).toHaveBeenCalledTimes(1);
  });

  it.each(['RECENT', 'FOLLOWING'])('updates the reaction in %s without requesting another page', sort => {
    const { page, api } = episodePage();
    page.changeReviewSort(sort);
    const target = { id: 'target', source: 'DIARY_ENTRY', likedByMe: false, likesCount: 3 };
    page.reviews.set([target]);
    page.toggleReviewLike(target);
    expect(page.reviews()).toEqual([{ ...target, likedByMe: true, likesCount: 4 }]);
    expect(api.getReviews).toHaveBeenCalledTimes(2);
  });

  it('cancels the pending popular refresh when navigating to another episode', () => {
    const { page, api, params } = episodePage();
    const delayed = new Subject<ReturnType<typeof result>>();
    api.getReviews.mockReturnValueOnce(delayed).mockReturnValueOnce(of(result([{ id: 'next-review' }])));
    api.getEpisodePageByTmdb.mockReturnValueOnce(of(episode(2, 'next-episode')));

    page.toggleReviewLike({ id: 'target', source: 'DIARY_ENTRY', likedByMe: false, likesCount: 0 });
    params.next(convertToParamMap({ tmdbId: 'show', seasonNumber: '2', episodeNumber: '2' }));
    expect(delayed.observed).toBe(false);
    delayed.next(result([{ id: 'old-review' }]));

    expect(page.reviews().map((review: any) => review.id)).toEqual(['next-review']);
  });

  it('deduplicates a locally submitted comment when it reappears on later chronological pages', () => {
    const { page, api } = episodePage();
    const first = { id: 'first', createdAt: '2026-10-01T10:00:00Z' };
    const older = { id: 'older', createdAt: '2026-10-02T10:00:00Z' };
    const submitted = { id: 'new', createdAt: '2026-10-03T10:00:00Z' };
    page.comments.set([first]);
    api.createComment.mockReturnValue(of(submitted));
    page.commentText.set('Novo comentário');
    page.submitComment({ preventDefault: vi.fn() });
    api.getComments.mockReturnValue(of(result([older, submitted], 2, false)));
    page.loadMoreComments();
    expect(page.comments().map((comment: any) => comment.id)).toEqual(['first', 'older', 'new']);
  });
});
