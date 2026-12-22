import { DOCUMENT } from '@angular/common';
import { AfterViewInit, Directive, ElementRef, HostListener, OnDestroy, inject, input, output } from '@angular/core';
import { ModalScrollLockService } from './modal-scroll-lock.service';

@Directive({ selector: '[appModalFocus]', standalone: true, host: { tabindex: '-1' } })
export class ModalFocusDirective implements AfterViewInit, OnDestroy {
  readonly modalReturnFocus = input<HTMLElement | null>(null);
  readonly modalShouldRestoreFocus = input<(() => boolean) | null>(null);
  readonly modalDismiss = output<void>();
  private static readonly stack: ModalFocusDirective[] = [];
  private readonly document = inject(DOCUMENT);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly releaseScrollLock = inject(ModalScrollLockService).acquire();
  private readonly opener = this.document.activeElement as HTMLElement | null;
  private destroyed = false;

  ngAfterViewInit(): void {
    ModalFocusDirective.stack.push(this);
    (this.controls()[0] ?? this.root).focus({ preventScroll: true });
  }

  @HostListener('document:keydown', ['$event'])
  handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || ModalFocusDirective.stack.at(-1) !== this) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); this.modalDismiss.emit();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = this.controls(); const first = controls[0]; const last = controls.at(-1);
    if (!first) { event.preventDefault(); this.root.focus(); }
    else if (!this.root.contains(this.document.activeElement)) {
      event.preventDefault(); (event.shiftKey ? last : first)?.focus();
    } else if (event.shiftKey && this.document.activeElement === first) {
      event.preventDefault(); last?.focus();
    } else if (!event.shiftKey && this.document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  }

  ngOnDestroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const index = ModalFocusDirective.stack.indexOf(this);
    if (index >= 0) ModalFocusDirective.stack.splice(index, 1);
    this.releaseScrollLock();
    if (this.modalShouldRestoreFocus()?.() === false) return;
    const returnTarget = this.modalReturnFocus() ?? this.opener;
    if (returnTarget?.isConnected !== false) returnTarget?.focus({ preventScroll: true });
  }

  private controls(): HTMLElement[] {
    const view = this.document.defaultView;
    return Array.from(this.root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]',
    )).filter((control) => {
      if (control.tabIndex < 0 || control.hidden
        || control.closest('[hidden], [inert], [aria-hidden="true"], :disabled')) return false;
      if (!view) return true;
      const style = view.getComputedStyle(control);
      return style.visibility !== 'hidden' && style.visibility !== 'collapse'
        && control.getClientRects().length > 0;
    });
  }
}
