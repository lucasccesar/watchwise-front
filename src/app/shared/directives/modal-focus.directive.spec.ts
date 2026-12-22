import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { ElementRef, Injector, runInInjectionContext } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModalScrollLockService } from './modal-scroll-lock.service';
import { ModalFocusDirective } from './modal-focus.directive';

const active: any[] = [];
function modal(extraControls: { focus: ReturnType<typeof vi.fn>; hidden?: boolean; closest(selector: string): unknown }[] = []) {
  const opener = { focus: vi.fn() };
  const document = { activeElement: opener };
  const first = { focus: vi.fn(() => document.activeElement = first), closest: () => null };
  const last = { focus: vi.fn(() => document.activeElement = last), closest: () => null };
  const root = { querySelectorAll: () => [first, last, ...extraControls], contains: (element: unknown) => element === first || element === last, focus: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: DOCUMENT, useValue: document },
    { provide: ElementRef, useValue: new ElementRef(root) },
    { provide: ModalScrollLockService, useValue: { acquire: () => vi.fn() } },
  ] });
  const directive = runInInjectionContext(injector, () => new ModalFocusDirective()) as any;
  const dismissed = vi.fn();
  directive.modalDismiss.subscribe(dismissed);
  active.push(directive);
  directive.ngAfterViewInit();
  return { directive, dismissed, document, first, last, opener, root };
}
const key = (key: string, shiftKey = false) => ({ key, shiftKey, preventDefault: vi.fn(), stopPropagation: vi.fn() });
describe('Shared dialog focus lifecycle', () => {
  afterEach(() => { while (active.length) active.pop().ngOnDestroy(); });
  it('moves focus to the first dialog control', () => {
    const { document, first } = modal();
    expect(document.activeElement).toBe(first);
  });
  it('traps both Tab directions and recaptures escaped focus', () => {
    const { directive, document, first, last, opener } = modal();
    document.activeElement = last;
    directive.handleKeydown(key('Tab'));
    expect(document.activeElement).toBe(first);
    directive.handleKeydown(key('Tab', true));
    expect(document.activeElement).toBe(last);
    document.activeElement = opener;
    directive.handleKeydown(key('Tab'));
    expect(document.activeElement).toBe(first);
  });
  it('wraps Tab at the last visible control even with hidden and inert controls after it', () => {
    const hidden = { hidden: true, focus: vi.fn(), closest: () => null };
    const inert = { focus: vi.fn(), closest: (selector: string) => selector.includes('[inert]') ? inert : null };
    const { directive, document, first, last } = modal([hidden, inert]);
    document.activeElement = last;
    const tab = key('Tab');
    directive.handleKeydown(tab);
    expect(tab.preventDefault).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(first);
    expect(hidden.focus).not.toHaveBeenCalled();
    expect(inert.focus).not.toHaveBeenCalled();
  });
  it('Escape requests cancellation without triggering a confirm action', () => {
    const { directive, dismissed } = modal();
    const event = key('Escape');
    directive.handleKeydown(event);
    expect(dismissed).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });
  it('restores the opener on destruction and supports a persistent return target', () => {
    const { directive, opener } = modal();
    const persistent = { focus: vi.fn() };
    directive.modalReturnFocus = () => persistent;
    directive.ngOnDestroy();
    expect(persistent.focus).toHaveBeenCalledOnce();
    expect(opener.focus).not.toHaveBeenCalled();
  });
  it('lets only the topmost dialog handle Escape', () => {
    const lower = modal();
    const upper = modal();
    lower.directive.handleKeydown(key('Escape'));
    upper.directive.handleKeydown(key('Escape'));
    expect(lower.dismissed).not.toHaveBeenCalled();
    expect(upper.dismissed).toHaveBeenCalledOnce();
  });
  it('preserves navigation focus when return focus is disabled before destruction', () => {
    const { directive, opener, document } = modal();
    const destination = { focus: vi.fn() };
    directive.modalShouldRestoreFocus = () => () => false;
    document.activeElement = destination;
    directive.ngOnDestroy();
    expect(opener.focus).not.toHaveBeenCalled();
    expect(destination.focus).not.toHaveBeenCalled();
  });
});
