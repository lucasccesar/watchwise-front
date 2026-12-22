import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ListsComponent } from './lists.component';

function createDeletion() {
  const list = { id: 'own-list', ownedByMe: true };
  const deleteList = vi.fn();
  const reload = vi.fn();
  const navigate = vi.fn().mockResolvedValue(true);
  const toasts = { success: vi.fn(), info: vi.fn(), error: vi.fn() };
  const target = signal<typeof list | null>(list);
  const page = signal(2);
  const component = Object.assign(Object.create(ListsComponent.prototype), {
    deleteListTarget: target,
    deletingList: signal(false),
    pageData: signal({ content: [list] }),
    page,
    router: { navigate },
    route: {},
    api: { deleteList },
    toasts,
    copy: { deleteListSuccess: 'Lista excluída.', deleteListUnavailable: 'A lista não está mais disponível.' },
    detailCopy: { actionError: 'Falha na ação.' },
    load: reload,
  });
  return { component, deleteList, reload, navigate, page, target, toasts };
}

const failure = (status: number) => throwError(() => new HttpErrorResponse({ status, error: { status } }));

describe('list deletion recovery', () => {
  it('refreshes the previous page after a lost response followed by a confirmed 404', () => {
    const { component, deleteList, reload, navigate, page, target, toasts } = createDeletion();
    deleteList.mockReturnValueOnce(failure(503)).mockReturnValueOnce(failure(404));

    component.confirmDeleteList();

    expect(target()?.id).toBe('own-list');
    expect(reload).not.toHaveBeenCalled();
    component.confirmDeleteList();

    expect(deleteList.mock.calls).toEqual([['own-list'], ['own-list']]);
    expect(target()).toBeNull();
    expect(page()).toBe(1);
    expect(navigate).toHaveBeenCalledExactlyOnceWith([], {
      relativeTo: component.route,
      queryParams: { page: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    expect(reload).toHaveBeenCalledExactlyOnceWith(true);
    expect(toasts.info).toHaveBeenCalledOnce();
    expect(toasts.success).not.toHaveBeenCalled();
  });

  it('does not treat an initial 404 as recovery of an earlier request', () => {
    const { component, deleteList, reload, target } = createDeletion();
    deleteList.mockReturnValueOnce(failure(404));

    component.confirmDeleteList();

    expect(target()?.id).toBe('own-list');
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps a proxy 404 in the error flow after a lost response', () => {
    const { component, deleteList, reload, target, toasts } = createDeletion();
    deleteList.mockReturnValueOnce(failure(0)).mockReturnValueOnce(throwError(() =>
      new HttpErrorResponse({ status: 404, error: 'Not Found' }),
    ));

    component.confirmDeleteList();
    component.confirmDeleteList();

    expect(target()?.id).toBe('own-list');
    expect(reload).not.toHaveBeenCalled();
    expect(toasts.error).toHaveBeenCalledTimes(2);
  });

  it('does not use the uncertain outcome of a different list to recover a 404', () => {
    const { component, deleteList, reload, target } = createDeletion();
    deleteList.mockReturnValueOnce(failure(503)).mockReturnValueOnce(failure(404));

    component.confirmDeleteList();
    target.set({ id: 'another-list', ownedByMe: true });
    component.confirmDeleteList();

    expect(target()?.id).toBe('another-list');
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps the delete dialog usable after a failed request and handles the next successful delete', () => {
    const { component, deleteList, reload, target, toasts } = createDeletion();
    deleteList.mockReturnValueOnce(failure(503)).mockReturnValueOnce(of(undefined));

    component.confirmDeleteList();
    expect(target()?.id).toBe('own-list');
    component.confirmDeleteList();

    expect(target()).toBeNull();
    expect(reload).toHaveBeenCalledExactlyOnceWith(true);
    expect(toasts.success).toHaveBeenCalledOnce();
  });
});
