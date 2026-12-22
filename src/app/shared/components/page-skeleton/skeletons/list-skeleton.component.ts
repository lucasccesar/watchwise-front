import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { layoutMessages } from '../../../i18n/catalogs/layout.messages';

@Component({
  selector: 'app-list-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './list-skeleton.component.html',
  styleUrls: ['./skeleton-base.css', './list-skeleton.component.css'],
})
export class ListSkeletonComponent {
  readonly variant = input<'cards' | 'settings' | 'detail'>('cards');
  readonly label = input<string>(layoutMessages.loading);
  readonly compact = input(false);

  protected readonly cards = [1, 2, 3, 4, 5, 6];
  protected readonly compactCards = [1, 2, 3, 4];
  protected readonly rows = [1, 2, 3, 4, 5, 6];
}
