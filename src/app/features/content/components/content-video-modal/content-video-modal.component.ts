import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { ModalScrollLockDirective } from '../../../../shared/directives/modal-scroll-lock.directive';
import { formatPtBrNumber } from '../../../../shared/utils/formatters';
import type { MovieVideo } from '../../data-access/content-api.service';
import { movieMessages } from '../../i18n/movie.messages';
import { getExternalVideoUrl, getVideoPlatformLabel, getYoutubeEmbedUrl, getYoutubeThumbnailUrl } from '../../utils/content-video.utils';

@Component({
  selector: 'app-content-video-modal',
  imports: [ModalFocusDirective, ModalScrollLockDirective],
  templateUrl: './content-video-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContentVideoModalComponent {
  readonly videos = input.required<readonly MovieVideo[]>();
  readonly title = input.required<string>();
  readonly returnFocus = input<HTMLElement | null>(null);
  readonly dismissed = output<void>();
  protected readonly copy = movieMessages['pt-BR'];
  private readonly sanitizer = inject(DomSanitizer);
  private readonly selection = signal<MovieVideo | null>(null);
  protected readonly playing = signal(false);
  protected readonly current = computed(() => {
    const videos = this.videos();
    const selection = this.selection();
    return (selection && videos.includes(selection) ? selection : videos[0]) ?? null;
  });
  protected readonly embedUrl = computed(() => {
    const video = this.current();
    const url = video && getYoutubeEmbedUrl(video);
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null;
  });
  protected readonly externalUrl = computed(() => {
    const video = this.current();
    return video ? getExternalVideoUrl(video.url)?.href ?? null : null;
  });
  protected readonly countLabel = computed(() => this.copy.videoCount.replace('{count}', formatPtBrNumber(this.videos().length)));
  protected readonly thumbnail = getYoutubeThumbnailUrl;
  protected readonly platform = getVideoPlatformLabel;

  protected choose(video: MovieVideo): void {
    this.playing.set(false);
    this.selection.set(video);
  }
}
