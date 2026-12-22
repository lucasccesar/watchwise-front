import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { HomeFooterComponent } from '../shared/components/home-footer/home-footer.component';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HomeFooterComponent, RouterLink, RouterLinkActive, RouterOutlet],
  selector: 'app-public-layout',
  standalone: true,
  styleUrl: './public-layout.component.css',
  templateUrl: './public-layout.component.html',
})
export class PublicLayoutComponent {
  private readonly router = inject(Router);
  private readonly path = computed(() =>
    (this.router.lastSuccessfulNavigation()?.finalUrl?.toString() ?? this.router.url).split(/[?#]/, 1)[0],
  );

  protected isLegalRoute(): boolean {
    return ['/terms', '/privacy', '/community-guidelines'].includes(this.path());
  }

  protected isHelpRoute(): boolean {
    return this.path() === '/help-contact';
  }

  protected isNotFoundRoute(): boolean {
    const path = this.path();
    return !['/', '/login', '/register', '/forgot-password', '/terms', '/privacy', '/community-guidelines', '/help-contact'].includes(path);
  }

  protected legalTitle(): string {
    const path = this.path();
    if (path === '/terms') return 'Termos de Uso';
    if (path === '/privacy') return 'Privacidade';
    return 'Diretrizes da comunidade';
  }
}
