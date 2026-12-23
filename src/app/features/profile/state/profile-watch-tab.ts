import { Directive, computed, inject, signal } from '@angular/core';
import { forkJoin, Observable, of, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DiaryApiService } from '../../diary/data-access/diary-api.service';
import { ContentApiService, type ContentViewerState } from '../../content/data-access/content-api.service';
import { ConfirmationDialogService } from '../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import type { ProfileContentCard, ProfileDiaryPreview } from '../data-access/profile-api.service';
import { trendingMessages } from '../../../shared/i18n/catalogs/trending.messages';
import { movieMessages } from '../../content/i18n/movie.messages';
import { WatchLogSubmission } from '../../../shared/components/watch-log-dialog/watch-log-dialog.component';
import { type RatingDialogCompanion, type RatingDialogLabels, type RatingDialogSubmission, type RatingDialogValue } from '../../../shared/components/rating-dialog/rating-dialog.component';
import { type SeriesBulkWatchSubmission } from '../../../shared/components/series-bulk-watch-dialog/series-bulk-watch-dialog.component';
import { ProfileTab } from './profile-tab';

export type ProfileActionViewerState = Pick<ContentViewerState, 'myRating' | 'myReview' | 'latestDiaryEntryId' | 'currentRatingVersion' | 'lastWatchedDate' | 'lastWatchNumber' | 'watchedInTheater' | 'playsCount'> & { reviewIds?: string[] };

export type ProfileActionContent = {
  type: 'MOVIE' | 'SERIES' | 'SEASON' | 'EPISODE';
  contentId: string | null;
  tmdbId: string | null;
  seriesTmdbId: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  title: string;
  subtitle: string;
  episodeCount?: number | null;
  diaryEntryId?: string | null;
  reviewId?: string | null;
  initialValue?: Partial<RatingDialogValue>;
  companions?: RatingDialogCompanion[];
  viewerState?: ProfileActionViewerState;
};

export type ProfileRatingDialogTarget = ProfileActionContent & { viewerState: ProfileActionViewerState };

export type ProfileShareReviewRecord = {
  id: string;
  source?: 'DIARY' | 'CONTENT_REVIEW' | null;
  content: NonNullable<ProfileDiaryPreview['content']>;
  card: Pick<ProfileContentCard, 'title' | 'posterPath' | 'backdropPath' | 'customPosterUrl' | 'releaseYear' | 'viewerState'> | null;
  comment: string | null;
  score: number | null;
  watchNumber: number | null;
  customPosterUrl: string | null;
  seriesTitle?: string | null;
};

