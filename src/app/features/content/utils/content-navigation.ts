export function localContentReturnUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    && !value.includes('\\') && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
}

export function hasOpenPopover(document: Document): boolean {
  if (document.defaultView?.CSS?.supports('selector(:popover-open)') === false) return false;
  return document.querySelector(':popover-open') !== null;
}
