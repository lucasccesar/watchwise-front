import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { routes } from './app.routes';
import { authenticatedGuard } from './core/session/authenticated.guard';

function findRoute(path: string, routeTree = routes) {
  for (const route of routeTree) {
    if (route.path === path) {
      return route;
    }

    const nestedRoute = route.children ? findRoute(path, route.children) : undefined;
    if (nestedRoute) {
      return nestedRoute;
    }
  }

  return undefined;
}

describe('auth destinations', () => {
  it('resolves the post-login home destination', () => {
    expect(findRoute('home')).toBeDefined();
  });

  it('loads the signup screen from the registration route', async () => {
    const signupRoute = findRoute('register');
    expect(signupRoute).toBeDefined();
    expect(signupRoute?.data).toBeUndefined();

    const loadComponent = signupRoute?.loadComponent as
      | (() => Promise<unknown>)
      | undefined;
    expect(loadComponent).toBeTypeOf('function');
    expect(await loadComponent?.()).toHaveProperty('name', 'SignupComponent');
  });

  it('keeps the future recovery link on a valid route', () => {
    expect(findRoute('forgot-password')).toBeDefined();
  });

  it('provides valid placeholder routes for every login footer link', () => {
    for (const path of [
      'terms',
      'privacy',
      'community-guidelines',
      'help-contact',
    ]) {
      expect(findRoute(path), `missing footer destination: /${path}`).toBeDefined();
    }
  });

  it('leaves the future public presentation route unassigned', () => {
    expect(findRoute('explore')).toBeUndefined();
  });
});

describe('authenticated routing', () => {
  it('shares the same guarded shell across product routes', () => {
    const authenticated = routes.filter((route) => route.canActivate?.includes(authenticatedGuard));
    expect(authenticated).toHaveLength(1);
    const [shell] = authenticated;
    expect(shell.path).toBe('');
    expect(shell.canActivateChild).toContain(authenticatedGuard);
    expect(shell.children?.map((route) => route.path)).toEqual(expect.arrayContaining([
      'home', 'diary', 'lists/:listId', 'users/:username', 'content',
    ]));

    const content = shell.children?.find((route) => route.path === 'content');
    expect(content?.loadComponent).toBeTypeOf('function');
    expect(content?.children?.map((route) => route.path)).toEqual([
      'movie/:tmdbId',
      'series/:tmdbId/season/:seasonNumber/episode/:episodeNumber',
      'series/:tmdbId/season/:seasonNumber',
      'series/:tmdbId',
    ]);
  });

  it('keeps profile tab and list route parameters on their intended routes', () => {
    expect(findRoute('users/:username')?.children?.map((route) => route.path)).toEqual(expect.arrayContaining([
      'followers', 'following', 'episode-ratings-map/:seriesTmdbId',
    ]));
    expect(findRoute('lists/:listId')?.loadComponent).toBeTypeOf('function');
  });
});
