import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { layoutMessages } from '../../../i18n/catalogs/layout.messages';

@Component({
  selector: 'app-feed-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './feed-skeleton.component.html',
  styleUrl: './skeleton-base.css',
})
export class FeedSkeletonComponent {
  readonly variant = input<'connections' | 'rows' | 'list'>('connections');
  readonly label = input<string>(layoutMessages.loading);
  readonly compact = input(false);

  protected readonly compactCards = [1, 2, 3, 4];
  protected readonly rows = [1, 2, 3, 4, 5, 6];
}
