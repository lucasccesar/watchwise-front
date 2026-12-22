import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { Injector, runInInjectionContext } from '@angular/core';
import { SIGNAL } from '@angular/core/primitives/signals';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentApiService } from '../../../features/content/data-access/content-api.service';
import { movieMessages } from '../../../features/content/i18n/movie.messages';
import { ToastNotificationsService } from '../toast-notifications/toast-notifications.service';
import { ShareReviewDialogComponent } from './share-review-dialog.component';

function openDialog() {
  const toasts = { warning: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: DOCUMENT, useValue: {} },
    { provide: ContentApiService, useValue: {} },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new ShareReviewDialogComponent());
  const copy = component.copy[SIGNAL];
  copy.applyValueToInputSignal(copy, movieMessages['pt-BR']);
  return { component, toasts, destroy: () => { component.ngOnDestroy(); injector.destroy(); } };
}

function selectFile(file: File, handleChange: (event: Event) => void) {
  const field = Object.assign(new EventTarget(), { files: [file], value: file.name });
  field.addEventListener('change', handleChange);
  field.dispatchEvent(new Event('change'));
  return field;
}

describe('ShareReviewDialogComponent custom images', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['backdrops', 'shareImageUrl'],
    ['posters', 'sharePosterUrl'],
  ] as const)('clears the file input and releases replaced and destroyed %s', (kind, image) => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const create = vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second');
    const first = new File(['first'], 'first.png', { type: 'image/png' });
    const second = new File(['second'], 'second.png', { type: 'image/png' });
    const { component, destroy } = openDialog();
    const change = (event: Event) => component['onCustomImageChanged'](kind, event);

    expect(selectFile(first, change).value).toBe('');
    expect(create).toHaveBeenCalledExactlyOnceWith(first);
    expect(component[image]()).toBe('blob:first');
    expect(revoke).not.toHaveBeenCalled();

    expect(selectFile(second, change).value).toBe('');
    expect(create).toHaveBeenLastCalledWith(second);
    expect(component[image]()).toBe('blob:second');
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:first');

    destroy();
    expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:second']]);
  });

  it('rejects a non-image file without removing the selected image', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:selected');
    const { component, toasts, destroy } = openDialog();
    const change = (event: Event) => component['onCustomImageChanged']('backdrops', event);
    selectFile(new File(['image'], 'cover.png', { type: 'image/png' }), change);
    const field = selectFile(new File(['text'], 'cover.txt', { type: 'text/plain' }), change);

    expect(field.value).toBe('');
    expect(create).toHaveBeenCalledOnce();
    expect(revoke).not.toHaveBeenCalled();
    expect(component['shareImageUrl']()).toBe('blob:selected');
    expect(toasts.warning).toHaveBeenCalledExactlyOnceWith(movieMessages['pt-BR'].shareImageTypeError);
    destroy();
  });
});
