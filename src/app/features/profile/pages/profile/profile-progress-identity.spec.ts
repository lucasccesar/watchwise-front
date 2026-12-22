import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { DestroyRef, Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject, firstValueFrom, NEVER, of, Subject, throwError, type Observable } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { authenticatedGuard } from '../../../../core/session/authenticated.guard';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { DiaryApiService } from '../../../diary/data-access/diary-api.service';
import { ListsApiService } from '../../../lists/data-access/lists-api.service';
import { PicksApiService } from '../../../picks/data-access/picks-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { WatchlistApiService } from '../../../watchlist/data-access/watchlist-api.service';
import { ProfileApiService } from '../../data-access/profile-api.service';
import { ProfileShellState } from '../../state/profile-shell.state';
import { ProfileShellComponent } from '../profile-shell/profile-shell.component';
import { ProfileProgressComponent } from '../profile-progress/profile-progress.component';

const sessionPath = '/api/v1/users/me/session';
const searchPath = '/api/v1/search/view';
const ownId = '207831da-53d5-4683-8522-c10a219040bc';
const otherId = '408a82d4-8326-43d1-9305-c173d8688610';
const viewer = { id: ownId, username: 'viewer', email: 'viewer@example.test' };
const ownPath = '/api/v1/users/' + ownId;
const otherPath = '/api/v1/users/' + otherId;
const ownProfile = { id: ownId, username: 'viewer', name: 'Viewer', banner: '/viewer.svg',
  viewerRelation: 'SELF', isProfilePublic: false, isContentRestrictedByBlock: false };
const series = {
  seriesTmdbId: '123', watchedEpisodeCount: 3, totalEpisodeCount: 6, watchedPercentage: 50,
  seasonProgress: [{ seasonNumber: 2 }], completedSeasonProgress: [{ seasonNumber: 1 }],
  nextEpisode: { seasonNumber: 2, episodeNumber: 1, title: 'Próximo' },
};
const httpError = (status: number) => throwError(() => new HttpErrorResponse({ status }));

function harness(options: {
  username?: string;
  returnedProfile?: Observable<unknown>;
  candidateProfile?: Observable<unknown>;
  visible?: boolean;
  searchOwn?: boolean;
  empty?: boolean;
  restore?: Observable<unknown>[];
  refresh?: Observable<unknown>;
} = {}) {
  const get = vi.fn((url: string, request?: { params: HttpParams }) => {
    if (url === sessionPath) return options.restore?.shift() ?? of(viewer);
    if (url === searchPath) {
      const username = request?.params.get('q');
      const own = username === 'viewer';
      return of({ users: [{ id: own ? ownId : otherId, username, ownedByViewer: options.searchOwn ?? own,
        profileDetailsVisible: options.visible ?? true, followsViewer: !own }] });
    }
    if (url === ownPath) return options.returnedProfile ?? of(ownProfile);
    if (url === otherPath) return options.candidateProfile ?? options.returnedProfile ?? of({
      id: otherId, username: options.username ?? 'other', viewerRelation: 'NOT_FOLLOWING',
    });
    if (url === ownPath + '/series-in-progress' || url === otherPath + '/series-in-progress') {
      return of({
        page: Number(request?.params.get('page')), size: 6, totalPages: options.empty ? 0 : 2,
        totalElements: options.empty ? 0 : 7, hasNext: !options.empty,
        content: options.empty ? [] : [series],
        aggregate: options.empty ? { totalSeriesCount: 0 } : { totalSeriesCount: 7, remainingEpisodeCount: 9 },
      });
    }
    throw new Error('GET inesperado: ' + url);
  });
  const post = vi.fn(() => options.refresh ?? of(undefined));
  const http = { get, post } as unknown as HttpClient;
  const session = new AuthSessionService(http);
  const params = new BehaviorSubject(convertToParamMap(options.username ? { username: options.username } : {}));
  const data = new BehaviorSubject({ profileSection: 'progress' });
  const route = { paramMap: params, data, get snapshot() { return { paramMap: params.value, data: data.value }; } };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: route },
    { provide: Router, useValue: { parseUrl: (url: string) => ({ url }), events: NEVER } },
    { provide: DOCUMENT, useValue: {} },
    { provide: DestroyRef, useValue: { onDestroy: () => () => undefined } },
    { provide: AuthSessionService, useValue: session },
    { provide: SessionLifecycleService, useValue: { clearAll: vi.fn() } },
    { provide: SearchApiService, useValue: new SearchApiService(http) },
    { provide: ProfileApiService, useValue: new ProfileApiService(http) },
    { provide: DiaryApiService, useValue: new DiaryApiService(http) },
    ProfileShellState,
    ...[ConfirmationDialogService, ToastNotificationsService, ListsApiService, WatchlistApiService, PicksApiService,
      ContentApiService].map(provide => ({ provide, useValue: {} })),
  ] });
  return {
    open: () => runInInjectionContext(injector, () => {
      new ProfileShellComponent();
      return new ProfileProgressComponent();
    }),
    enter: () => runInInjectionContext(injector, () => firstValueFrom(authenticatedGuard({} as never, {} as never) as Observable<unknown>)),
    paths: () => get.mock.calls.map(([url]) => url),
    get, post, session, state: injector.get(ProfileShellState),
  };
}

