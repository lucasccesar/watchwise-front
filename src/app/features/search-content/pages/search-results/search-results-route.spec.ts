import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { routes } from '../../../../app.routes';
import { authenticatedGuard } from '../../../../core/session/authenticated.guard';

describe('Rota da página de resultados de busca', () => {
  it('está disponível no layout autenticado antes do fallback', () => {
    const index = routes.findIndex((route) => route.path === 'search');
    const fallbackIndex = routes.findIndex((route) => route.path === '**');

    expect(index, 'a rota /search precisa existir').toBeGreaterThanOrEqual(0);
    expect(index).toBeLessThan(fallbackIndex);
    expect(routes[index].canActivate).toContain(authenticatedGuard);
    expect(routes[index].children?.[0]?.loadComponent).toBeTypeOf('function');
  });
});
