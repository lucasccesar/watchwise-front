import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';

@Component({
  selector: 'ol[appListOrderLayout]',
  template: '<ng-content />',
  styleUrl: './list-order-layout.component.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListOrderLayoutComponent {}
