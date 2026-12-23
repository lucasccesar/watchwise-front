import '@angular/compiler';
import { ContentApiService as PickerContentApi, type UserListPickerOption } from '../../../features/content/data-access/content-api.service';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ElementRef } from '@angular/core';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ContentImageActionsComponent } from './content-image-actions.component';
import { contentPickerRightOffset } from './content-picker-position';

function setup(api: object = {}) {
  const router = { navigateByUrl: vi.fn() };
  const lifecycle = { clearAll: vi.fn() };
  const element = { contains: () => false };
  const component = new ContentImageActionsComponent(
    new ElementRef(element as unknown as HTMLElement), api as never,
    { user: () => ({ id: 'viewer' }) } as never, router as never, { success: vi.fn(), error: vi.fn() } as never, lifecycle as never,
    { defaultView: { innerWidth: 400, innerHeight: 800 } } as Document,
  );
  return { component, lifecycle };
}

describe('content image action overlays', () => {
  it('closes an uncontrolled menu on an outside click', () => {
    const { component } = setup();
    const event = new Event('click') as MouseEvent;
    component['toggleMenu'](event);
    expect(component['menuExpanded']()).toBe(true);
    component['dismissMenuOutsideClick'](event);
    expect(component['menuExpanded']()).toBe(false);
  });

  it('emits a dismissal for a controlled menu without toggling its trigger', () => {
    const { component } = setup();
    component.expanded = true;
    const dismiss = vi.fn();
    const toggle = vi.fn();
    component.menuDismissed.subscribe(dismiss);
    component.toggle.subscribe(toggle);
    component['dismissMenuOutsideClick'](new Event('click') as MouseEvent);
    expect(dismiss).toHaveBeenCalledOnce();
    expect(toggle).not.toHaveBeenCalled();
  });

  it('closes the list picker and clears the session on unauthorized reads', () => {
    const { component, lifecycle } = setup({
      getListPickerOptions: () => throwError(() => new HttpErrorResponse({ status: 401 })),
    });
    component.listTarget = { type: 'MOVIE', tmdbId: '123', contentId: 'content-id' };
    component['trigger'] = new ElementRef({
      getBoundingClientRect: () => ({ top: 50, bottom: 90, right: 280 }),
      focus: vi.fn(),
    } as unknown as HTMLButtonElement);
    component['openListPicker'](new Event('click') as MouseEvent);
    expect(component['listPickerOpen']()).toBe(false);
    expect(lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
  });
});

describe('content list picker', () => {
  it('retries resolving the content reference if opening the picker failed', () => {
    const api = {
      createMovieReference: vi.fn()
        .mockReturnValueOnce(throwError(() => new Error('Unavailable')))
        .mockReturnValueOnce(of({ id: 'content-id' })),
      getListPickerOptions: vi.fn().mockReturnValue(of({ page: 1, content: [] })),
    };
    const { component } = setup(api);
    component.listTarget = { type: 'MOVIE', tmdbId: '123' };
    const picker = component as unknown as {
      loadReference: (target: NonNullable<typeof component.listTarget>, userId: string) => void;
      retryLists: () => void;
    };

    picker.loadReference(component.listTarget, 'viewer');
    picker.retryLists();

    expect(api.createMovieReference.mock.calls).toEqual([['123'], ['123']]);
    expect(api.getListPickerOptions).toHaveBeenCalledWith('content-id', 1);
  });

  it.each([
    { viewport: 390, posterRight: 181, triggerRight: 170, offset: -95 },
    { viewport: 390, posterRight: 390, triggerRight: 384, offset: 12 },
    { viewport: 1440, posterRight: 625, triggerRight: 612, offset: 13 },
  ])('aligns the picker within a $viewport px viewport', ({ viewport, posterRight, triggerRight, offset }) => {
    const poster = { getBoundingClientRect: () => ({ right: posterRight }) } as HTMLElement;
    const trigger = {
      ownerDocument: { documentElement: { clientWidth: viewport } },
      getBoundingClientRect: () => ({ right: triggerRight }),
    } as HTMLElement;

    expect(contentPickerRightOffset(poster, trigger)).toBe(offset);
  });
});

const listOption = {
  id: 'list-1', name: 'Fila', visibility: 'PRIVATE', itemScope: 'MOVIE_OR_SERIES',
  containsContent: false, itemsCount: 2,
} satisfies UserListPickerOption;

it.each([false, true])('removes a poster target with a known list-item id (just added: %s)', (justAdded) => {
  const get = vi.fn(() => of({ items: [], itemsHasNext: false }));
  const post = vi.fn(() => of({ id: 'item-100' }));
  const remove = vi.fn(() => of(undefined));
  const { component } = setup(new PickerContentApi({ get, post, delete: remove } as unknown as HttpClient));
  component.listTarget = { type: 'MOVIE', tmdbId: '123', contentId: 'content-id' };
  component['resolvedListContentId'].set('content-id');
  const option = justAdded ? listOption : { ...listOption, containsContent: true, contentItemId: 'item-99' };
  component['userLists'].set([option]);

  if (justAdded) component['toggleList'](option);
  component['toggleList'](component['userLists']()[0]);

  expect(get).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/lists/list-1/items/' + (justAdded ? 'item-100' : 'item-99'),
  );
  expect(component['userLists']()[0]).toMatchObject({ containsContent: false, contentItemId: null });
});
