import '@angular/compiler';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ContentApiService } from './content-api.service';
describe('Content selection GET contracts', () => {
  it('reads series seasons and episodes using selection DTOs rather than creating content references', () => {
    const http = { get: vi.fn().mockReturnValue(of([])) };
    const service = new ContentApiService(http as never) as any;
    service.getSeriesSeasons('show/id').subscribe();
    service.getSeasonEpisodes('show/id', 2).subscribe();
    expect(http.get.mock.calls).toEqual([
      ['/api/v1/contents/selection/series/show%2Fid/seasons'],
      ['/api/v1/contents/selection/series/show%2Fid/seasons/2/episodes'],
    ]);
  });
});

it('deletes the authenticated viewer’s custom poster by encoded content id', () => {
  const remove = vi.fn().mockReturnValue(of(undefined));
  const service = new ContentApiService({ delete: remove } as never);
  service.deleteCustomPoster('c-1').subscribe();
  service.deleteCustomPoster('movie/id').subscribe();
  expect(remove.mock.calls).toEqual([
    ['/api/v1/users/me/content-posters/c-1'],
    ['/api/v1/users/me/content-posters/movie%2Fid'],
  ]);
});