describe('identidade na rota de Progresso', () => {
  it('usa a sessão em memória e preserva identidade, totais, percentuais e próximo episódio', async () => {
    const app = harness();
    app.session.updateUser(viewer);
    expect(await app.enter()).toBe(true);
    const page = app.open();
    expect(app.paths()).toEqual([ownPath, ownPath + '/series-in-progress']);
    expect(app.state.identity()).toEqual(ownProfile);
    expect(app.state.followState()).toBe('SELF');
    expect(app.state.followsViewer()).toBe(false);
    expect(page['progress']()).toMatchObject({
      aggregate: { totalSeriesCount: 7, remainingEpisodeCount: 9 },
      content: [{ ...series, seasonProgress: [{ seasonNumber: 1 }, { seasonNumber: 2 }] }],
    });
  });

  it.each([false, true])('abre diretamente com restauração de sessão (refresh: %s)', async (expired) => {
    const app = harness({ empty: true, restore: expired ? [httpError(401), of(viewer)] : [of(viewer)] });
    expect(await app.enter()).toBe(true);
    const page = app.open();
    expect(app.paths()).toEqual([sessionPath, ...(expired ? [sessionPath] : []), ownPath, ownPath + '/series-in-progress']);
    expect(app.post).toHaveBeenCalledTimes(expired ? 1 : 0);
    expect(page['progress']()).toMatchObject({ totalPages: 0, content: [] });
  });

  it('mantém o guard e o redirecionamento quando a sessão expira sem renovação', async () => {
    const app = harness({ restore: [httpError(401)], refresh: httpError(401) });
    expect(await app.enter()).toEqual({ url: '/login' });
    expect(app.paths()).toEqual([sessionPath]);
  });

  it.each(['', 'not-a-uuid'])('usa a busca quando a sessão não tem UUID utilizável (%s)', (id) => {
    const app = harness();
    app.session.updateUser({ ...viewer, id });
    app.open();
    expect(app.paths()).toEqual([searchPath, ownPath, ownPath + '/series-in-progress']);
  });

  it.each([
    of(ownProfile),
    of({ ...ownProfile, id: otherId, username: 'outro' }),
    of({ ...ownProfile, id: otherId, viewerRelation: 'NOT_FOLLOWING' }),
    httpError(404),
  ])('volta à resolução por username diante de um UUID não confirmado', (result) => {
    const app = harness({ candidateProfile: result });
    app.session.updateUser({ ...viewer, id: otherId });
    app.open();
    expect(app.paths()).toEqual([otherPath, searchPath, ownPath, ownPath + '/series-in-progress']);
    expect(app.state.identity()?.id).toBe(ownId);
  });

  it('não carrega progresso depois que a conta da sessão muda durante o GET de perfil', () => {
    const pending = new Subject<unknown>();
    const app = harness({ returnedProfile: pending });
    app.session.updateUser(viewer);
    const page = app.open();
    app.session.updateUser({ ...viewer, id: otherId, username: 'other' });
    pending.next(ownProfile);
    expect(app.paths()).toEqual([ownPath]);
    expect(app.state.identity()).toBeNull();
    expect(page['progress']()).toBeNull();
  });

  it('recusa um perfil de terceiro retornado pela busca de contingência do Progresso próprio', () => {
    const app = harness({ searchOwn: false, candidateProfile: of(ownProfile) });
    app.session.updateUser({ ...viewer, id: otherId });
    const page = app.open();
    expect(app.paths()).toEqual([otherPath, searchPath]);
    expect(page['status']()).toBe('error');
    expect(page['progress']()).toBeNull();
  });

  it('não consulta perfil ou progresso se o guard recebe uma sessão ausente', async () => {
    const app = harness({ restore: [of(null)] });
    expect(await app.enter()).toEqual({ url: '/login' });
    expect(app.paths()).toEqual([sessionPath]);
    expect(app.post).not.toHaveBeenCalled();
  });

  it('mantém o erro atual se o GET de perfil perde a autenticação', () => {
    const app = harness({ returnedProfile: httpError(401) });
    app.session.updateUser(viewer);
    app.open();
    expect(app.paths()).toEqual([ownPath]);
    expect(app.state.status()).toBe('error');
  });

  it.each([true, false])('resolve terceiros sem alterar a regra de privacidade (visível: %s)', (visible) => {
    const app = harness({ username: 'other', visible });
    app.session.updateUser(viewer);
    app.open();
    expect(app.paths()).toEqual([searchPath, otherPath, ...(visible ? [otherPath + '/series-in-progress'] : [])]);
    expect(app.state.status()).toBe(visible ? 'ready' : 'private');
    expect(app.state.followState()).toBe('NOT_FOLLOWING');
  });

  it('mantém a restrição do backend para perfis indisponíveis por bloqueio', () => {
    const app = harness({ username: 'other', visible: false, returnedProfile: httpError(403) });
    app.session.updateUser(viewer);
    app.open();
    expect(app.state.status()).toBe('private');
    expect(app.paths()).toEqual([searchPath, otherPath]);
  });

  it('continua resolvendo pelo nome numa rota de Perfil explícita, mesmo para o titular', () => {
    const app = harness({ username: 'viewer' });
    app.session.updateUser(viewer);
    app.open();
    expect(app.paths()).toEqual([searchPath, ownPath, ownPath + '/series-in-progress']);
  });

  it('mantém o titular e os parâmetros nas mudanças de página, ordenação e direção', () => {
    const app = harness();
    app.session.updateUser(viewer);
    const page = app.open();
    page['goToPage'](2);
    page['setProgressSort']('REMAINING_EPISODES');
    page['toggleProgressDirection']();
    const requests = app.get.mock.calls.filter(([url]) => url.endsWith('/series-in-progress'));
    expect(requests.map(([url, request]) => [url, request?.params.get('page'),
      request?.params.get('size'), request?.params.get('sortBy'), request?.params.get('direction')])).toEqual([
      [ownPath + '/series-in-progress', '1', '6', 'LAST_WATCHED', 'DESC'],
      [ownPath + '/series-in-progress', '2', '6', 'LAST_WATCHED', 'DESC'],
      [ownPath + '/series-in-progress', '1', '6', 'REMAINING_EPISODES', 'DESC'],
      [ownPath + '/series-in-progress', '1', '6', 'REMAINING_EPISODES', 'ASC'],
    ]);
    expect(app.paths()).not.toContain(searchPath);
  });
});
