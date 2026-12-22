import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, viewChild, type ElementRef } from '@angular/core';
import { CommentItemComponent } from '../../../../shared/components/comment-item/comment-item.component';
import { buildCommentTree } from '../../../../shared/components/comment-item/comment-tree';
import { FeedSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/feed-skeleton.component';
import { parseCalendarDate } from '../../../../shared/utils/date';
import { formatPtBrNumber, formatPtBrShortDate } from '../../../../shared/utils/formatters';
import type { ContentComment } from '../../data-access/content-api.service';
import { movieMessages } from '../../i18n/movie.messages';

const longDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

@Component({
  selector: 'section[appContentComments]',
  standalone: true,
  imports: [CommentItemComponent, NgTemplateOutlet, FeedSkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './content-comments-section.component.html',
  host: { '[id]': 'sectionId()', '[attr.aria-labelledby]': 'sectionId() + "-title"' },
})
export class ContentCommentsSectionComponent {
  readonly kind = input.required<'movie' | 'series' | 'season' | 'episode'>();
  readonly count = input.required<number>();
  readonly comments = input.required<readonly ContentComment[]>();
  readonly draft = input.required<string>();
  readonly replyTo = input<ContentComment | null>(null);
  readonly viewerId = input<string | null>(null);
  readonly avatar = input<string | null>(null);
  readonly spoiler = input(false);
  readonly pending = input(false);
  readonly loading = input(false);
  readonly error = input('');
  readonly failed = input(false);
  readonly hasNext = input(false);

  readonly draftChange = output<string>();
  readonly spoilerChange = output<boolean>();
  readonly replyChange = output<ContentComment | null>();
  readonly commentSubmit = output<SubmitEvent>();
  readonly like = output<ContentComment>();
  readonly remove = output<ContentComment>();
  readonly loadMore = output<void>();
  readonly retry = output<void>();

  protected readonly copy = movieMessages['pt-BR'];
  protected readonly maxLength = 280;
  protected readonly sectionId = computed(() => this.kind() + '-comments');
  protected readonly inputId = computed(() => this.kind() + '-comment-input');
  protected readonly compact = computed(() => this.kind() === 'series' || this.kind() === 'season');
  protected readonly threads = computed(() => buildCommentTree(this.comments()));
  protected readonly countLabel = computed(() => {
    const count = formatPtBrNumber(this.count());
    return this.kind() === 'movie' ? this.copy.commentsCount.replace('{count}', count) : count;
  });
  protected readonly placeholder = computed(() => {
    if (this.kind() !== 'episode') return this.copy.commentPlaceholder;
    return this.replyTo() ? this.copy.commentReplyPlaceholder : this.copy.episodeCommentPlaceholder;
  });
  protected readonly showSkeleton = computed(() =>
    this.loading() && (this.kind() !== 'episode' || !this.threads().length),
  );
  protected readonly canSubmit = computed(() => {
    const length = this.draft().trim().length;
    return length > 0 && length <= this.maxLength && !this.pending();
  });
  protected readonly formatCount = formatPtBrNumber;
  private readonly field = viewChild.required<ElementRef<HTMLTextAreaElement>>('field');

  protected authorName(comment: ContentComment): string {
    return comment.user.name || (this.kind() === 'episode' ? comment.user.username : '@' + comment.user.username);
  }

  protected dateLabel(value: string): string {
    if (this.compact()) return formatPtBrShortDate(value);
    const date = parseCalendarDate(value);
    return date ? longDate.format(date) : '';
  }

  protected startReply(comment: ContentComment): void {
    this.replyChange.emit(comment);
    this.field().nativeElement.focus();
  }

  protected submit(event: SubmitEvent): void {
    event.preventDefault();
    if (this.canSubmit()) this.commentSubmit.emit(event);
  }
}
