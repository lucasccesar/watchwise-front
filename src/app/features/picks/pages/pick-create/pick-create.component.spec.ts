import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { PicksApiService } from '../../data-access/picks-api.service';
import { PickCreateComponent } from './pick-create.component';

class DraftEditor extends PickCreateComponent {
  setTitle(title: string): void {
    this.name.set(title);
  }

  append(name: string): string {
    this.addCategory();
    const key = this.categories().at(-1)!.key;
    this.categories.update(items => items.map(item => item.key === key ? { ...item, name } : item));
    return key;
  }

  remove(key: string): void {
    this.removeCategory(key);
  }

  submitDraft(): void {
    this.submit();
  }

  recover(): void { this.publish(); }
  hasPending(): boolean { return this.publication.pending(); }
}

function setup(response = of({ id: 'template-id' })) {
  const createTemplate = vi.fn().mockReturnValue(response);
  const navigate = vi.fn();
  const search = vi.fn().mockReturnValue(of({ contents: [], people: [] }));
  const info = vi.fn();
  const injector = Injector.create({ providers: [
    { provide: Router, useValue: { navigate } },
    { provide: PicksApiService, useValue: { createTemplate } },
    { provide: SearchApiService, useValue: { search } },
    { provide: ContentApiService, useValue: {} },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'actor-fixture' }) } },
    { provide: ToastNotificationsService, useValue: { info } },
  ] });
  const editor = runInInjectionContext(injector, () => new DraftEditor());
  return { editor, createTemplate, navigate, search, info };
}

describe('Pick template creation category order', () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('resolves a pending nominee even if its chosen title is already in the category', () => {
    vi.stubGlobal('history', { state: { importedTemplate: { categories: [
      { name: 'Melhor filme', group: 'PRIMARY', allowedType: 'MOVIE', optionMode: 'FIXED', nominees: ['Matrix'] },
    ] } } });
    const { editor, info } = setup();
    const [category] = editor['categories']();
    const movie = { tmdbId: '603', type: 'MOVIE', title: 'Matrix' } as const;
    editor['openOptions'](category);
    editor['chooseSearchContent'](movie as never);
    editor['searchPendingNominee'](editor['categories']()[0], 'Matrix');
    editor['chooseSearchContent'](movie as never);

    expect(editor['categories']()[0].options.map((option) => option.label)).toEqual(['Matrix']);
    expect(editor['categories']()[0].pendingNames).toEqual([]);
    expect(info).toHaveBeenCalledOnce();
  });

  it('cancels the previous search when moving to another pending nominee', () => {
    vi.stubGlobal('history', { state: {} });
    const { editor, search } = setup();
    editor.append('Filmes');
    const [category] = editor['categories']();
    const stale = new Subject<unknown>();
    search.mockReturnValueOnce(stale);
    editor['searchPendingNominee'](category, 'Primeiro');
    editor['searchPendingNominee'](category, 'Segundo');
    expect(stale.observed).toBe(false);
    expect(search).toHaveBeenNthCalledWith(2, 'Segundo', 'MOVIE');
  });

  it('sends the first order as one and keeps the template creation payload', () => {
    vi.stubGlobal('history', { state: {} });
    const { editor, createTemplate, navigate } = setup();
    editor.setTitle('  Modelo  ');
    editor.append('  Melhor filme  ');

    editor.submitDraft();

    expect(createTemplate).toHaveBeenCalledExactlyOnceWith({
      name: 'Modelo', description: null, coverImage: null, eligibilityStartDate: null, eligibilityEndDate: null,
      categories: [{
        name: 'Melhor filme', description: null, group: 'PRIMARY', displayOrder: 1,
        allowedType: 'MOVIE', optionMode: 'OPEN',
      }],
    }, expect.any(String));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/picks/templates', 'template-id']);
  });

  it('keeps the original body and key after exit and ignores the old response', () => {
    vi.stubGlobal('history', { state: {} });
    const response = new Subject<{ id: string }>();
    const original = setup(response);
    original.editor.setTitle('Original');
    original.editor.append('Categoria');
    original.editor.submitDraft();
    const originalCall = original.createTemplate.mock.calls[0];
    original.editor.ngOnDestroy();
    response.next({ id: 'old-response' });
    expect(original.navigate).not.toHaveBeenCalled();

    const revisited = setup();
    expect(revisited.editor.hasPending()).toBe(true);
    expect(revisited.createTemplate).not.toHaveBeenCalled();
    revisited.editor.recover();
    expect(revisited.createTemplate).toHaveBeenCalledExactlyOnceWith(...originalCall);
    expect(revisited.editor.hasPending()).toBe(false);
    expect(revisited.navigate).toHaveBeenCalledWith(['/picks/templates', 'template-id']);
  });

  it('uses the final draft order after removing and appending a category again', () => {
    vi.stubGlobal('history', { state: {} });
    const { editor, createTemplate } = setup();
    editor.setTitle('Modelo');
    const a = editor.append('A');
    editor.append('B');
    editor.append('C');
    editor.remove(a);
    editor.append('A');

    editor.submitDraft();

    expect(createTemplate.mock.calls[0][0].categories.map(({ name, displayOrder }: { name: string; displayOrder: number }) =>
      [name, displayOrder])).toEqual([['B', 1], ['C', 2], ['A', 3]]);
  });

  it('assigns positive orders in the imported draft order and preserves the category groups', () => {
    vi.stubGlobal('history', { state: { importedTemplate: {
      title: 'Modelo importado', description: 'Descrição', coverImage: '',
      eligibilityStartDate: '', eligibilityEndDate: '',
      categories: [
        { name: 'Secundária', description: '', group: 'SECONDARY', allowedType: 'SERIES', optionMode: 'OPEN', nominees: [] },
        { name: 'Primária', description: '', group: 'PRIMARY', allowedType: 'MOVIE', optionMode: 'OPEN', nominees: [] },
      ],
    } } });
    const { editor, createTemplate } = setup();

    editor.submitDraft();

    expect(createTemplate.mock.calls[0][0].categories).toEqual([
      { name: 'Secundária', description: null, group: 'SECONDARY', displayOrder: 1, allowedType: 'SERIES', optionMode: 'OPEN' },
      { name: 'Primária', description: null, group: 'PRIMARY', displayOrder: 2, allowedType: 'MOVIE', optionMode: 'OPEN' },
    ]);
  });
});
