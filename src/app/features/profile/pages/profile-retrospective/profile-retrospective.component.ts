import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { ProfileCountryMapComponent } from '../../components/profile-country-map/profile-country-map.component';
import { ProfileAllTimeEdition, ProfileAllTimeStats, ProfileMonthReview, ProfileYearReview } from '../../data-access/profile-api.service';
import { toLocalDateKey } from '../../../../shared/utils/date';
import { ProfileTab } from '../../state/profile-tab';

@Component({
  selector: 'app-profile-retrospective',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-retrospective.component.html',
  styleUrls: ['./profile-retrospective.component.css', './profile-retrospective-responsive.css'],
  imports: [RouterLink, DecimalPipe, ProfileCountryMapComponent, ResponsiveBannerComponent],
})
export class ProfileRetrospectiveComponent extends ProfileTab {
  protected readonly monthReview = signal<ProfileMonthReview | null>(null);

  protected readonly yearReview = signal<ProfileYearReview | null>(null);

  protected readonly allTime = signal<ProfileAllTimeStats | null>(null);

  protected readonly allTimeEdition = signal<ProfileAllTimeEdition | null>(null);

  protected readonly selectedMonth = signal(new Date().toISOString().slice(0, 7));

  protected readonly selectedYear = signal(new Date().getFullYear());

  protected readonly ratingScores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  protected formatHours(totalMinutes: number | null | undefined): string {
    return (Math.max(0, totalMinutes ?? 0) / 60).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  }

  protected genreBarWidth(count: number, items: readonly { count: number }[]): string {
    const maximum = Math.max(1, ...items.map((item) => item.count));
    return Math.max(3, Math.round((count / maximum) * 100)) + '%';
  }

  protected countBarWidth(count: number, items: readonly { count: number }[]): string {
    const maximum = Math.max(1, ...items.map((item) => item.count));
    return Math.max(3, Math.round((count / maximum) * 100)) + '%';
  }

  protected barHeight(value: number, maximum: number): string {
    return Math.max(5, Math.round((value / Math.max(1, maximum)) * 100)) + '%';
  }

  protected ratingCount(distribution: readonly { score: number; count: number }[], score: number): number {
    return distribution.find((item) => item.score === score)?.count ?? 0;
  }

  protected ratingTotal(distribution: readonly { score: number; count: number }[]): number {
    return distribution.reduce((total, item) => total + item.count, 0);
  }

  protected ratingBarHeight(count: number, distribution: readonly { score: number; count: number }[]): string {
    const maximum = Math.max(1, ...distribution.map((item) => item.count));
    return Math.max(3, Math.round((count / maximum) * 100)) + '%';
  }

  protected weekdayName(dayOfWeek: number): string {
    const names = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
    return names[((dayOfWeek % 7) + 7) % 7];
  }

  protected busiestDay(items: readonly { watchedDate: string; minutesWatched: number }[]): { watchedDate: string; minutesWatched: number } {
    return items.reduce((busiest, day) => day.minutesWatched > busiest.minutesWatched ? day : busiest, items[0] ?? { watchedDate: '', minutesWatched: 0 });
  }

  protected busiestByCount<T extends { count: number }>(items: readonly T[]): T {
    return items.reduce((busiest, item) => item.count > busiest.count ? item : busiest, items[0] ?? ({ count: 0 } as T));
  }

  protected quietestByCount<T extends { count: number }>(items: readonly T[]): T {
    return items.reduce((quietest, item) => item.count < quietest.count ? item : quietest, items[0] ?? ({ count: 0 } as T));
  }

  protected daysInMonth(month: string): number {
    const [year, number] = month.split('-').map(Number);
    return new Date(Date.UTC(year, number, 0)).getUTCDate();
  }

  protected elapsedDaysInMonth(month: string): number {
    const today = new Date();
    const currentMonth = today.toISOString().slice(0, 7);
    return Math.max(1, month === currentMonth ? today.getDate() : this.daysInMonth(month));
  }

  protected maxCount(items: readonly { count: number }[]): number {
    return Math.max(1, ...items.map((item) => item.count));
  }

  protected maxMinutes(items: readonly { minutesWatched: number }[]): number {
    return Math.max(1, ...items.map((item) => item.minutesWatched));
  }

  protected monthChange(offset: number): void {
    const [year, month] = this.selectedMonth().split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1 + offset, 1));
    this.selectedMonth.set(next.toISOString().slice(0, 7));
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected yearChange(offset: number): void {
    this.selectedYear.update((year) => year + offset);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected monthLabel(month: string): string {
    const [year, number] = month.split('-').map(Number);
    return new Date(Date.UTC(year, number - 1, 1)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  protected monthName(month: number): string {
    return new Date(Date.UTC(2026, month - 1, 1)).toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' });
  }

  protected loadSection(userId: string, preserveExisting = false): void {
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;
    const section = this.section();
    const mode = this.mode();
    if (!preserveExisting) this.resetSectionData();
    if (section === 'month-in-review') {
      this.readCurrentSection(userId, this.profileApi.getMonthReview(userId, mode, this.selectedMonth()),
        (data) => this.monthReview.set(data));
      return;
    }

    if (section === 'year-in-review') {
      this.readCurrentSection(userId, this.profileApi.getYearReview(userId, mode, this.selectedYear()),
        (data) => this.yearReview.set(data));
      return;
    }

    if (section === 'all-time-stats') {
      const sectionName = this.section();
      const profileVersion = this.profileLoadVersion;
      const allTimeRequest = new Subscription();
      this.sectionRequest = allTimeRequest;
      const isCurrent = (): boolean => !allTimeRequest.closed && this.sectionRequest === allTimeRequest
        && this.profileLoadVersion === profileVersion && this.section() === sectionName
        && this.profile()?.id === userId && this.status() !== 'private' && this.status() !== 'error';
      allTimeRequest.add(this.profileApi.getAllTimeStats(userId).subscribe({
        next: (data) => { if (isCurrent()) this.allTime.set(data); },
        error: (error: unknown) => { if (isCurrent()) this.handleError(error); },
      }));
      allTimeRequest.add(this.profileApi.getAllTimeEdition(userId, mode).subscribe({
        next: (data) => { if (isCurrent()) this.allTimeEdition.set(data); },
        error: (error: unknown) => { if (isCurrent()) this.handleError(error); },
      }));
    }
  }

  protected override applySectionQuery(value: (...names: string[]) => string | null): void {
    const month = value('month');
    this.selectedMonth.set(month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : toLocalDateKey().slice(0, 7));
    const year = Number(value('year'));
    this.selectedYear.set(Number.isInteger(year) && year >= 1900 && year <= 9999 ? year : new Date().getFullYear());
  }

  protected override sectionQueryParams(): Record<string, string | number | null> {
    const section = this.section();
    return {
      month: section === 'month-in-review' && this.selectedMonth() !== toLocalDateKey().slice(0, 7) ? this.selectedMonth() : null,
      year: section === 'year-in-review' && this.selectedYear() !== new Date().getFullYear() ? this.selectedYear() : null,
    };
  }

  protected override resetSectionNavigation(): void {
    this.selectedMonth.set(toLocalDateKey().slice(0, 7));
    this.selectedYear.set(new Date().getFullYear());
  }
  constructor() {
    super();
    this.start('month-in-review');
  }
  protected resetSectionData(): void {
    this.monthReview.set(null);
    this.yearReview.set(null);
    this.allTime.set(null);
    this.allTimeEdition.set(null);
  }
}
