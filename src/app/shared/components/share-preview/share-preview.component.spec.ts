import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { ElementRef, Injector, runInInjectionContext } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentApiService } from '../../../features/content/data-access/content-api.service';
import { ToastNotificationsService } from '../toast-notifications/toast-notifications.service';
import { SharePreviewComponent } from './share-preview.component';

function preview(styleSheets: { cssRules: { cssText: string }[] }[] = []) {
  const opener = { focus: vi.fn() };
  const document = { activeElement: opener, styleSheets, querySelector: () => null, baseURI: 'https://watchwise.test/' };
  const first = { focus: vi.fn(() => { document.activeElement = first; }) };
  const last = { focus: vi.fn(() => { document.activeElement = last; }) };
  const root = { querySelectorAll: () => [first, last], contains: (element: unknown) => element === first || element === last, focus: vi.fn() };
  const toasts = { success: vi.fn(), error: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: DOCUMENT, useValue: document },
    { provide: ContentApiService, useValue: { getContentImages: vi.fn(() => { throw new Error('Unexpected request for backdrop images'); }) } },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new SharePreviewComponent()) as any;
  const closed = vi.fn();
  component.closed.subscribe(closed);
  component.dialog = new ElementRef(root as never);
  return { component, document, root, opener, first, last, closed, toasts };
}
const key = (value: string, shiftKey = false) => ({ key: value, shiftKey, preventDefault: vi.fn(), stopPropagation: vi.fn() });

describe('SharePreview keyboard dialog', () => {
  it('focuses the first control when its dialog view appears', () => {
    const { document, first } = preview();
    expect(document.activeElement).toBe(first);
    expect(first.focus).toHaveBeenCalledOnce();
  });
  it('wraps Tab from last to first and Shift+Tab from first to last', () => {
    const { component, document, first, last } = preview();
    document.activeElement = last;
    const tab = key('Tab');
    component.handleKeydown(tab);
    expect(document.activeElement).toBe(first);
    expect(tab.preventDefault).toHaveBeenCalledOnce();
    component.handleKeydown(key('Tab', true));
    expect(document.activeElement).toBe(last);
  });
  it('recaptures Tab when focus has escaped outside the modal', () => {
    const { component, document, opener, first } = preview();
    document.activeElement = opener;
    component.handleKeydown(key('Tab'));
    expect(document.activeElement).toBe(first);
  });
  it('closes on Escape and restores the original opener once', () => {
    const { component, opener, closed } = preview();
    const escape = key('Escape');
    component.handleKeydown(escape);
    expect(closed).toHaveBeenCalledOnce();
    expect(opener.focus).toHaveBeenCalledOnce();
    expect(escape.preventDefault).toHaveBeenCalledOnce();
    component.ngOnDestroy();
    expect(opener.focus).toHaveBeenCalledOnce();
  });
  it('closes only a click on the backdrop, restoring focus', () => {
    const { component, opener, closed, root, first } = preview();
    component.onBackdropClick({ target: first, currentTarget: root });
    expect(closed).not.toHaveBeenCalled();
    component.onBackdropClick({ target: root, currentTarget: root });
    expect(closed).toHaveBeenCalledOnce();
    expect(opener.focus).toHaveBeenCalledOnce();
  });
  it('restores focus if the parent destroys the preview directly', () => {
    const { component, opener, closed } = preview();
    component.ngOnDestroy();
    expect(opener.focus).toHaveBeenCalledOnce();
    expect(closed).not.toHaveBeenCalled();
  });
  it('returns to a persistent menu trigger when the original menu item was removed', () => {
    const { component, opener } = preview();
    const persistent = { focus: vi.fn() };
    component.returnFocusTarget = () => persistent;
    component.close();
    expect(persistent.focus).toHaveBeenCalledOnce();
    expect(opener.focus).not.toHaveBeenCalled();
  });
});

describe('SharePreview image export', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('inlines and caches the Inter font from CSS rules in the production document', async () => {
    const { component } = preview([{ cssRules: [{
      cssText: '@font-face { font-family: "Inter"; font-weight: 400; src: url("https://fonts.gstatic.com/inter.woff2") format("woff2"); unicode-range: U+0000-00FF; }',
    }] }]);
    const fetchFont = vi.fn().mockResolvedValue(new Response(new Blob(['woff2'], { type: 'font/woff2' })));
    vi.stubGlobal('fetch', fetchFont);
    vi.spyOn(component, 'blobAsDataUrl').mockResolvedValue('data:font/woff2;base64,d29mZjI=');

    const css = await component.inlineInterFontFaces();
    expect(css).toContain('font-family:Inter');
    expect(css).toContain('font-weight:400');
    expect(css).toContain('data:font/woff2;base64,d29mZjI=');
    expect(await component.inlineInterFontFaces()).toBe(css);
    expect(fetchFont).toHaveBeenCalledOnce();
  });

  it('reports list download failures without rejecting the click handler', async () => {
    const { component, toasts } = preview();
    vi.spyOn(component, 'createPreviewSvg').mockRejectedValueOnce(new Error('svg-failed'));
    await expect(component.downloadListCard()).resolves.toBeUndefined();
    expect(toasts.error).toHaveBeenCalledOnce();
  });

  it('writes the list image promise before rendering completes', async () => {
    const { component } = preview();
    const image = new Blob(['png'], { type: 'image/png' });
    const rendered = Promise.resolve(image);
    vi.spyOn(component, 'createListImageBlob').mockReturnValue(rendered);
    const item = vi.fn();
    vi.stubGlobal('ClipboardItem', class {
      constructor(types: Record<string, Blob | Promise<Blob>>) {
        item(types);
      }
    });
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { write } });

    const copying = component.copyListImage();
    expect(item).toHaveBeenCalledExactlyOnceWith({ 'image/png': rendered });
    expect(write).toHaveBeenCalledOnce();
    await copying;
  });
});