@Directive()
export abstract class ProfileWatchTab extends ProfileTab {
  protected readonly confirmation = inject(ConfirmationDialogService);
  protected readonly profileShareReviews = signal<ProfileShareReviewRecord[]>([]);
  protected readonly profileWatchTarget = signal<ProfileActionContent | null>(null);
  protected readonly profileWatchIsRewatch = signal(true);
  protected readonly profileWatchOpener = signal<HTMLElement | null>(null);
  protected readonly profileWatchSaving = signal(false);
  protected readonly profilePostWatchRatingTarget = signal<ProfileRatingDialogTarget | null>(null);
  protected readonly profilePostWatchOpener = signal<HTMLElement | null>(null);
  protected readonly profileRatingTarget = signal<ProfileRatingDialogTarget | null>(null);
  protected readonly profileRatingInitialValue = computed<Partial<RatingDialogValue>>(() => {
    const target = this.profileRatingTarget();
    return target?.initialValue ?? (target ? {
      score: target.viewerState.myRating,
      comment: target.viewerState.myReview ?? '',
      watchedDate: target.viewerState.lastWatchedDate,
      isRewatch: target.viewerState.lastWatchNumber === null ? undefined : target.viewerState.lastWatchNumber > 1,
      watchedInTheater: undefined,
    } : {});
  });
  protected readonly profileRatingFriends = computed<RatingDialogCompanion[]>(() => this.profileRatingTarget()?.companions ?? []);
  protected readonly profileRatingOpener = signal<HTMLElement | null>(null);
  protected readonly profileRatingLoading = signal(false);
  protected readonly profileRatingLoadError = signal('');
  protected readonly profileRatingSaving = signal(false);
  protected readonly activePosterMenu = signal<string | null>(null);
  protected readonly diaryApi = inject(DiaryApiService);
  protected readonly contentApi = inject(ContentApiService);
  protected togglePosterMenu(id: string, event: MouseEvent): void {
    event.stopPropagation();
    this.activePosterMenu.update((active) => active === id ? null : id);
  }
  protected profileActionOpener(event: MouseEvent): HTMLElement | null {
    return (event.currentTarget as HTMLElement | null)?.closest('app-content-image-actions')
      ?.querySelector<HTMLElement>('.content-menu-trigger')
      ?? document.querySelector<HTMLElement>('.content-menu-trigger[aria-expanded="true"]');
  }
  protected openProfileWatchDialog(target: ProfileActionContent, event: MouseEvent, isRewatch = true): void {
    this.profileWatchTarget.set(target);
    this.profileWatchIsRewatch.set(isRewatch);
    this.profileWatchOpener.set(this.profileActionOpener(event));
    this.activePosterMenu.set(null);
  }
  protected activateProfileRatingTarget(target: ProfileRatingDialogTarget): void {
    this.profileRatingTarget.set(target);
    this.profileRatingLoadError.set('');
    this.profileRatingLoading.set(false);
    if ((target.type !== 'SERIES' && target.type !== 'SEASON') || !target.contentId) return;

    this.profileRatingLoading.set(true);
    const passReview = target.viewerState.lastWatchNumber !== null
      ? this.findProfileContentReviewForPass(target.contentId, target.type, target.viewerState.lastWatchNumber).pipe(catchError(() => of(null)))
      : of(null);
    const isCurrent = this.captureProfileContext();
    forkJoin({ rating: this.contentApi.getMyContentRating(target.contentId), review: passReview }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ rating, review }) => {
        if (!isCurrent() || this.profileRatingTarget() !== target) return;
        this.profileRatingLoading.set(false);
        const reviewId = review?.id ?? target.reviewId ?? null;
        const reviewComment = review?.comment ?? target.viewerState.myReview ?? null;
        this.profileRatingTarget.set({
          ...target,
          reviewId,
          viewerState: {
            ...target.viewerState,
            myRating: rating.score,
            currentRatingVersion: rating.version,
            myReview: reviewComment,
            reviewIds: reviewId ? [reviewId] : [],
          },
          initialValue: {
            ...target.initialValue,
            score: rating.score,
            comment: reviewComment ?? '',
          },
        });
      },
      error: (error: unknown) => {
        if (!isCurrent() || this.profileRatingTarget() !== target) return;
        this.profileRatingLoading.set(false);
        this.handleProfileActionError(error);
        this.profileRatingLoadError.set(this.copy.ratingVersionUnavailable);
      },
    });
  }
  protected retryProfileRatingLoad(): void {
    const target = this.profileRatingTarget();
    if (target) this.activateProfileRatingTarget(target);
  }
  protected profileRatingLabels(target: ProfileRatingDialogTarget): Partial<RatingDialogLabels> {
    return target.type === 'SERIES' || target.type === 'SEASON'
      ? { remove: movieMessages['pt-BR'].removeRating }
      : {};
  }
  protected canRemoveProfileRating(target: ProfileRatingDialogTarget): boolean {
    if (!this.isOwnProfile()) return false;
    if (target.type === 'SERIES' || target.type === 'SEASON') {
      return Boolean(target.contentId) && target.viewerState.myRating != null;
    }
    return Boolean(target.diaryEntryId || target.viewerState.latestDiaryEntryId);
  }
  protected findProfileContentReviewForPass(
    contentId: string,
    contentType: 'SERIES' | 'SEASON',
    watchNumber: number,
    page = 1,
    userId = this.session.user()?.id,
  ): Observable<ProfileShareReviewRecord | null> {
    const cached = userId === this.profile()?.id
      ? this.profileShareReviews().find((review) => review.source === 'CONTENT_REVIEW'
        && review.content.id === contentId
        && review.content.type.toUpperCase() === contentType
        && review.watchNumber === watchNumber) ?? null
      : null;
    if (cached) return of(cached);
    if (!userId) return of(null);
    return this.diaryApi.getUserReviewsPage(userId, page, 1000).pipe(switchMap((response) => {
      const review = response.content.find((item) => item.source === 'CONTENT_REVIEW'
        && item.content?.id === contentId
        && item.content?.type.toUpperCase() === contentType
        && item.watchNumber === watchNumber);
      if (review) {
        const loadedReview: ProfileShareReviewRecord = {
          id: review.id,
          source: review.source,
          content: review.content,
          card: review.card,
          comment: review.comment,
          score: review.score,
          watchNumber: review.watchNumber ?? null,
          customPosterUrl: review.customPosterUrl,
          seriesTitle: review.seriesTitle,
        };
        this.profileShareReviews.update((current) => current.some((item) => item.id === loadedReview.id)
          ? current
          : [...current, loadedReview]);
        return of(loadedReview);
      }
      return response.hasNext
        ? this.findProfileContentReviewForPass(contentId, contentType, watchNumber, page + 1, userId)
        : of(null);
    }));
  }
  protected closeProfileWatchDialog(): void {
    if (this.profileWatchSaving()) return;
    this.profileWatchTarget.set(null);
    this.restoreProfileActionFocus(this.profileWatchOpener);
  }
  protected profileSeriesWatchTitle(target: ProfileActionContent): string {
    return this.profileWatchIsRewatch()
      ? `Registrar ${target.title} novamente`
      : `Marcar ${target.title} como assistida`;
  }
  protected profileSeriesWatchSubtitle(target: ProfileActionContent): string {
    const count = target.episodeCount;
    return [target.subtitle, count ? `${this.formatCount(count)} episódios` : null].filter(Boolean).join(' · ');
  }
  protected saveProfileSeriesWatch(submission: SeriesBulkWatchSubmission): void {
    const target = this.profileWatchTarget();
    if (!target || this.profileWatchSaving()) return;
    let request: Observable<unknown> | null = null;
    if (target.type === 'SERIES' && target.tmdbId) {
      request = this.contentApi.createBulkSeriesDiaryEntry({ content: { type: 'SERIES', tmdbId: target.tmdbId }, watchedDate: submission.watchedDate }, crypto.randomUUID());
    } else if (target.type === 'SEASON' && target.seriesTmdbId && target.seasonNumber !== null) {
      request = this.contentApi.createBulkSeriesDiaryEntry({ content: { type: 'SEASON', seriesTmdbId: target.seriesTmdbId, seasonNumber: target.seasonNumber }, watchedDate: submission.watchedDate }, crypto.randomUUID());
    }
    if (!request) return;
    const isCurrent = this.captureProfileContext();
    this.profileWatchSaving.set(true);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (!isCurrent()) return;
        this.profileWatchSaving.set(false);
        this.profileWatchTarget.set(null);
        this.profilePostWatchOpener.set(this.profileWatchOpener());
        this.profilePostWatchRatingTarget.set(this.profileRatingTargetForWatchedContent(target));
        this.toasts.success(this.profileWatchIsRewatch() ? trendingMessages.watchAgainSuccess : trendingMessages.markWatchedSuccess);
        this.loadSectionData(true);
      },
      error: (error: unknown) => {
        if (!isCurrent()) return;
        this.profileWatchSaving.set(false);
        this.handleProfileActionError(error);
      },
    });
  }
  protected profileRatingTargetForWatchedContent(target: ProfileActionContent): ProfileRatingDialogTarget {
    const sourceState = target.viewerState ?? {
      myRating: null,
      myReview: null,
      latestDiaryEntryId: null,
      currentRatingVersion: null,
      reviewIds: [],
      lastWatchedDate: null,
      lastWatchNumber: null,
      watchedInTheater: null,
      playsCount: null,
    };
    const viewerState: ProfileActionViewerState = target.type === 'SERIES' || target.type === 'SEASON'
      ? {
        ...sourceState,
        myRating: null,
        myReview: null,
        currentRatingVersion: null,
        reviewIds: [],
        lastWatchNumber: null,
        playsCount: null,
      }
      : sourceState;
    return {
      ...target,
      viewerState,
      initialValue: {
        score: viewerState.myRating,
        comment: viewerState.myReview ?? '',
      },
    };
  }
  protected rateProfileWatchedContent(): void {
    const target = this.profilePostWatchRatingTarget();
    if (!target) return;
    this.profilePostWatchRatingTarget.set(null);
    this.profileRatingOpener.set(this.profilePostWatchOpener());
    this.profilePostWatchOpener.set(null);
    this.activateProfileRatingTarget(target);
  }
  protected closeProfilePostWatchRatingPrompt(): void {
    if (!this.profilePostWatchRatingTarget()) return;
    this.profilePostWatchRatingTarget.set(null);
    this.restoreProfileActionFocus(this.profilePostWatchOpener);
  }
  protected closeProfileRatingDialog(): void {
    if (this.profileRatingSaving()) return;
    this.profileRatingTarget.set(null);
    this.profileRatingLoading.set(false);
    this.profileRatingLoadError.set('');
    this.restoreProfileActionFocus(this.profileRatingOpener);
  }
  protected restoreProfileActionFocus(target: ReturnType<typeof signal<HTMLElement | null>>): void {
    const opener = target();
    target.set(null);
    if (opener) window.setTimeout(() => opener.isConnected && opener.focus());
  }
  protected saveProfileWatch(submission: WatchLogSubmission): void {
    const target = this.profileWatchTarget();
    if (!target || this.profileWatchSaving()) return;
    const watchedDate = submission.watchedDate;
    let request: Observable<unknown> | null = null;
    if (target.type === 'MOVIE' && target.tmdbId) {
      request = this.contentApi.createDiaryEntry({
        content: { type: 'MOVIE', tmdbId: target.tmdbId },
        watchedDate,
        isRewatch: submission.isRewatch,
        watchedInTheater: submission.watchedInTheater,
        watchedWith: submission.watchedWith,
        score: submission.score,
        comment: submission.comment || null,
      });
    } else if (target.type === 'EPISODE' && target.seriesTmdbId && target.seasonNumber !== null && target.episodeNumber !== null) {
      request = this.contentApi.createSeriesDiaryEntry({ content: { type: 'EPISODE', seriesTmdbId: target.seriesTmdbId, seasonNumber: target.seasonNumber, episodeNumber: target.episodeNumber }, watchedDate, isRewatch: submission.isRewatch, score: submission.score, comment: submission.comment || null });
    } else if (target.type === 'SERIES' && target.tmdbId) {
      request = this.contentApi.createBulkSeriesDiaryEntry({ content: { type: 'SERIES', tmdbId: target.tmdbId }, watchedDate }, crypto.randomUUID());
    } else if (target.type === 'SEASON' && target.seriesTmdbId && target.seasonNumber !== null) {
      request = this.contentApi.createBulkSeriesDiaryEntry({ content: { type: 'SEASON', seriesTmdbId: target.seriesTmdbId, seasonNumber: target.seasonNumber }, watchedDate }, crypto.randomUUID());
    }
    if (!request) return;
    const isCurrent = this.captureProfileContext();
    this.profileWatchSaving.set(true);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (!isCurrent()) return;
        this.profileWatchSaving.set(false);
        this.closeProfileWatchDialog();
        this.toasts.success(this.profileWatchIsRewatch()
          ? trendingMessages.watchAgainSuccess
          : trendingMessages.markWatchedSuccess);
        this.loadSectionData(true);
      },
      error: (error: unknown) => {
        if (!isCurrent()) return;
        this.profileWatchSaving.set(false);
        this.handleProfileActionError(error);
      },
    });
  }
  protected profileRatingDialogTitle(target: ProfileRatingDialogTarget): string {
    return target.viewerState.myRating !== null && target.viewerState.myRating !== undefined
      ? this.homeCopy.editRating : this.homeCopy.rate;
  }
  protected async removeProfileRatingEntry(): Promise<void> {
    const target = this.profileRatingTarget();
    const removeContentRating = target?.type === 'SERIES' || target?.type === 'SEASON';
    const diaryEntryId = target?.diaryEntryId || target?.viewerState.latestDiaryEntryId;
    if (!target || !this.canRemoveProfileRating(target) || this.profileRatingSaving()) return;
    const isCurrent = this.captureProfileContext();
    const confirmed = await this.confirmation.requestConfirmation({
      message: removeContentRating ? movieMessages['pt-BR'].removeRatingConfirm : movieMessages['pt-BR'].removeWatchConfirm,
      confirmLabel: removeContentRating ? movieMessages['pt-BR'].removeRating : movieMessages['pt-BR'].removeWatch,
    });
    if (!confirmed || !isCurrent() || this.profileRatingTarget() !== target || this.profileRatingSaving()) return;
    this.profileRatingSaving.set(true);
    const request = removeContentRating && target.contentId
      ? this.contentApi.deleteMyContentRating(target.contentId)
      : diaryEntryId ? this.contentApi.deleteDiaryEntry(diaryEntryId) : null;
    if (!request) {
      this.profileRatingSaving.set(false);
      return;
    }
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (!isCurrent()) return;
        this.profileRatingSaving.set(false);
        this.closeProfileRatingDialog();
        this.toasts.success(removeContentRating ? movieMessages['pt-BR'].ratingRemoved : movieMessages['pt-BR'].removed);
        this.loadSectionData(true);
      },
      error: (error: unknown) => {
        if (!isCurrent()) return;
        this.profileRatingSaving.set(false);
        this.handleProfileActionError(error);
      },
    });
  }
  protected createProfileRatingRequest(target: ProfileRatingDialogTarget, submission: RatingDialogSubmission): Observable<unknown> | null {
    const contentId = target.contentId;
    const state = target.viewerState;
    const score = submission.score;
    const comment = submission.comment || null;
    if (target.type === 'MOVIE') {
      const request = {
        score,
        comment,
        watchedDate: submission.watchedDate,
        isRewatch: submission.isRewatch,
        watchedInTheater: submission.watchedInTheater,
        watchedWith: submission.watchedWith,
      };
      const diaryEntryId = target.diaryEntryId || state.latestDiaryEntryId;
      return diaryEntryId
        ? this.contentApi.updateDiaryEntry(diaryEntryId, request)
        : target.tmdbId
          ? this.contentApi.createDiaryEntry({ content: { type: 'MOVIE', tmdbId: target.tmdbId }, ...request, watchedDate: submission.watchedDate || this.localToday(), isRewatch: submission.isRewatch ?? false })
          : null;
    }
    if (target.reviewId) {
      const calls: Observable<unknown>[] = [
        comment
          ? this.contentApi.updateContentReview(target.reviewId, comment)
          : this.contentApi.deleteContentReview(target.reviewId),
      ];
      this.appendProfileRatingChange(calls, target, score);
      return forkJoin(calls);
    }
    if (target.type === 'EPISODE') {
      const request = { score, comment, watchedDate: submission.watchedDate, watchedWith: submission.watchedWith };
      return target.diaryEntryId || state.latestDiaryEntryId
        ? this.contentApi.updateDiaryEntry(target.diaryEntryId || state.latestDiaryEntryId!, request)
        : target.seriesTmdbId && target.seasonNumber !== null && target.episodeNumber !== null && score !== null
          ? this.contentApi.createSeriesDiaryEntry({ content: { type: 'EPISODE', seriesTmdbId: target.seriesTmdbId, seasonNumber: target.seasonNumber, episodeNumber: target.episodeNumber }, ...request, watchedDate: submission.watchedDate || this.localToday() })
          : null;
    }
    if (!contentId) return null;
    const calls: Observable<unknown>[] = [];
    if (target.type === 'SERIES') {
      const reviewId = state.reviewIds?.[0];
      if (comment) {
        if (reviewId) {
          calls.push(this.contentApi.updateContentReview(reviewId, comment));
          this.appendProfileRatingChange(calls, target, score);
        } else {
          calls.push(this.contentApi.createContentReview(contentId, {
            comment,
            ...(score !== null ? {
              score,
              ...(state.currentRatingVersion != null ? { expectedRatingVersion: state.currentRatingVersion } : {}),
            } : {}),
          }, crypto.randomUUID()));
          if (score === null) this.appendProfileRatingChange(calls, target, score);
        }
      } else {
        if (reviewId) calls.push(this.contentApi.deleteContentReview(reviewId));
        this.appendProfileRatingChange(calls, target, score);
      }
    } else if (target.type === 'SEASON') {
      const reviewId = state.reviewIds?.[0] ?? null;
      if (comment) {
        if (reviewId) {
          calls.push(this.contentApi.updateContentReview(reviewId, comment));
          this.appendProfileRatingChange(calls, target, score);
        } else {
          calls.push(this.contentApi.createContentReview(contentId, {
            comment,
            ...(score !== null && score > 0 ? {
              score,
              ...(state.currentRatingVersion != null ? { expectedRatingVersion: state.currentRatingVersion } : {}),
            } : {}),
          }, crypto.randomUUID()));
          if (score === null) this.appendProfileRatingChange(calls, target, score);
        }
      } else {
        if (reviewId) calls.push(this.contentApi.deleteContentReview(reviewId));
        this.appendProfileRatingChange(calls, target, score);
      }
    }
    return calls.length ? forkJoin(calls) : of(null);
  }
  protected appendProfileRatingChange(
    calls: Observable<unknown>[],
    target: ProfileRatingDialogTarget,
    score: number | null,
  ): void {
    if (target.type !== 'SERIES' && target.type !== 'SEASON') return;
    const contentId = target.contentId;
    const currentScore = target.viewerState.myRating;
    if (!contentId) return;
    if (score === null) {
      if (currentScore != null) calls.push(this.contentApi.deleteMyContentRating(contentId));
    } else if (score > 0 && score !== currentScore) {
      calls.push(this.contentApi.setContentRating(contentId, score, target.viewerState.currentRatingVersion ?? null));
    }
  }
  protected localToday(): string {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  protected resetWatchActions(): void {
    this.profileWatchSaving.set(false);
    this.profileWatchTarget.set(null);
    this.profilePostWatchRatingTarget.set(null);
    this.profileRatingSaving.set(false);
    this.profileRatingTarget.set(null);
    this.profileRatingLoading.set(false);
    this.profileRatingLoadError.set('');
  }
}
