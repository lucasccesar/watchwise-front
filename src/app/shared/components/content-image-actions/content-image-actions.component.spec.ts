import '@angular/compiler';
import { ElementRef } from '@angular/core';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ContentImageActionsComponent } from './content-image-actions.component';
import { contentPickerRightOffset } from './content-picker-position';

describe('content list picker', () => {
  it('retries resolving the content reference if opening the picker failed', () => {
    const api = {
      createMovieReference: vi.fn()
        .mockReturnValueOnce(throwError(() => new Error('Unavailable')))
        .mockReturnValueOnce(of({ id: 'content-id' })),
      getListPickerOptions: vi.fn().mockReturnValue(of({ page: 1, content: [] })),
    };
    const session = { user: () => ({ id: 'viewer' }) };
    const component = new ContentImageActionsComponent(
      new ElementRef({} as HTMLElement),
      api as never,
      session as never,
      {} as never,
      {} as never,
    );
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
