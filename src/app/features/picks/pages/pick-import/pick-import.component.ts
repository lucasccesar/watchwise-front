import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { pickImportPageMessages, picksMessages } from '../../../../shared/i18n/catalogs/picks.messages';
import { hasValidPickDateRange, isPickCoverUrl, pickTemplateLimits } from '../pick-create/pick-template-limits';

type ImportedPickType = 'MOVIE' | 'SERIES' | 'EPISODE' | 'PERSON';
type ImportedGroup = 'PRIMARY' | 'SECONDARY';
type ImportedTemplate = { title: string; description: string; coverImage: string; eligibilityStartDate: string; eligibilityEndDate: string; categories: Array<{ name: string; description: string; group: ImportedGroup; allowedType: ImportedPickType; optionMode: 'OPEN' | 'FIXED'; nominees: string[] }> };
type ImportValidation = { valid: boolean; errors: string[]; data: ImportedTemplate | null; categoryCount: number; nomineeCount: number };

const EXAMPLE_JSON = `{
  "title": "Clube dos clássicos",
  "description": "Os melhores filmes, séries e interpretações de 1960 a 2009.",
  "coverImage": "https://images.example.com/classics-club.jpg",
  "eligibility": {
    "start": "1960-01-01",
    "end": "2009-12-31"
  },
  "categories": [
    { "name": "Melhor filme", "type": "movie" },
    { "name": "Melhor sequência", "type": "movie", "nominees": ["De Volta para o Futuro 2", "O Império Contra-Ataca", "A Vingança dos Sith"] },
    { "name": "Melhor série", "type": "series" },
    { "name": "Melhor episódio", "type": "episode" },
    { "name": "Melhor atuação principal", "type": "person", "nominees": ["Michael J. Fox", "Christopher Lloyd", "Lea Thompson", "Crispin Glover"] }
  ]
}`;

@Component({
  selector: 'app-pick-import',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pick-import.component.html',
  styleUrl: './pick-import.component.css',
})
export class PickImportComponent implements OnDestroy {
  protected readonly copy = pickImportPageMessages;
  protected readonly picksCopy = picksMessages;
  protected readonly jsonText = signal(EXAMPLE_JSON);
  protected readonly dragging = signal(false);
  protected readonly fileError = signal('');
  protected readonly reading = signal(false);
  protected readonly validation = computed(() => {
    if (this.reading() || this.fileError()) return this.unavailable([]);
    return this.parse(this.jsonText());
  });
  protected readonly lineCount = computed(() => this.jsonText().split(/\r?\n/).length);
  protected readonly categories = computed(() => this.validation().data?.categories ?? []);
  protected readonly previewTitle = computed(() => this.validation().data?.title ?? '');

  private readonly router = inject(Router);
  private reader?: FileReader;

