import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter, finalize } from 'rxjs';
import { AuthSessionService } from '../core/session/session.service';
import { SessionLifecycleService } from '../core/session/session-lifecycle.service';
import { AppShellStateService } from '../core/ui/app-shell-state.service';
import { AuthApiService } from '../features/auth/data-access/auth-api.service';
import { ImportProgressMonitorService } from '../features/imports/data-access/import-progress-monitor.service';
import { HeaderSearchComponent } from '../features/search-content/components/header-search/header-search.component';
import { HomeFooterComponent } from '../shared/components/home-footer/home-footer.component';
import { homeMessages } from '../shared/i18n/catalogs/home.messages';
import { ToastNotificationsService } from '../shared/components/toast-notifications/toast-notifications.service';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HeaderSearchComponent, HomeFooterComponent, RouterLink, RouterLinkActive, RouterOutlet],
  selector: 'app-authenticated-layout',
  standalone: true,
  templateUrl: './authenticated-layout.component.html',
  styleUrl: './authenticated-layout.component.css',
})
export class AuthenticatedLayoutComponent {
  protected readonly copy = homeMessages;
  protected readonly isMenuOpen = signal(false);
  protected readonly isAccountMenuOpen = signal(false);
  protected readonly isSigningOut = signal(false);
  protected readonly shellState = inject(AppShellStateService);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly sessionLifecycle = inject(SessionLifecycleService);

  protected get currentViewer() {
    return this.shellState.viewer() ?? this.session.user();
  }

  protected followingCount(): number {
    return this.shellState.viewer()?.followingCount ?? 0;
  }

  protected followerCount(): number {
    return this.shellState.viewer()?.followerCount ?? 0;
  }

  protected viewerRoute(...segments: string[]): string[] {
    const username = this.currentViewer?.username;
    return username
      ? ['/users', username, ...segments]
      : ['/home'];
  }

  protected isNotificationsRoute(): boolean {
    return this.router.lastSuccessfulNavigation()?.finalUrl?.root.children['primary']?.segments[0]?.path
      === 'notifications';
  }

  constructor(
    private readonly authApi: AuthApiService,
    private readonly session: AuthSessionService,
    private readonly router: Router,
  ) {
    inject(ImportProgressMonitorService).start();
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      takeUntilDestroyed(),
    ).subscribe(() => this.closeMenusForSearch());
  }

  protected toggleMenu(): void {
    this.closeAccountMenu();
    this.isMenuOpen.update((open) => !open);
  }

  protected closeMenu(): void {
    this.isMenuOpen.set(false);
  }

  protected closeMenusForSearch(): void {
    this.closeMenu();
    this.closeAccountMenu();
  }

  protected toggleAccountMenu(): void {
    this.closeMenu();
    if (this.isAccountMenuOpen()) {
      this.closeAccountMenu();
    } else {
      this.isAccountMenuOpen.set(true);
    }
  }

  protected closeAccountMenu(): void {
    this.isAccountMenuOpen.set(false);
  }

  protected signOut(): void {
    if (this.isSigningOut()) {
      return;
    }

    this.isSigningOut.set(true);
    this.session.beginSignOut();
    this.authApi
      .logout()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.session.endSignOut();
          this.isSigningOut.set(false);
        }),
      )
      .subscribe({
        next: () => {
          this.closeAccountMenu();
          this.sessionLifecycle.clearAll({ navigateToLogin: true });
        },
        error: () => this.toasts.error(this.copy.signOutError),
      });
  }

  @HostListener('document:keydown.escape')
  protected closeMenusOnEscape(): void {
    this.closeMenu();
    this.closeAccountMenu();
  }
}
