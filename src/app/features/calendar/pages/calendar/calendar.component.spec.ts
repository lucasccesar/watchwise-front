import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { CalendarApiService } from '../../data-access/calendar-api.service';
import type { CalendarReleaseEvent } from '../../data-access/calendar-api.service';
import { CalendarComponent } from './calendar.component';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';

function openCalendar(initial = {}) {
  const navigation = createQueryNavigation(initial);
  const getMonth = vi.fn(() => of({ events: [] }));
  const injector = Injector.create({ providers: [
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: CalendarApiService, useValue: { getMonth } },
    { provide: ActivatedRoute, useValue: { queryParamMap: navigation.queryParamMap } },
    { provide: Router, useValue: navigation },
  ] });
  const calendar = runInInjectionContext(injector, () => new CalendarComponent());
  return { calendar, navigation, getMonth, injector };
}

describe('Calendar content routes', () => {
  it.each([
    ['SEASON', { seriesTmdbId: 'show', seasonNumber: 2 }, ['/content/series', 'show']],
    ['SERIES', { seriesTmdbId: 'show' }, ['/content/series', 'show']],
    ['EPISODE', { seriesTmdbId: 'show', seasonNumber: 2, episodeNumber: 3 }, ['/content/series', 'show', 'season', '2', 'episode', '3']],
  ])('routes %s to an implemented detail page', (eventType, content, expected) => {
    const { calendar, injector } = openCalendar();
    expect(calendar['eventRoute']({ eventType, content } as CalendarReleaseEvent)).toEqual(expected);
    injector.destroy();
  });

  it('restores the month, pushes month changes and replaces local filters', () => {
    const { calendar, navigation, getMonth, injector } = openCalendar({ month: '2026-01', type: 'SEASON' });
    expect(calendar['month']()).toBe('2026-01');
    expect(calendar['filter']()).toBe('SEASON');
    calendar['changeMonth'](1);
    expect(navigation.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
      queryParams: { month: '2026-02' }, replaceUrl: false,
    }));
    calendar['setFilter']('MOVIE');
    expect(navigation.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
      queryParams: { type: 'MOVIE' }, replaceUrl: true,
    }));
    expect(getMonth.mock.calls).toEqual([['2026-01'], ['2026-02']]);
    injector.destroy();
  });

  it.each([
    ['09:30', '09:30'],
    ['09:30:42', '09:30'],
    ['24:00', null],
    ['invalid', null],
    [undefined, null],
  ])('formats the release time %s safely', (releaseTime, expected) => {
    const { calendar, injector } = openCalendar();
    expect(calendar['releaseTime']({ releaseContext: { releaseTime } } as CalendarReleaseEvent)).toBe(expected);
    injector.destroy();
  });
});
