import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { ProfileShellState } from './profile-shell.state';

describe('ProfileShellState identity cache', () => {
  it('preserves resolved identity across tabs and case changes on the same account', () => {
    const state = new ProfileShellState();
    const identity = { id: 'u1', username: 'lucas', name: 'Lucas' };
    state.selectRoute('viewer', 'lucas', 'profile');
    state.setResolved(identity, 'FOLLOWING', 'ready');

    state.selectRoute('viewer', 'LUCAS', 'progress');

    expect(state.activeSection()).toBe('progress');
    expect(state.identity()).toBe(identity);
    expect(state.status()).toBe('ready');
    expect(state.hasResolvedUsername('lucas')).toBe(true);
    expect(state.hasResolvedUsername('LUCAS')).toBe(true);
    expect(state.hasResolvedUsername('maria')).toBe(false);
  });

  it('does not expose another account’s cached identity or Connections ID', () => {
    const state = new ProfileShellState();
    state.selectRoute('viewer-a', 'lucas', 'profile');
    state.setResolved({ id: 'u1', username: 'lucas' }, 'FOLLOWING', 'private');

    state.selectRoute('viewer-b', 'lucas', 'following');

    expect(state.identity()).toBeNull();
    expect(state.status()).toBe('loading');
    expect(state.connectionId('viewer-b', 'lucas')).toBeNull();
  });
});
