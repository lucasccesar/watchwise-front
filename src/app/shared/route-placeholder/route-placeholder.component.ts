import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { authMessages } from '../i18n/catalogs/auth.messages';

type RouteMessageKey = keyof typeof authMessages['routes'];

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  selector: 'app-route-placeholder',
  standalone: true,
  styleUrl: './route-placeholder.component.css',
  templateUrl: './route-placeholder.component.html',
})
export class RoutePlaceholderComponent {
  private readonly route = inject(ActivatedRoute);
  protected readonly copy = authMessages.routes;
  protected readonly title = this.copy[
    this.route.snapshot.data['titleKey'] as RouteMessageKey
  ];
  protected readonly message = this.copy[
    this.route.snapshot.data['messageKey'] as RouteMessageKey
  ];
}
