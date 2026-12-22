import { ActivatedRoute, Params, Router } from '@angular/router';

export function readViewPage(value: string | null): number {
  if (value === null || !/^[1-9]\d*$/.test(value)) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page <= 2_147_483_647 ? page : 1;
}

export function readViewOption<T extends string>(
  value: string | null, allowed: readonly T[], fallback: T,
): T;
export function readViewOption<T extends string>(value: string | null, allowed: readonly T[]): T | null;
export function readViewOption<T extends string>(
  value: string | null, allowed: readonly T[], fallback: T | null = null,
): T | null {
  return allowed.find((option) => option === value) ?? fallback;
}

export function writeViewQuery(
  router: Router, route: ActivatedRoute, params: Params, replaceUrl: boolean,
): Promise<boolean> {
  return router.navigate([], { relativeTo: route, queryParams: params, queryParamsHandling: 'merge', replaceUrl });
}
