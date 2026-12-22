import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { SIGNAL } from '@angular/core/primitives/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toLocalDateKey } from '../../utils/date';
import { WatchLogDialogComponent, type WatchLogSubmission } from './watch-log-dialog.component';

function openDialog({ initialRewatch = false, saving = false } = {}) {
  const injector = Injector.create({ providers: [] });
  const component = runInInjectionContext(injector, () => new WatchLogDialogComponent());
  const rewatchInput = component.initialRewatch[SIGNAL];
  rewatchInput.applyValueToInputSignal(rewatchInput, initialRewatch);
  const savingInput = component.saving[SIGNAL];
  savingInput.applyValueToInputSignal(savingInput, saving);
  component.ngOnInit();
  const emitted = vi.fn<(submission: WatchLogSubmission) => void>();
  component.save.subscribe(emitted);
  return { component, emitted, destroy: () => injector.destroy() };
}

describe('WatchLogDialogComponent', () => {
  beforeEach(() => vi.setSystemTime(new Date(2026, 5, 17, 23, 45)));
  afterEach(() => vi.useRealTimers());

  it('defaults to the local calendar date and emits it when saving', () => {
    const { component, emitted, destroy } = openDialog();
    expect(component['watchLogDate']()).toBe(toLocalDateKey(new Date()));

    component['submit']();

    expect(emitted).toHaveBeenCalledExactlyOnceWith({ watchedDate: '2026-06-17', isRewatch: false });
    destroy();
  });

  it('saves the selected date and the updated rewatch checkbox', () => {
    const { component, emitted, destroy } = openDialog({ initialRewatch: true });
    const checkbox = Object.assign(new EventTarget(), { checked: false });
    checkbox.addEventListener('change', event => component['setWatchLogRewatch'](event));
    component['toggleWatchCalendar']();
    component['selectWatchLogDate']('2026-06-01');
    checkbox.dispatchEvent(new Event('change'));
    component['submit']();

    expect(component['watchCalendarOpen']()).toBe(false);
    expect(emitted).toHaveBeenCalledExactlyOnceWith({ watchedDate: '2026-06-01', isRewatch: false });
    destroy();
  });

  it('prevents an additional save while a watch submission is pending', () => {
    const { component, emitted, destroy } = openDialog({ saving: true });
    component['submit']();
    expect(emitted).not.toHaveBeenCalled();
    destroy();
  });

  it('preserves submitted rating, theater status and companions and trims the review', () => {
    const { component, emitted, destroy } = openDialog({ initialRewatch: true });
    component['submitRating']({
      watchedDate: '2026-06-08',
      isRewatch: false,
      score: 8,
      comment: '  Gostei do filme.  ',
      watchedInTheater: true,
      watchedWith: ['friend-1'],
    });

    expect(emitted).toHaveBeenCalledExactlyOnceWith({
      watchedDate: '2026-06-08',
      isRewatch: false,
      score: 8,
      comment: 'Gostei do filme.',
      watchedInTheater: true,
      watchedWith: ['friend-1'],
    });
    destroy();
  });
});
