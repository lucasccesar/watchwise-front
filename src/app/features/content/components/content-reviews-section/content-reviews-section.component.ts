import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, type TemplateRef } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FeedSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/feed-skeleton.component';
import { parseCalendarDate } from '../../../../shared/utils/date';
import { formatPtBrNumber, formatPtBrShortDate } from '../../../../shared/utils/formatters';
import type { ContentReview, ReviewSort } from '../../data-access/content-api.service';
import { movieMessages } from '../../i18n/movie.messages';

const COPY = {
  'pt-BR': {
    episodeEmpty: 'Ainda não há avaliações para este episódio.',
    seasonEmpty: 'Ainda não há avaliações para esta temporada.',
    episodePopular: 'Populares', episodeRecent: 'Recentes',
    likeReview: 'Curtir avaliação', unlikeReview: 'Descurtir avaliação',
    openProfile: 'Abrir perfil de {name}',
  },
  en: {
    episodeEmpty: 'There are no reviews for this episode yet.',
    seasonEmpty: 'There are no reviews for this season yet.',
    episodePopular: 'Popular', episodeRecent: 'Recent',
    likeReview: 'Like review', unlikeReview: 'Unlike review',
    openProfile: 'Open profile for {name}',
  },
} as const;

const LONG_DATE = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

type ReviewedContent = 'movie' | 'series' | 'season' | 'episode';

@Component({
  selector: 'app-content-reviews-section',
  imports: [NgTemplateOutlet, FeedSkeletonComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './content-reviews-section.component.html',
  styles: ':host { display: contents; }',
})
export class ContentReviewsSectionComponent {
  readonly kind = input.required<ReviewedContent>();
  readonly count = input.required<number>();
  readonly reviews = input.required<readonly ContentReview[]>();
  readonly sort = input.required<ReviewSort>();
  readonly loading = input.required<boolean>();
  readonly error = input('');
  readonly hasNext = input(false);
  readonly ratingStar = input.required<TemplateRef<unknown>>();
  readonly sortChanged = output<ReviewSort>();
  readonly retry = output<void>();
  readonly loadMore = output<void>();
  readonly like = output<ContentReview>();

  protected readonly copy = movieMessages['pt-BR'];
  protected readonly reviewCopy = COPY['pt-BR'];
  protected readonly isEpisode = computed(() => this.kind() === 'episode');
  protected readonly loadingWithoutRows = computed(() => this.loading() && (!this.isEpisode() || !this.reviews().length));
  protected readonly emptyText = computed(() => {
    const kind = this.kind();
    if (kind === 'episode') return this.reviewCopy.episodeEmpty;
    if (kind === 'season') return this.reviewCopy.seasonEmpty;
    return this.copy.reviewsEmpty;
  });
  protected readonly sortOptions = computed<readonly { value: ReviewSort; label: string }[]>(() => [
    { value: 'POPULAR', label: this.isEpisode() ? this.reviewCopy.episodePopular : this.copy.popular },
    { value: 'RECENT', label: this.isEpisode() ? this.reviewCopy.episodeRecent : this.copy.recent },
    { value: 'FOLLOWING', label: this.copy.following },
  ]);
  protected readonly formatNumber = formatPtBrNumber;

  protected reviewerName(review: ContentReview): string {
    const name = this.kind() === 'movie' ? review.reviewer.name?.trim() : review.reviewer.name;
    return name || `@${review.reviewer.username}`;
  }

  protected dateLabel(value: string): string {
    if (this.kind() === 'movie' || this.isEpisode()) {
      const date = parseCalendarDate(value);
      return date ? LONG_DATE.format(date) : '';
    }
    return formatPtBrShortDate(value);
  }

  protected likeLabel(liked: boolean): string {
    if (this.kind() === 'season' || this.isEpisode()) return liked ? this.reviewCopy.unlikeReview : this.reviewCopy.likeReview;
    return liked ? this.copy.unlike : this.copy.like;
  }
}
