import '@angular/compiler';
import type { HttpClient, HttpParams } from '@angular/common/http';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ContentApiService } from './content-api.service';

describe('ContentApiService list picker', () => {
  it('loads a page of picker options from the authenticated list endpoint', () => {
    const get = vi.fn((_url: string, _options: { params: HttpParams }) => of(null));
    const service = new ContentApiService({ get } as unknown as HttpClient);

    service.getListPickerOptions('media-id', 2).subscribe();

    expect(get).toHaveBeenCalledOnce();
    expect(get.mock.calls[0][0]).toBe('/api/v1/users/me/lists/content-picker');
    expect(get.mock.calls[0][1].params.toString()).toBe('page=2&size=10&contentId=media-id');
  });
});
