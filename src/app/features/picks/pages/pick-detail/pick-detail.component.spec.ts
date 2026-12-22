import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { PicksApiService, type PicksCommentPage, type PicksCommentPreview, type PicksPickView } from '../../data-access/picks-api.service';
import { PickDetailComponent } from './pick-detail.component';

const author = { id: 'viewer', username: 'testviewer', name: 'Test user', profilePicture: null, isProfilePublic: true };

function comment(id: string, parentCommentId: string | null = null): PicksCommentPreview {
  return { id, parentCommentId, user: author, text: id, containsSpoiler: false,
    createdAt: '2026-11-02T12:00:00', likesCount: 0, likedByMe: false };
}

function openPick(api: Record<string, unknown>) {
  const params = convertToParamMap({ pickId: 'initial' });
  const paramMap = new BehaviorSubject(params);
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { snapshot: { paramMap: params }, paramMap } },
    { provide: Router, useValue: {} },
    { provide: AuthSessionService, useValue: { user: () => author } },
    { provide: ToastNotificationsService, useValue: { error: vi.fn() } },
    { provide: PicksApiService, useValue: { getPick: (id: string) =>
      of({ id, visibility: 'PRIVATE', commentsCount: 32, user: author }), ...api } },
  ] });
  return { component: runInInjectionContext(injector, () => new PickDetailComponent()), paramMap };
}

const parent = comment('original');
const recent = { ...comment('publicação nova', parent.id), containsSpoiler: true };
const all = [parent, ...Array.from({ length: 30 }, (_, index) => comment('comentário ' + (index + 2))), recent];
const page = (number: number): PicksCommentPage => ({ page: number, size: 30, totalElements: 32,
  totalPages: 2, hasNext: number === 1, content: number === 1 ? all.slice(0, 30) : all.slice(30) });

describe('Comentários de Detalhe de Pick', () => {
  it('does not request comments after a synchronous pick error', () => {
    const getPickComments = vi.fn(() => new Subject<PicksCommentPage>());
    const { component } = openPick({
      getPick: () => throwError(() => new HttpErrorResponse({ status: 404 })),
      getPickComments,
    });

    expect(component['status']()).toBe('error');
    expect(getPickComments).not.toHaveBeenCalled();
    expect(component['commentsLoading']()).toBe(false);
  });

  it('cancels pending comments when the pick request fails', () => {
    const pendingPick = new Subject<PicksPickView>();
    const pendingComments = new Subject<PicksCommentPage>();
    const { component } = openPick({ getPick: () => pendingPick, getPickComments: () => pendingComments });
    expect(pendingComments.observed).toBe(true);

    pendingPick.error(new HttpErrorResponse({ status: 404 }));

    expect(pendingComments.observed).toBe(false);
    expect(component['commentsLoading']()).toBe(false);
  });

  it('labels the action that opens content', () => {
    const { component } = openPick({ getPickComments: () => of(page(1)) });
    expect(component['imageActions'][0].label).toBe('Abrir conteúdo');
  });
  it('renders the pick before the independent comments request finishes', () => {
    const commentsRequest = new Subject<PicksCommentPage>();
    const { component } = openPick({ getPickComments: () => commentsRequest });

    expect(component['status']()).toBe('ready');
    expect(component['commentsLoading']()).toBe(true);
    expect(component['comments']()).toEqual([]);

    commentsRequest.next(page(1));
    commentsRequest.complete();
    expect(component['commentsLoading']()).toBe(false);
    expect(component['comments']()).toEqual(all.slice(0, 30));
  });

  it('alcança comentários recentes após recarregar sem solicitar a segunda página antes da ação', () => {
    const getPickComments = vi.fn((_pickId: string, number: number) => of(page(number)));
    const { component } = openPick({ getPickComments });
    expect(component['comments']()).toEqual(all.slice(0, 30));
    expect(getPickComments).toHaveBeenCalledTimes(1);

    component['loadMoreComments']();
    component['loadMoreComments']();

    expect(getPickComments.mock.calls.map(([, number]) => number)).toEqual([1, 2]);
    expect(component['comments']()).toEqual(all);
    expect(component['commentThreads']()[0].replies[0].comment).toEqual(recent);
  });

  it('tenta de novo a mesma página e preserva os comentários já renderizados', () => {
    let attempts = 0;
    const { component } = openPick({ getPickComments: (_id: string, number: number) => {
      if (number === 1 || ++attempts === 2) return of(page(number));
      return throwError(() => new HttpErrorResponse({ status: 503 }));
    } });

    component['loadMoreComments']();
    expect(component['comments']()).toEqual(all.slice(0, 30));
    component['loadMoreComments']();
    expect(component['comments']()).toEqual(all);
  });

  it('descarta a resposta tardia de outra rota', () => {
    const delayed = new Subject<PicksCommentPage>();
    const entry = comment('outro pick');
    const { component, paramMap } = openPick({ getPickComments: (id: string, number: number) =>
      id === 'next' ? of({ ...page(1), content: [entry], hasNext: false })
        : number === 2 ? delayed : of(page(1)) });

    component['loadMoreComments']();
    paramMap.next(convertToParamMap({ pickId: 'next' }));
    delayed.next(page(2));
    expect(component['pick']()?.id).toBe('next');
    expect(component['comments']()).toEqual([entry]);
  });

  it('mantém o comentário recém-publicado uma única vez se estiver na próxima página', () => {
    const createPickComment = vi.fn(() => of(recent));
    const { component } = openPick({ getPickComments: (_id: string, number: number) => of(page(number)), createPickComment });
    component['updateComment']({ target: { value: recent.text } } as unknown as Event);
    component['updateSpoiler']({ target: { checked: true } } as unknown as Event);
    component['postComment']({ preventDefault: () => undefined } as Event);
    expect(component['comments']()[0]).toBe(recent);

    component['loadMoreComments']();
    expect(component['comments']().filter(item => item.id === recent.id)).toEqual([recent]);
  });

  it('não soma duas vezes a publicação quando a contagem da página chega antes do POST', () => {
    const delay = new Subject<PicksCommentPage>();
    const publication = new Subject<PicksCommentPreview>();
    const { component } = openPick({
      getPickComments: (_id: string, number: number) => number === 1
        ? of({ ...page(1), totalElements: 31 }) : delay,
      createPickComment: () => publication,
    });
    component['updateComment']({ target: { value: recent.text } } as unknown as Event);
    component['postComment']({ preventDefault: () => undefined } as Event);
    component['loadMoreComments']();
    delay.next({ ...page(2), content: [all[30]], hasNext: true });
    publication.next(recent);

    expect(component['commentsTotal']()).toBe(32);
    expect(component['comments']().filter(item => item.id === recent.id)).toEqual([recent]);
  });
});
