import '@angular/compiler';
import { ElementRef, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { ContentPosterPickerComponent } from '../../../shared/components/content-poster-picker/content-poster-picker.component';
import { MovieComponent } from './movie/movie.component';
import { SeriesComponent } from './series/series.component';

describe('content details Escape handling', () => {
  it.each([MovieComponent, SeriesComponent])('closes the menu in $name when the popover selector is unsupported', (Component) => {
    const focus = vi.fn();
    const menu = { open: true, querySelector: () => ({ focus }) };
    const page = Object.assign(Object.create(Component.prototype) as MovieComponent | SeriesComponent, {
      document: { querySelector: (selector: string) => {
        if (selector === ':popover-open') throw new DOMException('Unsupported selector', 'SyntaxError');
        return menu;
      } },
      dialog: signal(null), shareReviewOpen: signal(false), episodeWatchTarget: signal(null),
      activeSeriesImageMenu: signal(null),
    });
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    page['onDocumentKeydown'](event as KeyboardEvent);
    expect(menu.open).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
  });

  it.each([MovieComponent, SeriesComponent])('lets the open popover handle Escape in $name', (Component) => {
    const focus = vi.fn();
    const menu = { open: true, querySelector: () => ({ focus }) };
    const page = Object.assign(Object.create(Component.prototype) as MovieComponent | SeriesComponent, {
      document: { querySelector: (selector: string) => selector === ':popover-open' ? {} : menu },
      dialog: signal(null), shareReviewOpen: signal(false), episodeWatchTarget: signal(null),
      activeSeriesImageMenu: signal(null),
    });
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    page['onDocumentKeydown'](event as KeyboardEvent);
    expect(menu.open).toBe(true);
    expect(focus).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('content poster picker', () => {
  it('does not ask an already open popover to show again', () => {
    const picker = Object.assign(Object.create(ContentPosterPickerComponent.prototype) as ContentPosterPickerComponent, {
      open: signal(true),
    });
    const showPopover = vi.fn();
    const panel = { showPopover, matches: () => true } as unknown as HTMLDivElement;
    picker['optionsPanel'] = new ElementRef(panel);
    expect(showPopover).not.toHaveBeenCalled();
  });
});
