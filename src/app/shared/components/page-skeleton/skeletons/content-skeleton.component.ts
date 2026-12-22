import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { layoutMessages } from '../../../i18n/catalogs/layout.messages';

@Component({
  selector: 'app-content-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './content-skeleton.component.html',
  styleUrls: ['./skeleton-base.css', './content-skeleton.component.css'],
})
export class ContentSkeletonComponent {
  readonly variant = input<'content' | 'episode-content'>('content');
  readonly label = input<string>(layoutMessages.loading);
  readonly compact = input(false);

  protected readonly cards = [1, 2, 3, 4, 5, 6];
  protected readonly compactCards = [1, 2, 3, 4];
}
