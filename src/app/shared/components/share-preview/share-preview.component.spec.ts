import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { Injector, runInInjectionContext } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentApiService } from '../../../features/content/data-access/content-api.service';
import { ToastNotificationsService } from '../toast-notifications/toast-notifications.service';
import { SharePreviewComponent } from './share-preview.component';

function preview(styleSheets: { cssRules: { cssText: string }[] }[] = []) {
  const document = { styleSheets, querySelector: () => null, baseURI: 'https://watchwise.test/' };
  const toasts = { success: vi.fn(), error: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: DOCUMENT, useValue: document },
    { provide: ContentApiService, useValue: { getContentImages: vi.fn(() => { throw new Error('Unexpected request for backdrop images'); }) } },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new SharePreviewComponent()) as any;
  const closed = vi.fn();
  component.closed.subscribe(closed);
  return { component, closed, toasts };
}
describe('SharePreview dialog dismissal', () => {
  it('dismisses the open background picker before the share preview', () => {
    const { component, closed } = preview();
    component.listBackgroundPickerOpen.set(true);
    component.handleModalDismiss();
    expect(component.listBackgroundPickerOpen()).toBe(false);
    expect(closed).not.toHaveBeenCalled();
    component.handleModalDismiss();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('closes only on a click on the backdrop itself', () => {
    const { component, closed } = preview();
    const backdrop = {};
    component.onBackdropClick({ target: {}, currentTarget: backdrop });
    expect(closed).not.toHaveBeenCalled();
    component.onBackdropClick({ target: backdrop, currentTarget: backdrop });
    expect(closed).toHaveBeenCalledOnce();
  });
});

describe('SharePreview image export', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['U+0000-00FF', 'U+0-FF'])('inlines and caches the Inter font with range %s', async (range) => {
    const { component } = preview([{ cssRules: [{
      cssText: `@font-face { font-family: "Inter"; font-weight: 400; src: url("https://fonts.gstatic.com/inter-${range.length}.woff2") format("woff2"); unicode-range: ${range}; }`,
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
