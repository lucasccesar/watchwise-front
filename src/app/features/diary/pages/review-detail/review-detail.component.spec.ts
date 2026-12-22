import '@angular/compiler';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { ProfileApiService } from '../../../profile/data-access/profile-api.service';
import { DiaryReviewDetailComponent } from './review-detail.component';

const movieId = '101c38de-ebe1-4799-a35a-d689a3abdbaa';
const detailsUrl = `/api/v1/contents/${movieId}/details`;
const legacyUrl = `/api/v1/contents/${movieId}/page`;
const viewerBackdrop = 'https://image.tmdb.org/t/p/w1280/viewer.svg';
const review = {
  id: 'own',
  userId: 'viewer',
  comment: 'Uma review',
  likedByMe: true,
  likesCount: 2,
  content: { id: movieId, type: 'MOVIE', tmdbId: '105' },
  card: { title: 'Um filme', backdropPath: '/author.svg', posterPath: '/poster.svg' },
};
const comment = { id: 'comment', body: 'Comentário', likedByMe: true };
const seriesDetailsUrl = '/api/v1/contents/series/details';
const seriesDetails = { contentId: 'series', type: 'SERIES', title: 'Série', backdropPath: '/series.svg' };
const movieDetails = { contentId: movieId, type: 'MOVIE', backdropPath: '/viewer.svg' };

function openReview(firstId: string, responses: Record<string, unknown> = {}, internal = false) {
  const paramMap = new BehaviorSubject(convertToParamMap({ entryId: firstId }));
  const entries = {
    own: review,
    other: { ...review, id: 'other', userId: 'author' },
    noText: { ...review, id: 'noText', comment: null, card: { ...review.card, backdropPath: null } },
    episode: { ...review, id: 'episode', content: { type: 'EPISODE', seriesTmdbId: '42' } },
  };
  const get = vi.fn((url: string, options?: { params?: HttpParams }) => {
    if (Object.hasOwn(responses, url)) {
      const response = responses[url];
      return typeof response === 'function' ? response(Number(options?.params?.get('page'))) : response;
    }
    if (url === detailsUrl) return of(movieDetails);
    if (url === legacyUrl) return of({ details: movieDetails });
    if (url === seriesDetailsUrl) return of(seriesDetails);
    if (url.endsWith('/comments')) return of({ content: [comment] });
    const key = url.split('/').at(-1) as keyof typeof entries;
    if (Object.hasOwn(entries, key)) return of(entries[key]);
    throw new Error(`GET inesperado: ${url}`);
  });
  const post = vi.fn().mockReturnValue(of({ id: 'series' }));
  const remove = vi.fn().mockReturnValue(of(undefined));
  const profile = { getUser: vi.fn().mockReturnValue(of({ name: 'Autora' })) };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap } },
    { provide: Router, useValue: { getCurrentNavigation: () => internal ? { extras: {} } : null } },
    { provide: ContentApiService, useValue: new ContentApiService({ get, post, delete: remove } as unknown as HttpClient) },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer', name: 'Visitante' }) } },
    { provide: ProfileApiService, useValue: profile },
    { provide: ConfirmationDialogService, useValue: {} },
    { provide: ToastNotificationsService, useValue: {} },
  ] });
  const component = runInInjectionContext(injector, () => new DiaryReviewDetailComponent());
  return { component, get, post, remove, profile, paramMap };
}

describe('Operações concorrentes na resenha', () => {
  it('blocks duplicate review and comment likes while their mutations are pending', () => {
    const { component, remove, post } = openReview('own');
    const pending = new Subject<void>();
    remove.mockReturnValue(pending);
    component['toggleReviewLike']();
    component['toggleReviewLike']();
    const [loaded] = component['comments']();
    component['toggleCommentLike'](loaded);
    component['toggleCommentLike'](component['comments']()[0]);

    expect(remove.mock.calls).toEqual([['/api/v1/diary/own/like'], ['/api/v1/comments/comment/like']]);
    expect(post).not.toHaveBeenCalled();
  });

  it('cancels the old backdrop when the same component opens a different entry', () => {
    const stalePage = new Subject<{ details: { backdropPath: string } }>();
    const { component, paramMap } = openReview('own', {
      '/api/v1/diary/own': of({ ...review, content: { id: movieId, type: 'SEASON' } }),
      [legacyUrl]: stalePage,
    });
    paramMap.next(convertToParamMap({ entryId: 'other' }));
    expect(stalePage.observed).toBe(false);
    stalePage.next({ details: { backdropPath: '/old.svg' } });
    expect(component['backdrop']()).toBe(viewerBackdrop);
  });
});

