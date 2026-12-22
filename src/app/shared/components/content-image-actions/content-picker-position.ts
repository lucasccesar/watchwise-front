export function contentPickerRightOffset(poster: HTMLElement, trigger: HTMLElement): number {
  const margin = 12;
  const viewportWidth = trigger.ownerDocument.documentElement.clientWidth;
  const width = Math.min(264, viewportWidth - 2 * margin);
  const posterRight = poster.getBoundingClientRect().right;
  const anchorRight = trigger.getBoundingClientRect().right;
  const pickerRight = Math.max(margin + width, Math.min(anchorRight, viewportWidth - margin));
  return posterRight - pickerRight;
}
