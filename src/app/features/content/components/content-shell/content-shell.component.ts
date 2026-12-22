import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';
import { RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-content-shell',
  imports: [RouterOutlet],
  template: '<router-outlet />',
  styles: 'app-content-shell { display: contents; }',
  styleUrls: [
    '../../styles/content-shared.css',
    '../../styles/content-discussion.css',
    '../../styles/content-watch-dialogs.css',
    '../../styles/content-hero-layout.css',
    '../../styles/content-media-layout.css',
    '../../styles/content-responsive.css',
    '../../styles/content-discussion-layout.css',
    '../../styles/content-series-layout.css',
    '../../styles/content-series-responsive.css',
    '../../styles/content-action-controls.css',
    '../../styles/content-watch-edit.css',
  ],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContentShellComponent {}
