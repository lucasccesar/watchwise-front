import { HttpErrorResponse } from '@angular/common/http';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { readViewOption, readViewPage, writeViewQuery } from '../../../../shared/utils/view-query-state';
import { picksMessages } from '../../../../shared/i18n/catalogs/picks.messages';
import { PicksApiService, PicksOrigin, PicksTemplatePage, PicksTemplatePreview, PicksTemplateSort } from '../../data-access/picks-api.service';
import { PicksPageHeroComponent } from '../../shared/picks-page-hero.component';
import { ListSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/list-skeleton.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { formatPtBrNumber } from '../../../../shared/utils/formatters';

type PicksSection = 'explore' | 'all';
type PicksLoadState = 'loading' | 'ready' | 'error';

@Component({
  selector: 'app-picks-explore',
  standalone: true,
  imports: [RouterLink, DecimalPipe, NgTemplateOutlet, PicksPageHeroComponent, ListSkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './picks-explore.component.html',
  styleUrls: ['./picks-explore.component.css', '../../shared/picks-shared.css'],
})
export class PicksExploreComponent {
  protected readonly copy = picksMessages;
  protected readonly status = signal<PicksLoadState>('loading');
  protected readonly section = signal<PicksSection>('explore');
  protected readonly myTemplatesOnly = signal(false);
  protected readonly origin = signal<PicksOrigin | null>(null);
  protected readonly query = signal('');
  protected readonly popular = signal<PicksTemplatePage | null>(null);
  protected readonly mostPicked = signal<PicksTemplatePage | null>(null);
  protected readonly recent = signal<PicksTemplatePage | null>(null);
  protected readonly allTemplates = signal<PicksTemplatePage | null>(null);
  protected readonly myPicksCount = signal<number | null>(null);
  protected readonly myTemplatesCount = signal<number | null>(null);
  protected readonly allSort = signal<PicksTemplateSort>('POPULAR_WEEK');
  protected readonly allPage = signal(1);
  protected readonly error = signal('');
  protected readonly sectionErrors = signal<ReadonlySet<PicksTemplateSort>>(new Set());
  protected readonly loadingSections = signal<ReadonlySet<PicksTemplateSort>>(new Set());
  protected readonly busyLikeIds = signal<ReadonlySet<string>>(new Set());
  protected readonly heroStats = computed(() => {
    const picks = this.myPicksCount();
    const templates = this.myTemplatesCount();
    if (picks === null || templates === null) return null;
    return this.copy.pickStats
      .replace('{picks}', formatPtBrNumber(picks))
      .replace('{templates}', formatPtBrNumber(templates));
  });
  protected readonly heroBackdropPath = computed(() => this.section() === 'all'
    ? this.allTemplates()?.backdropPath ?? null
    : this.popular()?.backdropPath ?? this.mostPicked()?.backdropPath ?? this.recent()?.backdropPath ?? null);

  private readonly api = inject(PicksApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly destroyRef = inject(DestroyRef);
  private reads = new Subscription();
  private readonly emptyPage: PicksTemplatePage = { content: [], page: 1, size: 20, totalElements: 0, totalPages: 0, hasNext: false };

  constructor() {
    const isCatalogRoute = this.route.snapshot.pathFromRoot.some((route) => route.routeConfig?.path === 'picks/templates');
    this.section.set(isCatalogRoute ? 'all' : 'explore');
    this.loadStats();
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(query => {
      this.myTemplatesOnly.set(isCatalogRoute && query.get('scope') === 'mine');
      this.origin.set(readViewOption(query.get('origin'), ['OFFICIAL', 'COMMUNITY'] as const));
      this.allSort.set(readViewOption(query.get('sort'), ['POPULAR_WEEK', 'MOST_PICKED', 'RECENT'] as const, 'POPULAR_WEEK'));
      this.query.set(query.get('name') ?? '');
      this.allPage.set(isCatalogRoute ? readViewPage(query.get('page')) : 1);
      this.load();
    });
  }

  protected load(): void {
    this.reads.unsubscribe();
    this.reads = new Subscription();
    this.status.set('loading');
    this.error.set('');
    const name = this.query().trim() || undefined;
    if (this.section() === 'all') {
      const request = this.myTemplatesOnly()
        ? this.api.getMyTemplates({ page: this.allPage(), size: 5, sort: 'RECENT' })
        : this.api.getTemplates({ origin: this.origin() ?? undefined, name, page: this.allPage(), size: 20, sort: this.allSort() });
      this.reads.add(request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (page) => {
          const lastPage = Math.max(1, page.totalPages);
          if (this.allPage() > lastPage) {
            this.updateQueryParams({ page: lastPage === 1 ? null : lastPage }, true);
            return;
          }
          this.allTemplates.set(page);
          this.status.set('ready');
        },
        error: (error: unknown) => this.fail(error),
      }));
      return;
    }
    this.sectionErrors.set(new Set());
    const sections = [
      ['POPULAR_WEEK', this.popular], ['MOST_PICKED', this.mostPicked], ['RECENT', this.recent],
    ] as const;
    this.loadingSections.set(new Set(sections.map(([sort]) => sort)));
    sections.forEach(([, page]) => page.set(null));
    for (const [sort, page] of sections) {
      this.reads.add(this.api.getTemplates({ origin: this.origin() ?? undefined, name, page: 1, size: 5, sort })
        .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
          next: result => {
            page.set(result);
            this.finishSection(sort);
            this.status.set('ready');
          },
          error: (error: unknown) => {
            this.sectionErrors.update(errors => new Set([...errors, sort]));
            this.finishSection(sort);
            if (this.sectionErrors().size === sections.length) this.fail(error);
            else this.status.set('ready');
          },
        }));
    }
  }

  private finishSection(sort: PicksTemplateSort): void {
    this.loadingSections.update(sections => {
      const remaining = new Set(sections);
      remaining.delete(sort);
      return remaining;
    });
  }

  protected selectOrigin(origin: PicksOrigin | null): void { this.updateQueryParams({ origin }, true); }
  protected updateQuery(event: Event): void { this.query.set((event.target as HTMLInputElement).value); }
  protected submitSearch(event: Event): void {
    event.preventDefault();
    this.updateQueryParams({ name: this.query().trim() || null }, true);
  }
  protected setAllSort(value: string): void {
    if (value !== 'POPULAR_WEEK' && value !== 'MOST_PICKED' && value !== 'RECENT') return;
    if (this.allSort() === value) return;
    this.updateQueryParams({ sort: value }, true);
  }
  protected previousAllPage(): void {
    if (this.allPage() <= 1) return;
    this.updateQueryParams({ page: this.allPage() === 2 ? null : this.allPage() - 1 }, false);
  }
  protected nextAllPage(): void {
    if (!this.allTemplates()?.hasNext) return;
    this.updateQueryParams({ page: this.allPage() + 1 }, false);
  }

  private updateQueryParams(params: Record<string, number | string | null>, replaceUrl: boolean): void {
    void writeViewQuery(this.router, this.route, params, replaceUrl);
  }
  protected trackTemplate(_index: number, template: PicksTemplatePreview): string { return template.id; }

  protected toggleLike(template: PicksTemplatePreview, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.busyLikeIds().has(template.id)) return;
    this.busyLikeIds.update((current) => new Set(current).add(template.id));
    const request = template.isLikedByViewer ? this.api.unlikeTemplate(template.id) : this.api.likeTemplate(template.id);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        const liked = !template.isLikedByViewer;
        const updatePage = (page: PicksTemplatePage | null): PicksTemplatePage | null => page ? {
          ...page,
          content: page.content.map((item) => item.id === template.id ? {
            ...item,
            isLikedByViewer: liked,
            likesCount: Math.max(0, (item.likesCount ?? 0) + (liked ? 1 : -1)),
          } : item),
        } : page;
        this.popular.update(updatePage);
        this.mostPicked.update(updatePage);
        this.recent.update(updatePage);
        this.allTemplates.update(updatePage);
        this.busyLikeIds.update((current) => { const next = new Set(current); next.delete(template.id); return next; });
      },
      error: () => {
        this.busyLikeIds.update((current) => { const next = new Set(current); next.delete(template.id); return next; });
        this.toasts.error(this.copy.likeError);
      },
    });
  }

  protected creatorName(template: PicksTemplatePreview): string { return template.creator?.name || template.creator?.username || this.copy.unknownCreator; }
  protected templateRoute(template: PicksTemplatePreview): string[] { return ['/picks/templates', template.id]; }
  protected pickRoute(template: PicksTemplatePreview): string[] | null { return template.latestMyPickId ? ['/picks', template.latestMyPickId] : null; }
  protected pageCount(page: PicksTemplatePage | null): string { return this.copy.templateCount.replace('{count}', formatPtBrNumber(page?.totalElements)); }
  protected myTemplateCountLabel(): string { return this.copy.templateCount.replace('{count}', formatPtBrNumber(this.myTemplatesCount())); }
  protected dateLabel(date: string | null): string { return date ? new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date)) : ''; }

  private loadStats(): void {
    this.api.getMyTotals().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ picksCount, templatesCount }) => {
        this.myPicksCount.set(picksCount);
        this.myTemplatesCount.set(templatesCount);
      },
      error: () => {
        this.myPicksCount.set(null);
        this.myTemplatesCount.set(null);
      },
    });
  }

  private fail(error: unknown): void {
    this.status.set('error');
    this.error.set(error instanceof HttpErrorResponse && error.status === 0 ? this.copy.connectionError : this.copy.loadError);
    this.popular.set(this.emptyPage); this.mostPicked.set(this.emptyPage); this.recent.set(this.emptyPage);
    this.allTemplates.set(this.emptyPage);
  }
}
