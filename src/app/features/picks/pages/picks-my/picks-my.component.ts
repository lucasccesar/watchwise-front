import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, distinctUntilChanged, map } from 'rxjs';
import { readViewPage, writeViewQuery } from '../../../../shared/utils/view-query-state';
import { PicksApiService, PicksMyListCard, PicksMyListPage, PicksTemplatePage, PicksTemplatePreview } from '../../data-access/picks-api.service';
import { messageCatalog } from '../../../../shared/i18n/messages';
import { PicksPageHeroComponent } from '../../shared/picks-page-hero.component';
import { PageSkeletonComponent } from '../../../../shared/components/page-skeleton/page-skeleton.component';
import { CheckIconComponent } from '../../../../shared/components/check-icon/check-icon.component';

type PicksLoadState = 'loading' | 'ready' | 'error';

@Component({
  selector: 'app-picks-my',
  standalone: true,
  imports: [RouterLink, PicksPageHeroComponent, PageSkeletonComponent, CheckIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './picks-my.component.html',
  styleUrls: ['./picks-my.component.css', '../../shared/picks-shared.css'],
})
export class PicksMyComponent {
  protected readonly copy = messageCatalog['pt-BR'].picksPage;
  protected readonly pickCopy = messageCatalog['pt-BR'].pickTemplatePage;
  protected readonly status = signal<PicksLoadState>('loading');
  protected readonly page = signal(1);
  protected readonly picks = signal<PicksMyListPage | null>(null);
  protected readonly templatesPageNumber = signal(1);
  protected readonly templates = signal<PicksTemplatePage | null>(null);
  protected readonly templatesStatus = signal<PicksLoadState>('loading');
  protected readonly templatesError = signal('');
  protected readonly templateCount = signal<number | null>(null);
  protected readonly error = signal('');
  protected readonly statsText = computed(() => {
    const page = this.picks();
    const templates = this.templateCount();
    if (!page || templates === null) return null;
    return this.copy.pickStats
      .replace('{picks}', new Intl.NumberFormat('pt-BR').format(page.totalElements))
      .replace('{templates}', new Intl.NumberFormat('pt-BR').format(templates));
  });

  private readonly api = inject(PicksApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private picksRequest?: Subscription;
  private templatesRequest?: Subscription;
  private readonly pageSize = 10;
  private readonly templatesPageSize = 5;

  constructor() {
    this.route.queryParamMap.pipe(
      map(query => readViewPage(query.get('page'))), distinctUntilChanged(), takeUntilDestroyed(),
    ).subscribe(page => {
      this.page.set(page);
      this.load();
    });
    this.route.queryParamMap.pipe(
      map(query => readViewPage(query.get('templatesPage'))), distinctUntilChanged(), takeUntilDestroyed(),
    ).subscribe(page => {
      this.templatesPageNumber.set(page);
      this.loadTemplates();
    });
  }

  protected load(): void {
    this.picksRequest?.unsubscribe();
    this.status.set('loading');
    this.error.set('');
    this.picksRequest = this.api.getMyPicksList(this.page(), this.pageSize).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (page) => {
        if (this.page() > Math.max(1, page.totalPages)) {
          this.updatePage('page', Math.max(1, page.totalPages), true);
          return;
        }
        this.picks.set(page);
        this.status.set('ready');
      },
      error: (error: unknown) => {
        this.status.set('error');
        this.error.set(error instanceof HttpErrorResponse && error.status === 0 ? this.copy.connectionError : this.copy.loadPicksError);
      },
    });
  }

  protected nextPage(): void {
    if (!this.picks()?.hasNext) return;
    this.updatePage('page', this.page() + 1);
  }

  protected previousPage(): void {
    if (this.page() <= 1) return;
    this.updatePage('page', this.page() - 1);
  }

  protected loadTemplates(): void {
    this.templatesRequest?.unsubscribe();
    this.templatesStatus.set('loading');
    this.templatesError.set('');
    this.templatesRequest = this.api.getMyTemplates({ page: this.templatesPageNumber(), size: this.templatesPageSize, sort: 'RECENT' })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (page) => {
        if (this.templatesPageNumber() > Math.max(1, page.totalPages)) {
          this.updatePage('templatesPage', Math.max(1, page.totalPages), true);
          return;
        }
        this.templates.set(page);
        this.templateCount.set(page.totalElements);
        this.templatesStatus.set('ready');
      },
      error: (error: unknown) => {
        this.templatesStatus.set('error');
        this.templatesError.set(error instanceof HttpErrorResponse && error.status === 0 ? this.copy.connectionError : this.copy.loadMyTemplatesError);
      },
    });
  }

  protected nextTemplatesPage(): void {
    if (!this.templates()?.hasNext) return;
    this.updatePage('templatesPage', this.templatesPageNumber() + 1);
  }

  protected previousTemplatesPage(): void {
    if (this.templatesPageNumber() <= 1) return;
    this.updatePage('templatesPage', this.templatesPageNumber() - 1);
  }

  private updatePage(key: 'page' | 'templatesPage', page: number, replaceUrl = false): void {
    void writeViewQuery(this.router, this.route, { [key]: page === 1 ? null : page }, replaceUrl);
  }

  protected trackPick(_index: number, pick: PicksMyListCard): string { return pick.id; }
  protected pickRoute(pick: PicksMyListCard): string[] { return ['/picks', pick.id]; }
  protected templateRoute(template: PicksTemplatePreview): string[] { return ['/picks/templates', template.id]; }
  protected trackTemplate(_index: number, template: PicksTemplatePreview): string { return template.id; }
  protected templateOriginLabel(template: PicksTemplatePreview): string { return template.origin === 'OFFICIAL' ? this.copy.official : this.copy.community; }
  protected templateCountLabel(): string { return this.countLabel(this.templateCount() ?? 0); }
  protected creatorName(pick: PicksMyListCard): string { return pick.picksTemplate.creator?.name || pick.picksTemplate.creator?.username || this.copy.unknownCreator; }
  protected creatorHandle(pick: PicksMyListCard): string | null { return pick.picksTemplate.creator?.username ? '@' + pick.picksTemplate.creator.username : null; }
  protected visibilityLabel(pick: PicksMyListCard): string {
    if (pick.visibility === 'FOLLOWERS') return this.pickCopy.followers;
    if (pick.visibility === 'PRIVATE') return this.pickCopy.private;
    return this.pickCopy.public;
  }
  protected dateLabel(date: string | null): string {
    if (!date) return '';
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date));
  }
  protected progressLabel(pick: PicksMyListCard): string {
    return this.copy.pickProgress
      .replace('{answered}', new Intl.NumberFormat('pt-BR').format(pick.answeredCategoriesCount))
      .replace('{total}', new Intl.NumberFormat('pt-BR').format(pick.totalCategoriesCount));
  }
  protected progressPercent(pick: PicksMyListCard): number {
    if (!pick.totalCategoriesCount) return 0;
    return Math.min(100, Math.round((pick.answeredCategoriesCount / pick.totalCategoriesCount) * 100));
  }
  protected extraAnswers(pick: PicksMyListCard): number {
    return Math.max(0, pick.answeredCategoriesCount - (pick.answeredCategories?.length ?? 0));
  }
  protected countLabel(count: number): string {
    return this.copy.templateCount.replace('{count}', new Intl.NumberFormat('pt-BR').format(count));
  }
  protected pageLabel(): string {
    return this.copy.pageOf
      .replace('{page}', this.page().toString())
      .replace('{total}', (this.picks()?.totalPages ?? 1).toString());
  }
  protected templatesPageLabel(): string {
    return this.copy.pageOf
      .replace('{page}', this.templatesPageNumber().toString())
      .replace('{total}', (this.templates()?.totalPages ?? 1).toString());
  }
}
