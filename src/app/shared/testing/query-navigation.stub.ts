import { convertToParamMap, Params } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { vi } from 'vitest';

export function createQueryNavigation(initial: Params = {}) {
  let values = initial;
  const queryParamMap = new BehaviorSubject(convertToParamMap(values));
  const navigate = vi.fn((_commands: unknown[], options: { queryParams?: Params }) => {
    values = { ...values, ...options.queryParams };
    queryParamMap.next(convertToParamMap(Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== null && value !== undefined),
    )));
    return Promise.resolve(true);
  });
  return { queryParamMap, navigate, navigateByUrl: vi.fn() };
}
