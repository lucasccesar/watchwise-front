import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';
import { homeMessages } from '../../i18n/catalogs/home.messages';
import { ModalFocusDirective } from '../../directives/modal-focus.directive';
import { DialogBackdropComponent } from '../dialog-backdrop/dialog-backdrop.component';
import { parseCalendarDate, toLocalDateKey } from '../../utils/date';
import { formatPtBrFullUtcDate, formatPtBrMonthYear, formatPtBrShortDate } from '../../utils/formatters';
import { WATCHWISE_STAR_PATH } from '../../utils/watchwise-star';

export type RatingDialogContentType = 'MOVIE' | 'SERIES' | 'SEASON' | 'EPISODE';

export interface RatingDialogCompanion {
  id: string;
  name: string | null;
  username: string;
  profilePicture: string | null;
}

export interface RatingDialogValue {
  score: number | null;
  comment: string;
  watchedDate?: string | null;
  isRewatch?: boolean;
  watchedInTheater?: boolean;
  watchedWith?: string[];
}

export interface RatingDialogSubmission extends RatingDialogValue {
  watchedDate?: string;
  isRewatch?: boolean;
  watchedInTheater?: boolean;
  watchedWith?: string[];
}

export interface RatingDialogLabels {
  watchedOn: string;
  watchedWith: string;
  addPerson: string;
  followingEmpty: string;
  followingUnavailable: string;
  followingLoading: string;
  actionUnavailable: string;
  moreFollowing: string;
  retry: string;
  loading: string;
  watchedWithLimit: string;
  yourRating: string;
  yourReview: string;
  optional: string;
  reviewPlaceholder: string;
  rewatch: string;
  theater: string;
  remove: string;
  cancel: string;
  save: string;
  saving: string;
  chooseDate: string;
  previousMonth: string;
  nextMonth: string;
  weekdays: string[];
}

interface CalendarDay {
  date: string;
  day: number;
  inMonth: boolean;
  selected: boolean;
  disabled: boolean;
  ariaLabel: string;
}

