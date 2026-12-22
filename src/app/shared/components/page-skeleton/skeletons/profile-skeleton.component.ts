import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { layoutMessages } from '../../../i18n/catalogs/layout.messages';

@Component({
  selector: 'app-profile-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './profile-skeleton.component.html',
  styleUrls: ['./skeleton-base.css', './profile-skeleton.component.css'],
})
export class ProfileSkeletonComponent {
  readonly variant = input<'profile' | 'profile-progress' | 'profile-episode-ratings-map'>('profile');
  readonly label = input<string>(layoutMessages.loading);
  readonly compact = input(false);
  readonly showHero = input(true);

  protected readonly profileSummaryCards = [1, 2];
  protected readonly profileProgressMetrics = [1, 2, 3];
  protected readonly profileProgressCards = [1, 2, 3, 4, 5, 6];
  protected readonly profileEpisodeMapMetrics = [1, 2];
  protected readonly profileEpisodeMapCards = Array.from({ length: 20 }, (_, index) => index + 1);
  protected readonly profileTopFiveCards = [1, 2, 3, 4, 5];
  protected readonly profileRecentCards = [1, 2, 3, 4, 5, 6];
  protected readonly profileGenres = [1, 2, 3, 4, 5, 6];
  protected readonly profileRatingBars = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  protected readonly profileReviews = [1, 2, 3];
}
