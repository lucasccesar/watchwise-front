import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { DialogBackdropComponent } from '../../../../shared/components/dialog-backdrop/dialog-backdrop.component';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { ContentApiService, ContentEpisodeSelection, ContentSeasonSelection } from '../../../content/data-access/content-api.service';
import { SearchApiService, SearchContentView, SearchPersonView, SearchView } from '../../../search-content/data-access/search-api.service';
import { PicksApiService, PickCreationSelection, PicksTemplateCategoryInput, PicksTemplateCreation } from '../../data-access/picks-api.service';
import { AuthSessionService } from '../../../../core/session/session.service';
import { PublicationAttempt } from '../../../../core/publication/publication-attempt';
import { pickCreatePageMessages, pickImportPageMessages, picksMessages } from '../../../../shared/i18n/catalogs/picks.messages';
import { publicationMessages } from '../../../../shared/i18n/catalogs/lists.messages';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { tmdbImageUrl, type TmdbImageSize } from '../../../../shared/utils/tmdb-image-url';
import { hasValidPickDateRange, isPickCoverUrl, pickTemplateLimits } from './pick-template-limits';

type PickType = 'MOVIE' | 'SERIES' | 'EPISODE' | 'PERSON';
type CategoryGroup = 'PRIMARY' | 'SECONDARY';
type OptionMode = 'OPEN' | 'FIXED';
type DraftOption = { key: string; target: PickCreationSelection['target']; label: string; image: string | null; subtitle: string | null };
type DraftCategory = { key: string; name: string; description: string; group: CategoryGroup; allowedType: PickType; optionMode: OptionMode; options: DraftOption[]; pendingNames: string[] };
type ImportedData = { title: string; description: string; coverImage: string; eligibilityStartDate: string; eligibilityEndDate: string; categories: Array<{ name: string; description: string; group: CategoryGroup; allowedType: PickType; optionMode: OptionMode; nominees: string[] }> };

