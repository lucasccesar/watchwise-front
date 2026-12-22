import type { Router } from '@angular/router';

export function contentNavigationState(router: Router, document: Document): Record<string, unknown> | undefined {
  const navigation = router.getCurrentNavigation();
  return navigation
    ? navigation.extras.state
    : document.defaultView?.history.state as Record<string, unknown> | undefined;
}

export function localContentReturnUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    && !value.includes('\\') && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
}

export function hasOpenPopover(document: Document): boolean {
  if (document.defaultView?.CSS?.supports('selector(:popover-open)') === false) return false;
  try {
    return document.querySelector(':popover-open') !== null;
  } catch {
    return false;
  }
}
