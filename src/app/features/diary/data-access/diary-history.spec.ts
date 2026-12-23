import '@angular/compiler';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DiaryApiService } from './diary-api.service';

describe('DiaryApiService pagination', () => {
  it.each(['getAllDiaryEntries', 'getEpisodeDiaryEntriesForSeries', 'getAllReviews'])(
    'does not expose the unused full-history reader %s', (method) => {
      expect(DiaryApiService.prototype).not.toHaveProperty(method);
    },
  );
});

describe('Series progress reads', () => {
  it('keeps the paginated endpoint and requested order separate from individual progress', () => {
    const http = { get: vi.fn((_url: string, _options?: { params: import('@angular/common/http').HttpParams }) => of(null)) };
    const service = new DiaryApiService(http as never);
    service.getMySeriesProgress('1396').subscribe();
    service.getSeriesInProgress('viewer', { page: 2, size: 100, sortBy: 'LAST_WATCHED', direction: 'DESC' }).subscribe();

    expect(http.get).toHaveBeenNthCalledWith(1, '/api/v1/users/me/series-progress/1396');
    expect(http.get).toHaveBeenNthCalledWith(2, '/api/v1/users/viewer/series-in-progress',
      expect.objectContaining({ params: expect.any(Object) }));
    const [, options] = http.get.mock.calls[1];
    expect(['page', 'size', 'sortBy', 'direction'].map(key => options?.params.get(key)))
      .toEqual(['2', '100', 'LAST_WATCHED', 'DESC']);
  });
});
