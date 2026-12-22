import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { layoutMessages } from '../../../i18n/catalogs/layout.messages';

@Component({
  selector: 'app-home-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home-skeleton.component.html',
  styleUrls: ['./skeleton-base.css', './home-skeleton.component.css'],
})
export class HomeSkeletonComponent {
  readonly variant = input<'calendar'>('calendar');
  readonly label = input<string>(layoutMessages.loading);
  readonly compact = input(false);

  protected readonly calendarDays = Array.from({ length: 10 }, (_, index) => index);
  protected readonly calendarEventRows = [0, 1];
  protected readonly calendarSingleEvent = [0];
}