describe('Paginação de comentários em review', () => {
  const parent = { id: 'parent', user: { id: 'author' }, parentCommentId: null };
  const reply = { id: 'reply', user: { id: 'viewer' }, parentCommentId: 'parent' };
  const firstPage = { page: 1, content: [parent], totalElements: 2, hasNext: true };
  const secondPage = { page: 2, content: [reply], totalElements: 2, hasNext: false };

  it('carrega a segunda página sob demanda e associa a resposta ao comentário inicial', () => {
    const { component, get } = openReview('own', {
      '/api/v1/diary/own/comments': (page: number) => of(page === 1 ? firstPage : secondPage),
    });

    expect(component['comments']().map(item => item.id)).toEqual(['parent']);
    expect(get.mock.calls.filter(([url]) => url.endsWith('/comments'))).toHaveLength(1);
    component['loadMoreComments']();
    component['loadMoreComments']();

    expect(component['comments']().map(item => item.id)).toEqual(['parent', 'reply']);
    expect(component['commentThreads']()[0].root.replies.map(node => node.comment.id)).toEqual(['reply']);
    expect(get.mock.calls.filter(([url]) => url.endsWith('/comments'))).toHaveLength(2);
  });

  it('mantém a primeira página e tenta a mesma página depois de uma falha', () => {
    let failed = false;
    const { component } = openReview('own', {
      '/api/v1/diary/own/comments': (page: number) => {
        if (page === 1) return of(firstPage);
        if (failed) return of(secondPage);
        failed = true;
        return throwError(() => new HttpErrorResponse({ status: 503 }));
      },
    });

    component['loadMoreComments']();
    expect(component['comments']().map(item => item.id)).toEqual(['parent']);
    component['loadMoreComments']();
    expect(component['comments']().map(item => item.id)).toEqual(['parent', 'reply']);
  });

  it('ignora a página pendente da resenha anterior após navegar para outro registro', () => {
    const delayedPage = new Subject<typeof secondPage>();
    const { component, paramMap } = openReview('own', {
      '/api/v1/diary/own/comments': (page: number) => page === 1 ? of(firstPage) : delayedPage,
      '/api/v1/diary/other/comments': of({ page: 1, content: [{ ...parent, id: 'other-parent' }], hasNext: false }),
    });

    component['loadMoreComments']();
    paramMap.next(convertToParamMap({ entryId: 'other' }));
    delayedPage.next(secondPage);

    expect(component['comments']().map(item => item.id)).toEqual(['other-parent']);
  });

  it('não duplica a publicação que chega primeiro numa página do servidor', () => {
    const delayedPage = new Subject<typeof secondPage>();
    const publication = new Subject<typeof reply>();
    const { component, post } = openReview('own', {
      '/api/v1/diary/own': of({ ...review, commentsCount: 1 }),
      '/api/v1/diary/own/comments': (page: number) => page === 1 ? of(firstPage) : delayedPage,
    });
    post.mockReturnValue(publication);
    component['commentDraft'].set('Nova resposta');
    component['submitComment']({ preventDefault: () => undefined } as SubmitEvent);
    component['loadMoreComments']();
    delayedPage.next(secondPage);
    publication.next(reply);

    expect(component['comments']().map(item => item.id)).toEqual(['parent', 'reply']);
    expect(component['entry']()?.commentsCount).toBe(2);
  });
});

