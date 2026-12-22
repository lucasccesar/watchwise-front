import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ImportJob, ImportJobState } from '../../data-access/imports-api.service';
import { ImportProgressMonitorService, isImportSettingsRoute } from '../../data-access/import-progress-monitor.service';
import { importsMessages } from '../../i18n/imports.messages';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-import-progress-popup',
  standalone: true,
  templateUrl: './import-progress-popup.component.html',
  styleUrl: './import-progress-popup.component.css',
})
export class ImportProgressPopupComponent {
  private readonly monitor = inject(ImportProgressMonitorService);
  private readonly router = inject(Router);
  private readonly session = inject(AuthSessionService);
  private readonly routeUrl = signal(this.router.url);
  protected readonly copy = importsMessages['pt-BR'];
  protected readonly job = this.monitor.job;
  protected readonly visibleJob = computed(() => {
    const currentJob = this.job();
    return currentJob && this.session.user() && !isImportSettingsRoute(this.routeUrl()) ? currentJob : null;
  });
  protected readonly progressPercentage = computed(() => {
    const currentJob = this.visibleJob();
    if (!currentJob) return null;
    const progress = currentJob.progress;
    if (progress && progress.totalItems > 0) {
      return Math.min(100, Math.floor(this.progressProcessedItems(currentJob) / progress.totalItems * 100));
    }
    const resolution = currentJob.resolutionProgress;
    if (resolution?.phase === 'MATCHING' && resolution.totalItems > 0) {
      return Math.min(100, Math.floor(resolution.examinedItems / resolution.totalItems * 100));
    }
    return null;
  });

  constructor() {
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      takeUntilDestroyed(),
    ).subscribe(event => this.routeUrl.set(event.urlAfterRedirects));
  }

  protected stateLabel(state: ImportJobState): string {
    return this.copy.states[state].label;
  }

  protected stateDescription(state: ImportJobState): string {
    return this.copy.states[state].description;
  }

  protected progressText(job: ImportJob): string {
    if (job.progress?.totalItems && job.progress.totalItems > 0) {
      return `${this.progressProcessedItems(job)} / ${job.progress.totalItems} ${this.copy.progress.processed}`;
    }
    if (job.resolutionProgress?.phase === 'MATCHING' && job.resolutionProgress.totalItems > 0) {
      return `${job.resolutionProgress.examinedItems} / ${job.resolutionProgress.totalItems} ${this.copy.resolutionProgress.examined}`;
    }
    return this.copy.global.waiting;
  }

  protected isTerminal(job: ImportJob): boolean {
    return this.monitor.isTerminal(job.state);
  }

  protected openSettings(): void {
    void this.router.navigate(['/settings'], { fragment: 'settings-imports' });
  }

  protected dismiss(): void {
    this.monitor.dismissTerminal();
  }

  private progressProcessedItems(job: ImportJob): number {
    const progress = job.progress;
    return progress ? Math.max(progress.processedItems, progress.stagedItems ?? 0) : 0;
  }
}
