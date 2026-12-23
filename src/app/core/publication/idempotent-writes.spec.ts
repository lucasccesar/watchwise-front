import '@angular/compiler';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ContentApiService } from '../../features/content/data-access/content-api.service';
import { HomeApiService } from '../../features/home/data-access/home-api.service';
import { ListsApiService } from '../../features/lists/data-access/lists-api.service';
import { PicksApiService } from '../../features/picks/data-access/picks-api.service';
import { ReportApiService } from '../../features/social/data-access/report-api.service';

function setup() {
  const response = { id: 'created' };
  const post = vi.fn((_url: string, _body: unknown, _options?: { headers: Record<string, string> }) => of(response));
  const http = { post } as unknown as HttpClient;
  return {
    response, post, content: new ContentApiService(http), home: new HomeApiService(http),
    lists: new ListsApiService(http), picks: new PicksApiService(http), reports: new ReportApiService(http),
  };
}

const movie = { type: 'MOVIE' as const, tmdbId: '550' };
const episode = { type: 'EPISODE' as const, seriesTmdbId: '1399', seasonNumber: 2, episodeNumber: 1 };
const homeEntry = { content: movie, watchedDate: '2026-12-22', isRewatch: false, watchedInTheater: true };
const comment = { text: 'A comment', containsSpoiler: false };
const pick = { visibility: 'PRIVATE' as const, selections: [{ categoryId: 'category', target: {
  content: { ...movie, seriesTmdbId: null, seasonNumber: null, episodeNumber: null },
} }] };
const report = { targetType: 'USER' as const, targetId: 'author', reason: 'SPAM_OR_MISLEADING' as const };

describe('documented idempotent publication requests', () => {
  it.each([
    ['movie diary', '/api/v1/diary', { content: movie }, (api: ReturnType<typeof setup>) => api.content.createDiaryEntry({ content: movie })],
    ['episode diary', '/api/v1/diary', { content: episode },
      (api: ReturnType<typeof setup>) => api.content.createSeriesDiaryEntry({ content: { ...episode, runtimeMinutes: 42 }, watchedInTheater: false })],
    ['home diary', '/api/v1/diary', homeEntry, (api: ReturnType<typeof setup>) => api.home.createDiaryEntry(homeEntry)],
    ['list item', '/api/v1/lists/my-list/items', { content: movie },
      (api: ReturnType<typeof setup>) => api.lists.addItem('my-list', movie)],
    ['list picker item', '/api/v1/lists/my-list/items', { content: movie },
      (api: ReturnType<typeof setup>) => api.content.addMovieToList('my-list', '550')],
    ['list item batch', '/api/v1/lists/my-list/items/bulk', { items: [movie] },
      (api: ReturnType<typeof setup>) => api.lists.addItemsBulk('my-list', [movie])],
    ['pick', '/api/v1/picks-templates/template/picks', pick, (api: ReturnType<typeof setup>) => api.picks.createPick('template', pick)],
    ['report', '/api/v1/reports', report, (api: ReturnType<typeof setup>) => api.reports.createReport(report)],
    ['content comment', '/api/v1/contents/content/comments', comment, (api: ReturnType<typeof setup>) => api.content.createComment('content', comment)],
    ['diary comment', '/api/v1/diary/entry/comments', comment, (api: ReturnType<typeof setup>) => api.content.createDiaryComment('entry', comment)],
    ['list comment', '/api/v1/lists/my-list/comments', comment, (api: ReturnType<typeof setup>) => api.lists.createComment('my-list', comment)],
    ['pick comment', '/api/v1/picks/pick/comments', comment, (api: ReturnType<typeof setup>) => api.picks.createPickComment('pick', comment)],
    ['template comment', '/api/v1/picks-templates/template/comments', comment, (api: ReturnType<typeof setup>) => api.picks.createTemplateComment('template', comment)],
  ] as const)('sends the documented %s payload with an idempotency key', (_operation, path, body, send) => {
    const api = setup();
    send(api).subscribe();

    expect(api.post).toHaveBeenCalledExactlyOnceWith(path, body, {
      headers: { 'Idempotency-Key': expect.stringMatching(/^[a-f0-9-]{36}$/) },
    });
  });

  it('reuses the key after a lost response and rotates it after success', () => {
    const { picks, post } = setup();
    post.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
    picks.createPick('template', pick).subscribe({ error: () => undefined });
    picks.createPick('template', pick).subscribe();
    picks.createPick('template', pick).subscribe();

    const [first, retry, later] = post.mock.calls.map(call => call[2]?.headers['Idempotency-Key']);
    expect(first).toBeTruthy();
    expect(retry).toBe(first);
    expect(later).not.toBe(first);
  });

  it('uses distinct retry keys for different payloads and targets', () => {
    const { content, post } = setup();
    post.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    for (const [target, body] of [['first', comment], ['second', comment], ['first', { text: 'Edited' }], ['first', comment]] as const) {
      content.createComment(target, body).subscribe({ error: () => undefined });
    }

    const [first, targetChanged, bodyChanged, retry] = post.mock.calls.map(call => call[2]?.headers['Idempotency-Key']);
    expect(new Set([first, targetChanged, bodyChanged]).size).toBe(3);
    expect(retry).toBe(first);
  });
});