@Component({
  selector: 'app-pick-create',
  standalone: true,
  imports: [DialogBackdropComponent, ModalFocusDirective, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pick-create.component.html',
  styleUrl: './pick-create.component.css',
})
export class PickCreateComponent implements OnDestroy {
  protected readonly copy = pickCreatePageMessages;
  protected readonly picksCopy = picksMessages;
  protected readonly importCopy = pickImportPageMessages;
  protected readonly step = signal(1);
  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly coverImage = signal('');
  protected readonly limitByDate = signal(false);
  protected readonly eligibilityStartDate = signal('');
  protected readonly eligibilityEndDate = signal('');
  protected readonly categories = signal<DraftCategory[]>([]);
  protected readonly formError = signal('');
  protected readonly activeCategoryKey = signal<string | null>(null);
  protected readonly optionQuery = signal('');
  protected readonly optionSearchBusy = signal(false);
  protected readonly optionSearchError = signal('');
  protected readonly optionResults = signal<{ contents: SearchContentView[]; people: SearchPersonView[] }>({ contents: [], people: [] });
  protected readonly pendingNominee = signal<string | null>(null);
  protected readonly selectedSeries = signal<SearchContentView | null>(null);
  protected readonly seriesSeasons = signal<ContentSeasonSelection[]>([]);
  protected readonly seriesSeason = signal<number | null>(null);
  protected readonly categoryCount = computed(() => this.categories().length);
  protected readonly activeCategory = computed(() => this.categories().find((item) => item.key === this.activeCategoryKey()) ?? null);
  protected readonly activeCategoryOptions = computed(() => this.activeCategory()?.options ?? []);
  protected readonly seasonEpisodes = signal<ContentEpisodeSelection[]>([]);
  protected readonly nomineeCount = computed(() => this.categories().reduce((sum, item) => sum + item.options.length + item.pendingNames.length, 0));
  protected readonly errorText = computed(() => this.formError());

  private readonly router = inject(Router);
  private readonly api = inject(PicksApiService);
  private readonly searchApi = inject(SearchApiService);
  private readonly contentApi = inject(ContentApiService);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly session = inject(AuthSessionService);
  protected readonly publication = new PublicationAttempt<PicksTemplateCreation>('picks-template', () => this.session.user()?.id);
  protected readonly creating = this.publication.busy;
  protected readonly publicationCopy = publicationMessages;
  protected readonly limits = pickTemplateLimits;
  private nextCategoryId = 0;
  private nextOptionId = 0;

  constructor() {
    const imported = history.state?.['importedTemplate'] as ImportedData | undefined;
    if (imported) this.loadImportedData(imported);
  }

  protected goToStep(step: number): void {
    if (step < this.step()) { this.step.set(step); this.formError.set(''); return; }
    this.nextStep();
  }
  protected nextStep(): void {
    this.formError.set('');
    if (this.step() === 1 && !this.validateGeneralFields()) return;
    if (this.step() === 2) {
      if (!this.categories().length || this.categories().some((item) => !item.name.trim())) { this.formError.set(this.copy.categoryNameRequired); return; }
    }
    if (this.step() === 3) {
      const invalid = this.categories().some((item) => item.optionMode === 'FIXED' && (item.options.length === 0 || item.pendingNames.length > 0));
      if (invalid) { this.formError.set(this.copy.optionsRequired); return; }
    }
    this.step.update((current) => Math.min(4, current + 1));
  }
  protected previousStep(): void { this.formError.set(''); this.step.update((current) => Math.max(1, current - 1)); }
  protected cancel(): void { void this.router.navigateByUrl('/picks'); }
  protected updateName(event: Event): void { this.name.set((event.target as HTMLInputElement).value); }
  protected updateDescription(event: Event): void { this.description.set((event.target as HTMLTextAreaElement).value); }
  protected updateCover(event: Event): void { this.coverImage.set((event.target as HTMLInputElement).value); }
  protected setDateLimit(event: Event): void { this.limitByDate.set((event.target as HTMLInputElement).checked); }
  protected setEligibilityStart(event: Event): void { this.eligibilityStartDate.set((event.target as HTMLInputElement).value); }
  protected setEligibilityEnd(event: Event): void { this.eligibilityEndDate.set((event.target as HTMLInputElement).value); }
  protected addCategory(): void {
    const items = this.categories();
    if (items.length >= this.limits.categories) return;
    this.categories.set([...items, { key: `draft-${++this.nextCategoryId}`, name: '', description: '', group: items.length < 3 ? 'PRIMARY' : 'SECONDARY', allowedType: 'MOVIE', optionMode: 'OPEN', options: [], pendingNames: [] }]);
  }
  protected removeCategory(key: string): void { this.categories.update((items) => items.filter((item) => item.key !== key)); }
  protected setCategoryName(key: string, event: Event): void { this.patchCategory(key, { name: (event.target as HTMLInputElement).value }); }
  protected setCategoryDescription(key: string, event: Event): void { this.patchCategory(key, { description: (event.target as HTMLInputElement).value }); }
  protected setCategoryGroup(key: string, event: Event): void { this.patchCategory(key, { group: (event.target as HTMLSelectElement).value as CategoryGroup }); }
  protected setCategoryType(key: string, event: Event): void {
    const allowedType = (event.target as HTMLSelectElement).value as PickType;
    this.patchCategory(key, { allowedType, options: [], pendingNames: [] });
  }
  protected setOptionMode(key: string, event: Event): void {
    const optionMode = (event.target as HTMLSelectElement).value as OptionMode;
    this.patchCategory(key, { optionMode, options: [], pendingNames: [] });
  }
  protected openOptions(category: DraftCategory): void {
    this.activeCategoryKey.set(category.key); this.optionQuery.set(''); this.optionResults.set({ contents: [], people: [] }); this.optionSearchError.set(''); this.pendingNominee.set(null); this.selectedSeries.set(null); this.seriesSeasons.set([]); this.clearEpisodeRequests(); this.seriesSeason.set(null);
  }
  protected closeOptions(): void { this.activeCategoryKey.set(null); this.pendingNominee.set(null); this.optionQuery.set(''); this.selectedSeries.set(null); this.seriesSeasons.set([]); this.clearEpisodeRequests(); }
  protected setOptionQuery(event: Event): void { this.optionQuery.set((event.target as HTMLInputElement).value); }
  protected searchOptions(event: Event): void { event.preventDefault(); this.searchCurrentOption(); }
  protected searchPendingNominee(category: DraftCategory, nominee: string): void {
    this.openOptions(category);
    this.pendingNominee.set(nominee);
    this.optionQuery.set(nominee);
    this.searchCurrentOption();
  }

  protected dismissPendingNominee(categoryKey: string, nominee: string): void {
    const category = this.categories().find(item => item.key === categoryKey);
    const index = category?.pendingNames.indexOf(nominee) ?? -1;
    if (!category || index < 0) return;
    this.patchCategory(categoryKey, { pendingNames: category.pendingNames.filter((_, i) => i !== index) });
    if (this.activeCategoryKey() === categoryKey && this.pendingNominee() === nominee) this.closeOptions();
  }
  protected chooseSearchContent(content: SearchContentView): void {
    const category = this.activeCategory(); if (!category) return;
    if (category.allowedType === 'EPISODE') { this.loadSeries(content); return; }
    const target = { content: { type: content.type, tmdbId: content.tmdbId, seriesTmdbId: null, seasonNumber: null, episodeNumber: null } };
    this.addOption(category, { target, label: content.title || this.copy.movie, image: this.imageUrl(content.posterUrl, 'w342'), subtitle: [content.releaseYear, content.genres?.slice(0, 2).join(', ')].filter(Boolean).join(' · ') });
  }
  protected choosePerson(person: SearchPersonView): void {
    const category = this.activeCategory(); if (!category) return;
    this.addOption(category, { target: { personTmdbId: person.tmdbId }, label: person.name || this.copy.person, image: this.imageUrl(person.photoUrl, 'w185'), subtitle: person.knownForDepartment ?? null });
  }
  protected setSeriesSeason(event: Event): void { const raw = (event.target as HTMLSelectElement).value; this.seriesSeason.set(raw !== '' && Number.isInteger(Number(raw)) ? Number(raw) : null); this.loadSeasonEpisodes(); }
  protected seasonChoices(): Array<{ number: number; name: string }> { return this.seriesSeasons().filter((season) => season.seasonNumber !== null && season.seasonNumber >= 0).map((season) => ({ number: season.seasonNumber as number, name: season.name || `${this.copy.season} ${season.seasonNumber}` })); }
  protected addEpisodeOption(episode: ContentEpisodeSelection): void {
    const category = this.activeCategory(); const series = this.selectedSeries();
    if (!category || !series || episode.seasonNumber === null || episode.episodeNumber === null) return;
    const target = { content: { type: 'EPISODE' as const, tmdbId: null, seriesTmdbId: series.tmdbId, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber } };
    this.addOption(category, { target, label: `${series.title || this.copy.series} · T${episode.seasonNumber} E${episode.episodeNumber}${episode.name ? ` · ${episode.name}` : ''}`, image: this.imageUrl(episode.stillUrl || series.posterUrl, 'w500'), subtitle: episode.airDate ?? null });
  }
  protected imageUrl(path: string | null | undefined, size: TmdbImageSize = 'w342'): string | null { return tmdbImageUrl(path, size); }
  protected removeOption(categoryKey: string, optionKey: string): void { this.categories.update((items) => items.map((item) => item.key === categoryKey ? { ...item, options: item.options.filter((option) => option.key !== optionKey) } : item)); }
  protected typeLabel(value: PickType): string { return value === 'MOVIE' ? this.copy.movie : value === 'SERIES' ? this.copy.series : value === 'EPISODE' ? this.copy.episode : this.copy.person; }
  protected optionCountLabel(count: number): string { return this.copy.previewOptions.replace('{count}', String(count)); }
  protected optionNames(category: DraftCategory): string { return category.options.map((option) => option.label).join(' · '); }
  protected hasFixedCategories(): boolean { return this.categories().some((category) => category.optionMode === 'FIXED'); }
  protected submit(): void {
    if (this.creating() || this.publication.pending()) return;
    const name = this.name().trim(); const categories = this.categories();
    if (!this.validateGeneralFields()) { this.step.set(1); return; }
    if (!categories.length || categories.length > this.limits.categories || categories.some((item) =>
      !item.name.trim() || item.name.trim().length > this.limits.name || item.description.trim().length > this.limits.description)) {
      this.step.set(2); this.formError.set(this.copy.categoryNameRequired); return;
    }
    if (categories.some((item) => item.optionMode === 'FIXED' && (!item.options.length || item.pendingNames.length))) { this.step.set(3); this.formError.set(this.copy.optionsRequired); return; }
    const requestCategories: PicksTemplateCategoryInput[] = categories.map((item, index) => ({
      name: item.name.trim(), description: item.description.trim() || null, group: item.group, displayOrder: index + 1, allowedType: item.allowedType, optionMode: item.optionMode,
      ...(item.optionMode === 'FIXED' ? { options: item.options.map((option) => ({ target: option.target })) } : {}),
    }));
    const fixedOptions = requestCategories.flatMap(category => (category.options ?? [])
      .map(option => JSON.stringify([category.allowedType, option.target])));
    if (fixedOptions.length > this.limits.totalOptions || new Set(fixedOptions).size > this.limits.distinctTargets
      || requestCategories.some(category => (category.options?.length ?? 0) > this.limits.optionsPerCategory)) {
      this.step.set(3);
      this.formError.set(this.publicationCopy.tooManyOptions);
      return;
    }
    this.formError.set('');
    this.publish({ name, description: this.description().trim() || null, coverImage: this.coverImage().trim() || null,
      eligibilityStartDate: this.limitByDate() ? this.eligibilityStartDate() || null : null,
      eligibilityEndDate: this.limitByDate() ? this.eligibilityEndDate() || null : null, categories: requestCategories });
  }

  protected publish(body?: PicksTemplateCreation): void {
    this.publication.publish(body, (request, key) => this.api.createTemplate(request, key),
      id => { void this.router.navigate(['/picks/templates', id]); },
      error => this.toasts.error(error instanceof HttpErrorResponse && error.status === 0 ? this.picksCopy.connectionError : this.copy.createError));
  }

  private validateGeneralFields(): boolean {
    const name = this.name().trim();
    const cover = this.coverImage().trim();
    if (!name || name.length > this.limits.name) {
      this.formError.set(this.importCopy.invalidTitle);
    } else if (this.description().trim().length > this.limits.description) {
      this.formError.set(this.importCopy.invalidField.replace('{path}', 'description'));
    } else if (cover && !isPickCoverUrl(cover)) {
      this.formError.set(this.importCopy.invalidCover);
    } else if (this.limitByDate() && !hasValidPickDateRange(this.eligibilityStartDate(), this.eligibilityEndDate())) {
      this.formError.set(this.importCopy.invalidEligibility);
    } else {
      return true;
    }
    return false;
  }

  private patchCategory(key: string, patch: Partial<DraftCategory>): void { this.categories.update((items) => items.map((item) => item.key === key ? { ...item, ...patch } : item)); }
  private addOption(category: DraftCategory, option: Omit<DraftOption, 'key'>): void {
    const current = this.categories().find((item) => item.key === category.key); if (!current) return;
    const duplicate = current.options.some((item) => JSON.stringify(item.target) === JSON.stringify(option.target));
    const nominee = this.pendingNominee();
    const pendingIndex = nominee === null ? -1 : current.pendingNames.indexOf(nominee);
    this.patchCategory(category.key, {
      options: duplicate ? current.options : [...current.options, { ...option, key: `option-${++this.nextOptionId}` }],
      pendingNames: current.pendingNames.filter((_, index) => index !== pendingIndex),
    });
    if (duplicate) this.toasts.info(this.copy.duplicateOption);
    this.optionResults.set({ contents: [], people: [] }); this.pendingNominee.set(null); this.optionQuery.set('');
  }
  private searchCurrentOption(): void {
    const category = this.activeCategory(); const query = this.optionQuery().trim(); if (!category || !query || this.optionSearchBusy()) return;
    const scope = category.allowedType === 'PERSON' ? 'PERSON' : category.allowedType === 'MOVIE' ? 'MOVIE' : 'SERIES';
    this.optionSearchBusy.set(true); this.optionSearchError.set('');
    this.optionRequest = this.searchApi.search(query, scope).subscribe({
      next: result => { this.optionSearchBusy.set(false); this.setResults(result); },
      error: () => { this.optionSearchBusy.set(false); this.optionSearchError.set(this.copy.optionSearchError); },
    });
  }
  private setResults(result: SearchView): void { this.optionResults.set({ contents: result.contents ?? [], people: result.people ?? [] }); }
  private seriesRequest?: Subscription;
  private episodeRequest?: Subscription;
  private optionRequest?: Subscription;

  ngOnDestroy(): void {
    this.publication.destroy();
    this.clearEpisodeRequests();
  }

  private clearEpisodeRequests(): void {
    this.optionRequest?.unsubscribe();
    this.optionSearchBusy.set(false);
    this.seriesRequest?.unsubscribe(); this.episodeRequest?.unsubscribe();
    this.seasonEpisodes.set([]); this.optionSearchBusy.set(false);
  }


  private loadSeries(series: SearchContentView): void {
    this.clearEpisodeRequests(); this.seriesSeasons.set([]); this.selectedSeries.set(series);
    this.optionSearchBusy.set(true); this.optionSearchError.set('');
    this.seriesRequest = this.contentApi.getSeriesSeasons(series.tmdbId).subscribe({
      next: seasons => {
        this.seriesSeasons.set(seasons); this.optionSearchBusy.set(false);
        this.seriesSeason.set(seasons.find(season => season.seasonNumber !== null)?.seasonNumber ?? null);
        this.loadSeasonEpisodes();
      },
      error: () => { this.optionSearchBusy.set(false); this.optionSearchError.set(this.copy.seriesError); },
    });
  }

  private loadSeasonEpisodes(): void {
    this.episodeRequest?.unsubscribe(); this.seasonEpisodes.set([]);
    const series = this.selectedSeries(); const season = this.seriesSeason();
    if (!series || season === null) { this.optionSearchBusy.set(false); return; }
    this.optionSearchBusy.set(true); this.optionSearchError.set('');
    this.episodeRequest = this.contentApi.getSeasonEpisodes(series.tmdbId, season).subscribe({
      next: episodes => { this.seasonEpisodes.set(episodes); this.optionSearchBusy.set(false); },
      error: () => { this.optionSearchBusy.set(false); this.optionSearchError.set(this.copy.seriesError); },
    });
  }
  private loadImportedData(imported: ImportedData): void {
    this.name.set(imported.title); this.description.set(imported.description); this.coverImage.set(imported.coverImage); this.eligibilityStartDate.set(imported.eligibilityStartDate); this.eligibilityEndDate.set(imported.eligibilityEndDate); this.limitByDate.set(Boolean(imported.eligibilityStartDate || imported.eligibilityEndDate));
    this.categories.set(imported.categories.map((category, index) => ({ key: `import-${++this.nextCategoryId}`, name: category.name, description: category.description, group: category.group, allowedType: category.allowedType, optionMode: category.optionMode, options: [], pendingNames: [...category.nominees] })));
  }
}
