import '@angular/compiler';
import { ElementRef } from '@angular/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { ContentApiService, ContentImageSelection } from '../../../features/content/data-access/content-api.service';
import type { ToastNotificationsService } from '../toast-notifications/toast-notifications.service';
import { ContentPosterPickerComponent } from './content-poster-picker.component';

describe('Content poster picker', () => {
  it('resolves a local content ID only when saving a poster', () => {
    const save = vi.fn(() => of(undefined));
    const toasts = { error: vi.fn(), success: vi.fn() };
    const picker = new ContentPosterPickerComponent(
      { setCustomContentPoster: save } as unknown as ContentApiService,
      toasts as unknown as ToastNotificationsService,
      new ElementRef({} as HTMLElement),
    );
    const resolve = vi.fn(() => of('local-id'));
    picker.contentId = null;
    picker.resolveContentId = resolve;
    expect(resolve).not.toHaveBeenCalled();

    picker['select']({ url: 'https://image.tmdb.org/t/p/w342/poster.jpg' } as ContentImageSelection);

    expect(resolve).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledExactlyOnceWith('local-id', '/poster.jpg');
    expect(picker.selectedPosterPath).toBe('/poster.jpg');
  });
});
