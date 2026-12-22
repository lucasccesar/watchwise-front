import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { layoutMessages } from '../../i18n/catalogs/layout.messages';
import { HomeSkeletonComponent } from './skeletons/home-skeleton.component';
import { ProfileSkeletonComponent } from './skeletons/profile-skeleton.component';
import { ContentSkeletonComponent } from './skeletons/content-skeleton.component';
import { ListSkeletonComponent } from './skeletons/list-skeleton.component';
import { FeedSkeletonComponent } from './skeletons/feed-skeleton.component';

export type PageSkeletonVariant = 'cards' | 'calendar' | 'connections' | 'content' | 'episode-content' | 'detail' | 'list' | 'profile' | 'profile-progress' | 'profile-episode-ratings-map' | 'rows' | 'settings';

@Component({
  selector: 'app-page-skeleton',
  imports: [HomeSkeletonComponent, ProfileSkeletonComponent, ContentSkeletonComponent, ListSkeletonComponent, FeedSkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './page-skeleton.component.html',
  styles: ':host { display: contents; }',
})
export class PageSkeletonComponent {
  readonly variant = input<PageSkeletonVariant>('cards');
  readonly label = input<string>(layoutMessages.loading);
  readonly compact = input(false);
}
