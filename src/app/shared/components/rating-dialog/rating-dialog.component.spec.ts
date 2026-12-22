import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler, ɵEffectScheduler } from '@angular/core';
import { SIGNAL } from '@angular/core/primitives/signals';
import { describe, expect, it, vi } from 'vitest';
import { RatingDialogComponent, RatingDialogValue } from './rating-dialog.component';

function setup() {
  const effects = new Set<{ run(): void }>();
  const enqueue = (effect: { run(): void }) => effects.add(effect);
  const injector = Injector.create({ providers: [
    { provide: ɵChangeDetectionScheduler, useValue: { notify: vi.fn() } },
    { provide: ɵEffectScheduler, useValue: { add: enqueue, schedule: enqueue, remove: effects.delete.bind(effects) } },
  ] });
  const component = runInInjectionContext(injector, () => new RatingDialogComponent());
  const initialValue = component.initialValue[SIGNAL];
  return {
    component,
    setInitialValue(value: Partial<RatingDialogValue>) {
      initialValue.applyValueToInputSignal(initialValue, value);
      const scheduled = [...effects];
      effects.clear();
      scheduled.forEach(effect => effect.run());
    },
  };
}

describe('RatingDialogComponent initial values', () => {
  it('preserves the submitted edits when the parent supplies an equivalent value', () => {
    const { component, setInitialValue } = setup();
    const initial = { score: 5, comment: 'Anterior', watchedDate: '2026-05-01', watchedWith: ['friend'] };
    const save = vi.fn();
    component.save.subscribe(save);

    setInitialValue(initial);
    component['setScore'](9);
    component['updateComment']({ currentTarget: { value: 'Excelente filme' } } as unknown as Event);
    component['toggleTheater']();
    setInitialValue({ ...initial, watchedWith: ['friend'] });
    component['submit']();

    expect(save).toHaveBeenCalledExactlyOnceWith({
      score: 9, comment: 'Excelente filme', watchedDate: '2026-05-01',
      watchedInTheater: true, watchedWith: ['friend'],
    });
  });

  it('initializes the form from genuinely changed values', () => {
    const { component, setInitialValue } = setup();
    setInitialValue({ score: 5, comment: 'Primeira' });
    component['setScore'](9);
    setInitialValue({ score: 7, comment: 'Segunda' });
    expect(component['score']()).toBe(7);
    expect(component['comment']()).toBe('Segunda');
  });
});