  protected updateJson(event: Event): void {
    this.replaceInput((event.target as HTMLTextAreaElement).value);
  }
  protected resetExample(): void { this.replaceInput(EXAMPLE_JSON); }
  protected clearFile(): void { this.replaceInput(''); }
  ngOnDestroy(): void { this.cancelRead(); }
  protected handleFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; if (file) this.readFile(file);
    input.value = '';
  }
  protected dragOver(event: DragEvent): void { event.preventDefault(); this.dragging.set(true); }
  protected dragLeave(event: DragEvent): void { event.preventDefault(); this.dragging.set(false); }
  protected dropFile(event: DragEvent): void {
    event.preventDefault(); this.dragging.set(false);
    const file = event.dataTransfer?.files?.[0]; if (file) this.readFile(file);
  }
  protected importTemplate(): void {
    const result = this.validation(); if (!result.valid || !result.data) return;
    void this.router.navigateByUrl('/picks/create', { state: { importedTemplate: result.data } });
  }
  protected downloadExample(): void {
    const blob = new Blob([EXAMPLE_JSON], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'exemplo-modelo-watchwise.json'; anchor.click(); URL.revokeObjectURL(url);
  }
  protected typeLabel(value: ImportedPickType): string { return value === 'MOVIE' ? this.copy.movie : value === 'SERIES' ? this.copy.series : value === 'EPISODE' ? this.copy.episode : this.copy.person; }
  protected nomineeLabel(count: number): string { return this.copy.nomineesCount.replace('{count}', String(count)); }
  protected dateRange(): string { const data = this.validation().data; return [data?.eligibilityStartDate, data?.eligibilityEndDate].filter(Boolean).join(' – '); }

  private readFile(file: File): void {
    this.replaceInput('');
    if (!file.name.toLocaleLowerCase('pt-BR').endsWith('.json')) { this.fileError.set(this.copy.onlyJson); return; }
    const reader = new FileReader();
    this.reader = reader;
    this.reading.set(true);
    reader.onload = () => {
      if (this.reader !== reader) return;
      this.reader = undefined;
      this.jsonText.set(typeof reader.result === 'string' ? reader.result : '');
      this.reading.set(false);
    };
    reader.onerror = () => {
      if (this.reader !== reader) return;
      this.reader = undefined;
      this.fileError.set(this.copy.fileError);
      this.reading.set(false);
    };
    reader.readAsText(file);
  }

  private replaceInput(text: string): void {
    this.cancelRead();
    this.fileError.set('');
    this.jsonText.set(text);
  }

  private cancelRead(): void {
    const previous = this.reader;
    this.reader = undefined;
    if (previous && previous.readyState === FileReader.LOADING) previous.abort();
    this.reading.set(false);
  }

  private unavailable(errors: string[]): ImportValidation {
    return { valid: false, errors, data: null, categoryCount: 0, nomineeCount: 0 };
  }

  private parse(raw: string): ImportValidation {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return this.unavailable([this.copy.invalidJson]); }
    const record = this.asRecord(parsed);
    if (!record) return this.unavailable([this.copy.invalidJson]);
    const errors: string[] = [];
    const title = this.stringValue(record['title']) ?? '';
    const description = this.stringValue(record['description']);
    const coverImage = this.stringValue(record['coverImage']);
    if (!title || title.length > pickTemplateLimits.name) errors.push(this.copy.invalidTitle);
    if (description === null || description.length > pickTemplateLimits.description) errors.push(this.fieldError('description'));
    if (coverImage === null || (coverImage && !isPickCoverUrl(coverImage))) errors.push(this.copy.invalidCover);
    const eligibility = record['eligibility'] == null ? {} : this.asRecord(record['eligibility']);
    const start = this.dateValue(eligibility?.['start']);
    const end = this.dateValue(eligibility?.['end']);
    if (!eligibility || start === null || end === null || !hasValidPickDateRange(start, end)) errors.push(this.copy.invalidEligibility);
    const inputCategories = record['categories'];
    if (!Array.isArray(inputCategories) || !inputCategories.length || inputCategories.length > pickTemplateLimits.categories) {
      return this.unavailable([...errors, this.copy.categoryLimit]);
    }
    const categories: ImportedTemplate['categories'] = [];
    for (const [index, rawCategory] of inputCategories.entries()) {
      const category = this.asRecord(rawCategory);
      const path = `categories[${index}]`;
      if (!category) { errors.push(this.fieldError(path)); continue; }
      const name = this.stringValue(category['name']);
      const description = this.stringValue(category['description']);
      const type = this.importedType(category['type']);
      const groupValue = category['group'];
      const group = groupValue == null ? (index < 3 ? 'PRIMARY' : 'SECONDARY')
        : typeof groupValue === 'string' ? groupValue.toUpperCase() : null;
      if (!name || name.length > pickTemplateLimits.name) errors.push(this.fieldError(path + '.name'));
      if (description === null || description.length > pickTemplateLimits.description) errors.push(this.fieldError(path + '.description'));
      if (!type) errors.push(this.fieldError(path + '.type'));
      if (group !== 'PRIMARY' && group !== 'SECONDARY') errors.push(this.fieldError(path + '.group'));
      const nominees = this.parseNominees(category['nominees'], path, errors);
      if (name && description !== null && type && (group === 'PRIMARY' || group === 'SECONDARY')) {
        categories.push({ name, description, group, allowedType: type, optionMode: nominees.length ? 'FIXED' : 'OPEN', nominees });
      }
    }
    const nomineeCount = categories.reduce((sum, category) => sum + category.nominees.length, 0);
    if (nomineeCount > pickTemplateLimits.totalOptions) errors.push(this.copy.totalNomineeLimit);
    if (errors.length) return this.unavailable(errors);
    const data: ImportedTemplate = { title, description: description!, coverImage: coverImage!,
      eligibilityStartDate: start!, eligibilityEndDate: end!, categories };
    return { valid: true, errors: [], data, categoryCount: categories.length, nomineeCount };
  }

  private parseNominees(value: unknown, path: string, errors: string[]): string[] {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > pickTemplateLimits.optionsPerCategory) {
      errors.push(this.fieldError(path + '.nominees'));
      return [];
    }
    const nominees: string[] = [];
    value.forEach((item, i) => {
      const name = this.stringValue(item);
      if (!name) errors.push(this.fieldError(`${path}.nominees[${i}]`));
      else nominees.push(name);
    });
    return nominees;
  }

  private importedType(value: unknown): ImportedPickType | null {
    const type = typeof value === 'string' ? value.toUpperCase() : '';
    return type === 'MOVIE' || type === 'SERIES' || type === 'EPISODE' || type === 'PERSON' ? type : null;
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  }

  private stringValue(value: unknown): string | null {
    return value == null ? '' : typeof value === 'string' ? value.trim() : null;
  }

  private dateValue(value: unknown): string | null {
    return value == null ? '' : typeof value === 'string' ? value : null;
  }

  private fieldError(path: string): string { return this.copy.invalidField.replace('{path}', path); }
}