@Component({
  selector: 'app-rating-dialog',
  standalone: true,
  imports: [DialogBackdropComponent, ModalFocusDirective, NgTemplateOutlet],
  templateUrl: './rating-dialog.component.html',
  styleUrls: ['./rating-dialog.component.css', './rating-dialog-movie.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RatingDialogComponent {
  private readonly defaultWatchedDate = toLocalDateKey();
  private lastInitialSignature: string | null = null;
  readonly type = input<RatingDialogContentType>('MOVIE');
  readonly title = input.required<string>();
  readonly subtitle = input.required<string>();
  readonly initialValue = input<Partial<RatingDialogValue>>({});
  readonly initialScore = input<number | null>(null);
  readonly initialComment = input('');
  readonly friends = input<RatingDialogCompanion[]>([]);
  readonly friendsLoaded = input(false);
  readonly friendsHasNext = input(false);
  readonly friendsLoading = input(false);
  readonly friendsError = input('');
  readonly saving = input(false);
  readonly loading = input(false);
  readonly loadError = input('');
  readonly canRemove = input(false);
  readonly allowClear = input(true);
  readonly allowEmpty = input(false);
  readonly labels = input<Partial<RatingDialogLabels>>({});
  readonly returnFocusTarget = input<HTMLElement | null>(null);
  readonly save = output<RatingDialogSubmission>();
  readonly remove = output<void>();
  readonly loadMoreFriends = output<void>();
  readonly retryFriends = output<void>();
  readonly retryLoad = output<void>();
  readonly dismiss = output<void>();

  protected readonly copy = homeMessages;
  protected readonly ratingStarPath = WATCHWISE_STAR_PATH;
  protected readonly score = signal<number | null>(null);
  protected readonly comment = signal('');
  protected readonly watchedDate = signal(this.defaultWatchedDate);
  protected readonly isRewatch = signal(false);
  protected readonly watchedInTheater = signal(false);
  protected readonly watchedWith = signal<string[]>([]);
  private readonly rewatchTouched = signal(false);
  private readonly theaterTouched = signal(false);
  private readonly companionsTouched = signal(false);
  protected readonly calendarOpen = signal(false);
  protected readonly calendarMonth = signal(this.firstOfMonth(new Date()));
  protected readonly ratingOptions = Array.from({ length: 10 }, (_, index) => index + 1);
  protected readonly displayDate = computed(() => this.type() === 'MOVIE' || this.type() === 'EPISODE');
  protected readonly displayMovieOptions = computed(() => this.type() === 'MOVIE');
  protected readonly displayRemoveAction = computed(() => this.canRemove() && (this.type() === 'MOVIE' || this.type() === 'EPISODE'));
  protected readonly calendarDays = computed(() => this.createCalendarDays(this.calendarMonth(), this.watchedDate()));
  protected readonly calendarMonthLabel = computed(() =>
    formatPtBrMonthYear(this.calendarMonth()),
  );
  protected readonly dateLabel = computed(() =>
    formatPtBrShortDate(this.watchedDate(), this.copy.dateUnavailable),
  );
  protected readonly canAdvanceCalendar = computed(() => {
    const month = this.calendarMonth();
    const today = new Date();
    return month.getFullYear() * 12 + month.getMonth() < today.getFullYear() * 12 + today.getMonth();
  });
  protected readonly text = computed<RatingDialogLabels>(() => {
    const labels = this.labels();
    return {
      watchedOn: labels.watchedOn ?? this.copy.watchedOn,
      watchedWith: labels.watchedWith ?? this.copy.watchedWith,
      addPerson: labels.addPerson ?? this.copy.addPerson,
      followingEmpty: labels.followingEmpty ?? this.copy.followingEmpty,
      followingUnavailable: labels.followingUnavailable ?? this.copy.followingUnavailable,
      followingLoading: labels.followingLoading ?? this.copy.followingLoading,
      actionUnavailable: labels.actionUnavailable ?? this.copy.actionUnavailableShort,
      moreFollowing: labels.moreFollowing ?? this.copy.moreFollowing,
      retry: labels.retry ?? this.copy.retryAction,
      loading: labels.loading ?? this.copy.ratingDialogLoading,
      watchedWithLimit: labels.watchedWithLimit ?? this.copy.watchedWithLimit,
      yourRating: labels.yourRating ?? this.copy.yourRating,
      yourReview: labels.yourReview ?? this.copy.yourReview,
      optional: labels.optional ?? this.copy.optional,
      reviewPlaceholder: labels.reviewPlaceholder ?? this.copy.reviewPlaceholder,
      rewatch: labels.rewatch ?? this.copy.ratingDialogRewatch,
      theater: labels.theater ?? this.copy.ratingDialogTheater,
      remove: labels.remove ?? this.copy.ratingDialogRemove,
      cancel: labels.cancel ?? this.copy.cancel,
      save: labels.save ?? this.copy.save,
      saving: labels.saving ?? this.copy.saving,
      chooseDate: labels.chooseDate ?? this.copy.chooseWatchDate,
      previousMonth: labels.previousMonth ?? this.copy.previousMonth,
      nextMonth: labels.nextMonth ?? this.copy.nextMonth,
      weekdays: labels.weekdays ?? this.copy.calendarWeekdays.split(' '),
    };
  });

  constructor() {
    effect(() => this.applyInitialValueIfChanged(this.initialValue()));
  }

  private applyInitialValueIfChanged(value: Partial<RatingDialogValue>): void {
    const score = value.score ?? this.initialScore();
    const comment = value.comment ?? this.initialComment();
    const date = value.watchedDate || this.defaultWatchedDate;
    const isRewatch = Boolean(value.isRewatch);
    const watchedInTheater = Boolean(value.watchedInTheater);
    const watchedWith = value.watchedWith ?? [];
    const signature = JSON.stringify([score, comment, date, isRewatch, watchedInTheater, watchedWith]);
    if (signature === this.lastInitialSignature) return;

    this.lastInitialSignature = signature;
    this.score.set(score);
    this.comment.set(comment);
    this.watchedDate.set(date);
    const parsedDate = parseCalendarDate(date);
    if (parsedDate) this.calendarMonth.set(this.firstOfMonth(parsedDate));
    this.isRewatch.set(isRewatch);
    this.watchedInTheater.set(watchedInTheater);
    this.watchedWith.set(watchedWith);
    this.rewatchTouched.set(false);
    this.theaterTouched.set(false);
    this.companionsTouched.set(false);
  }

  protected setScore(score: number): void {
    const existingScore = this.initialValue().score ?? this.initialScore();
    const canClear = this.allowClear() && (this.type() !== 'MOVIE' || existingScore === null);
    this.score.update((current) => canClear && current === score ? null : score);
  }

  protected updateComment(event: Event): void {
    this.comment.set((event.currentTarget as HTMLTextAreaElement).value);
  }

  protected toggleCalendar(): void {
    this.calendarOpen.update((open) => !open);
  }

  protected changeCalendarMonth(offset: number): void {
    const current = this.calendarMonth();
    const candidate = new Date(current.getFullYear(), current.getMonth() + offset, 1);
    const today = new Date();
    if (candidate.getFullYear() * 12 + candidate.getMonth() > today.getFullYear() * 12 + today.getMonth()) return;
    this.calendarMonth.set(candidate);
  }

  protected selectDate(date: string): void {
    this.watchedDate.set(date);
    this.calendarOpen.set(false);
  }

  protected toggleRewatch(): void {
    this.isRewatch.update((value) => !value);
    this.rewatchTouched.set(true);
  }

  protected toggleTheater(): void {
    this.watchedInTheater.update((value) => !value);
    this.theaterTouched.set(true);
  }

  protected isCompanionSelected(id: string): boolean {
    return this.watchedWith().includes(id);
  }

  protected toggleCompanion(id: string, event: Event): void {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    const selected = this.watchedWith();
    if (checked && selected.length >= 20) return;
    this.watchedWith.set(checked ? [...new Set([...selected, id])] : selected.filter((item) => item !== id));
    this.companionsTouched.set(true);
  }

  protected selectedCompanions(): RatingDialogCompanion[] {
    const selected = new Set(this.watchedWith());
    return this.friends().filter((friend) => selected.has(friend.id));
  }

  protected canSave(): boolean {
    return this.allowEmpty()
      || this.type() === 'MOVIE'
      || this.type() === 'EPISODE'
      || this.score() !== null
      || this.comment().trim().length > 0;
  }

  protected submitFromForm(event: SubmitEvent): void {
    event.preventDefault();
    this.submit();
  }

  protected submit(): void {
    if (this.saving() || this.loading() || this.loadError() || !this.canSave()) return;
    const submission: RatingDialogSubmission = {
      score: this.score(),
      comment: this.comment().trim(),
    };
    if (this.displayDate()) submission.watchedDate = this.watchedDate();
    if (this.displayMovieOptions()) {
      const initial = this.initialValue();
      if (initial.isRewatch !== undefined || this.rewatchTouched()) submission.isRewatch = this.isRewatch();
      if (initial.watchedInTheater !== undefined || this.theaterTouched()) submission.watchedInTheater = this.watchedInTheater();
      if (initial.watchedWith !== undefined || this.companionsTouched()) submission.watchedWith = this.watchedWith();
    }
    this.save.emit(submission);
  }

  private createCalendarDays(month: Date, selectedDate: string): CalendarDay[] {
    const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
    const gridStart = new Date(month.getFullYear(), month.getMonth(), 1 - firstDay.getDay());
    const todayKey = toLocalDateKey();
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index);
      const dateKey = toLocalDateKey(date);
      return {
        date: dateKey,
        day: date.getDate(),
        inMonth: date.getMonth() === month.getMonth(),
        selected: dateKey === selectedDate,
        disabled: dateKey > todayKey,
        ariaLabel: formatPtBrFullUtcDate(dateKey),
      };
    });
  }

  private firstOfMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

}
