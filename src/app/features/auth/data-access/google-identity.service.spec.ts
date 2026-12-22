import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleIdentityService } from './google-identity.service';

function setup() {
  const scripts: Array<{
    onload?: () => void;
    onerror?: () => void;
    dataset: Record<string, string>;
    remove: ReturnType<typeof vi.fn>;
  }> = [];
  const identity = {
    initialize: vi.fn<(options: { callback(response: { credential: string }): void }) => void>(),
    renderButton: vi.fn(),
  };
  const google = { accounts: { id: identity } };
  const window = { google: undefined as typeof google | undefined };
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', {
    createElement: () => ({ dataset: {}, remove: vi.fn() }),
    head: { appendChild: (script: typeof scripts[number]) => scripts.push(script) },
  });
  return { scripts, window, google, identity, service: new GoogleIdentityService() };
}

describe('GoogleIdentityService', () => {
  const host = { clientWidth: 320 } as HTMLElement;
  afterEach(() => vi.unstubAllGlobals());

  it('removes a failed script and loads a fresh one on the next attempt', async () => {
    const { scripts, window, google, identity, service } = setup();
    const first = service.renderButton(host, 'client-id', vi.fn());
    scripts[0].onerror?.();
    await expect(first).rejects.toThrow();
    expect(scripts[0].remove).toHaveBeenCalledOnce();

    const second = service.renderButton(host, 'client-id', vi.fn());
    expect(scripts).toHaveLength(2);
    window.google = google;
    scripts[1].onload?.();
    await second;
    expect(identity.renderButton).toHaveBeenCalledOnce();
  });

  it('discards late credentials after the current screen aborts', async () => {
    const { window, google, identity, service } = setup();
    const controller = new AbortController();
    const onCredential = vi.fn();
    window.google = google;
    await service.renderButton(host, 'client-id', onCredential, controller.signal);
    controller.abort();
    identity.initialize.mock.calls[0][0].callback({ credential: 'credential' });
    expect(onCredential).not.toHaveBeenCalled();
  });

  it('does not render a button if navigation occurred while loading the script', async () => {
    const { scripts, window, google, identity, service } = setup();
    const controller = new AbortController();
    const pending = service.renderButton(host, 'client-id', vi.fn(), controller.signal);
    controller.abort();
    window.google = google;
    scripts[0].onload?.();
    await pending;
    expect(identity.renderButton).not.toHaveBeenCalled();
  });
});
