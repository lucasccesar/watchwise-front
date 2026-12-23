import '@angular/compiler';
import { applyPickerMembershipChange, extractCreatedListItemId, resolvePickerItemId } from '../utils/list-picker-membership.utils';
import type { UserListPickerOption } from './content-api.service';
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

const listOption = {
  id: 'list-1', name: 'Fila', visibility: 'PRIVATE', itemScope: 'MOVIE_OR_SERIES',
  containsContent: false, itemsCount: 2,
} satisfies UserListPickerOption;

it('uses the picker item id and falls back only for missing ids', () => {
  const fallback = vi.fn(() => of('fallback'));
  const result = vi.fn();

  resolvePickerItemId({ ...listOption, contentItemId: 'item-42' }, fallback).subscribe(result);
  expect(result).toHaveBeenLastCalledWith('item-42');
  expect(fallback).not.toHaveBeenCalled();

  resolvePickerItemId(listOption, fallback).subscribe(result);
  expect(result).toHaveBeenLastCalledWith('fallback');
  expect(fallback).toHaveBeenCalledOnce();
});

it('sets membership, item id and count together', () => {
  const added = applyPickerMembershipChange(listOption, true, extractCreatedListItemId({ id: 'item-42' }));
  expect(added).toEqual({ ...listOption, containsContent: true, contentItemId: 'item-42', itemsCount: 3 });
  expect(applyPickerMembershipChange(added, false, null)).toEqual({ ...listOption, contentItemId: null });
  expect(applyPickerMembershipChange({ ...added, itemsCount: 0 }, false, null).itemsCount).toBe(0);
  expect(extractCreatedListItemId(null)).toBeNull();
});
