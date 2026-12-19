import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { PicksApiService, type PicksOptionView, type PicksTemplateCategory } from '../../data-access/picks-api.service';
import { PickFillComponent } from './pick-fill.component';

describe('PickFillComponent fixed option pagination', () => {
  const category = (id: string, displayOrder: number) => ({
    id, displayOrder, group: 'PRIMARY', optionMode: 'FIXED', options: [{ id: id + '-first' }],
  }) as PicksTemplateCategory;
  const first = category('first', 0);
  const second = category('second', 1);
  const optionPage = (page: number, ids: string[], hasNext: boolean) => ({
    content: ids.map((id) => ({ id } as PicksOptionView)), page, size: 20, totalElements: 21, totalPages: 2, hasNext,
  });

  function createComponent(firstPage = of(optionPage(1, ['first-a'], true)), categories = [first, second]) {
    const api = {
      getTemplate: vi.fn().mockReturnValue(of({ id: 'template', categories })),
      getTemplateOptionViews: vi.fn().mockReturnValue(firstPage),
    };
    const injector = Injector.create({ providers: [
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'template' } } } },
      { provide: Router, useValue: {} },
      { provide: SearchApiService, useValue: {} },
      { provide: ContentApiService, useValue: {} },
      { provide: ToastNotificationsService, useValue: {} },
      { provide: PicksApiService, useValue: api },
    ] });
    return { component: runInInjectionContext(injector, () => new PickFillComponent()), api };
  }

  it('prefetches only the first fixed category and appends further pages in order', () => {
    const { component, api } = createComponent();
    expect(api.getTemplateOptionViews).toHaveBeenCalledExactlyOnceWith('template', 'first', 1);
    component['openCategory'](first);
    expect(component['fixedOptions'](first.id).map((option) => option.id)).toEqual(['first-a']);
    api.getTemplateOptionViews.mockReturnValueOnce(of(optionPage(2, ['first-a', 'first-b'], false)));
    component['loadMoreFixedOptions']();
    expect(component['fixedOptions'](first.id).map((option) => option.id)).toEqual(['first-a', 'first-b']);
    component['closeCategory']();
    component['openCategory'](first);
    expect(api.getTemplateOptionViews).toHaveBeenCalledTimes(2);
  });

  it('shares an unfinished prefetch with the first opening of the category', () => {
    const pending = new Subject<ReturnType<typeof optionPage>>();
    const { component, api } = createComponent(pending);
    component['openCategory'](first);
    expect(api.getTemplateOptionViews).toHaveBeenCalledExactlyOnceWith('template', 'first', 1);
    pending.next(optionPage(1, ['first-a'], true));
    pending.complete();
    expect(component['fixedOptions'](first.id).map((option) => option.id)).toEqual(['first-a']);
    expect(component['fixedOptionsLoading']()).toBe(false);
  });

  it('prefetches the largest fixed category when available and keeps the lighter category lazy', () => {
    const dense = { ...second, options: [...second.options, ...first.options] };
    const { component, api } = createComponent(of(optionPage(1, ['second-a'], true)), [first, dense]);

    expect(api.getTemplateOptionViews).toHaveBeenCalledExactlyOnceWith('template', 'second', 1);
    component['openCategory'](dense);
    expect(component['fixedOptions'](dense.id).map((option) => option.id)).toEqual(['second-a']);
    expect(api.getTemplateOptionViews).toHaveBeenCalledTimes(1);
  });

  it('keeps a successful page after a failure, retries it and discards an abandoned request', () => {
    const { component, api } = createComponent();
    component['openCategory'](first);
    api.getTemplateOptionViews.mockReturnValueOnce(throwError(() => new Error('Read failed')));
    component['loadMoreFixedOptions']();
    expect(component['fixedOptions'](first.id).map((option) => option.id)).toEqual(['first-a']);
    const late = new Subject<ReturnType<typeof optionPage>>();
    api.getTemplateOptionViews.mockReturnValueOnce(late).mockReturnValueOnce(of(optionPage(1, ['second-a'], false)));
    component['loadMoreFixedOptions']();
    expect(api.getTemplateOptionViews).toHaveBeenLastCalledWith('template', 'first', 2);
    component['openCategory'](second);
    late.next(optionPage(2, ['stale'], false));
    expect(component['fixedOptions'](first.id).map((option) => option.id)).toEqual(['first-a']);
    expect(component['fixedOptions'](second.id).map((option) => option.id)).toEqual(['second-a']);
  });
});