describe('Fundo de review e registro de filme', () => {
  it.each([['own', false], ['own', true], ['other', false]] as const)(
    'monta o fundo para %s (navegação interna: %s) sem buscar a página completa', (id, internal) => {
      const { component, get, profile, post } = openReview(id, {}, internal);
      expect(get.mock.calls.map(([url]) => url)).toEqual([
        `/api/v1/diary/${id}`, detailsUrl, `/api/v1/diary/${id}/comments`,
      ]);
      expect(post).not.toHaveBeenCalled();
      expect(component['status']()).toBe('ready');
      expect(component['contentTitle']()).toBe('Um filme');
      expect(component['posterUrl']()).toContain('/poster.svg');
      expect(component['backdrop']()).toBe(viewerBackdrop);
      expect(component['comments']()).toEqual([comment]);
      expect(component['entry']()).toMatchObject({ id, likedByMe: true, likesCount: 2, comment: 'Uma review' });
      if (id === 'other') expect(profile.getUser).toHaveBeenCalledExactlyOnceWith('author');
      else expect(profile.getUser).not.toHaveBeenCalled();
    },
  );

  it.each([null, undefined, '   '])('mantém o pôster sem fundo próprio (%s)', (backdropPath) => {
    const { component, get } = openReview('noText', { [detailsUrl]: of({ ...movieDetails, backdropPath }) });
    expect(get).toHaveBeenCalledWith(detailsUrl);
    expect(get).not.toHaveBeenCalledWith(legacyUrl);
    expect(component['backdrop']()).toBeNull();
    expect(component['posterUrl']()).toContain('/poster.svg');
    expect(component['entry']()?.comment).toBeNull();
    expect(component['comments']()).toEqual([comment]);
  });

  it('não usa o fundo de outra mídia', () => {
    const { component } = openReview('own', { [detailsUrl]: of({ ...movieDetails, contentId: 'wrong' }) });
    expect(component['backdrop']()).toBeNull();
  });

  it('mantém o registro e os comentários quando a leitura do fundo falha', () => {
    const failure = throwError(() => new HttpErrorResponse({ status: 503 }));
    const { component, get } = openReview('own', { [detailsUrl]: failure });
    expect(get).not.toHaveBeenCalledWith(legacyUrl);
    expect(component['status']()).toBe('ready');
    expect(component['comments']()).toEqual([comment]);
    expect(component['backdrop']()).toBeNull();
  });

  it.each([401, 403, 404])('interrompe o carregamento após HTTP %d do registro', (status) => {
    const url = '/api/v1/diary/private';
    const { component, get, post, profile } = openReview('private', {
      [url]: throwError(() => new HttpErrorResponse({ status })),
    });
    expect(get.mock.calls).toEqual([[url]]);
    expect(post).not.toHaveBeenCalled();
    expect(profile.getUser).not.toHaveBeenCalled();
    expect(component['status']()).toBe('error');
  });

  it('não aplica o fundo atrasado do registro anterior', () => {
    const pending = new Subject();
    const { component, paramMap } = openReview('own', { [detailsUrl]: pending });
    paramMap.next(convertToParamMap({ entryId: 'episode' }));
    pending.next(movieDetails);
    expect(component['backdrop']()).toContain('/series.svg');
  });

  it('ignora o detalhe do pai recebido após abrir um registro de filme', () => {
    const pending = new Subject();
    const { component, paramMap } = openReview('episode', { [seriesDetailsUrl]: pending });
    paramMap.next(convertToParamMap({ entryId: 'own' }));
    pending.next(seriesDetails);
    expect(component['contentTitle']()).toBe('Um filme');
    expect(component['backdrop']()).toBe(viewerBackdrop);
  });

  it('preserva a referência e lê título e fundo do pai pelo detalhe resumido', () => {
    const { component, get, post } = openReview('episode');
    expect(post).toHaveBeenCalledExactlyOnceWith('/api/v1/contents/reference', { type: 'SERIES', tmdbId: '42' });
    expect(get).toHaveBeenCalledWith(seriesDetailsUrl);
    expect(get).not.toHaveBeenCalledWith('/api/v1/contents/series/page');
    expect(get).not.toHaveBeenCalledWith(detailsUrl);
    expect(component['contentTitle']()).toBe('Série');
    expect(component['backdrop']()).toContain('/series.svg');
  });
});
