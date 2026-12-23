import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { DialogBackdropComponent } from '../../../../shared/components/dialog-backdrop/dialog-backdrop.component';
import { FeedSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/feed-skeleton.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { AuthApiService } from '../../../auth/data-access/auth-api.service';
import { AuthSessionService, SessionUser } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { SettingsImportComponent } from '../../../imports/components/settings-import/settings-import.component';
import { importsMessages } from '../../../imports/i18n/imports.messages';
import {
  FollowRequestUser,
  NotificationsApiService,
} from '../../../notifications/data-access/notifications-api.service';
import {
  BlockedUserRecord,
  SettingsForm,
  SettingsView,
  SettingsApiService,
  UpdateUserSettingsRequest,
  UserSettingsUpdate,
} from '../../data-access/settings-api.service';
import { settingsMessages } from '../../../../shared/i18n/catalogs/settings.messages';
import { safeCssUrl } from '../../../../shared/utils/safe-css-url';

type SettingsSection = 'profile' | 'privacy' | 'imports' | 'content' | 'account';
type SettingsDialog = 'delete' | 'all-sessions' | null;
type ConnectionLoadState = 'loading' | 'ready' | 'error';
type FollowRequestDecision = 'accepted' | 'rejected';

const importCopy = importsMessages['pt-BR'];
const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });
const MAX_PREVIEW_IMAGE_BYTES = 5 * 1024 * 1024;

const SETTINGS_SECTIONS: Array<{ id: SettingsSection; title: string; subtitle: string }> = [
  { id: 'profile', title: settingsMessages.profileTitle, subtitle: settingsMessages.profileSubtitle },
  { id: 'privacy', title: settingsMessages.privacyTitle, subtitle: settingsMessages.privacySubtitle },
  { id: 'imports', title: importCopy.settingsTitle, subtitle: importCopy.settingsSubtitle },
  { id: 'content', title: settingsMessages.contentTitle, subtitle: settingsMessages.contentSubtitle },
  { id: 'account', title: settingsMessages.accountTitle, subtitle: settingsMessages.accountSubtitle },
];

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-settings',
  standalone: true,
  imports: [DialogBackdropComponent, ModalFocusDirective, RouterLink, FeedSkeletonComponent, SettingsImportComponent],
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.css', './settings-responsive.css'],
})
export class SettingsComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly session = inject(AuthSessionService);
  private readonly sessionLifecycle = inject(SessionLifecycleService);
  private readonly authApi = inject(AuthApiService);
  private readonly notificationsApi = inject(NotificationsApiService);
  private readonly settingsApi = inject(SettingsApiService);
  private readonly toasts = inject(ToastNotificationsService);

  protected readonly sections = SETTINGS_SECTIONS;
  protected readonly importCopy = importCopy;
  protected readonly copy = settingsMessages;
  protected readonly activeSection = signal<SettingsSection | null>(null);
  protected activeSectionTitle(): string {
    const section = this.activeSection();
    return SETTINGS_SECTIONS.find((item) => item.id === section)?.title ?? this.copy.title;
  }
  protected readonly user = this.session.user;
  protected readonly displayName = signal('');
  protected readonly username = signal('');
  protected readonly bio = signal('');
  protected readonly profilePhoto = signal<string | null>(null);
  protected readonly bannerImage = signal<string | null>(null);
  protected readonly bannerBackgroundImage = computed(() => {
    const background = safeCssUrl(this.bannerImage());
    return background ? `linear-gradient(180deg, transparent, rgba(10, 12, 17, .84)), ${background}` : null;
  });
  protected readonly settingsLoaded = signal(false);
  protected readonly removeBannerRequested = signal(false);
  protected readonly visibility = signal<'PUBLIC' | 'PRIVATE'>('PRIVATE');
  protected readonly language = signal('pt-BR');
  protected readonly region = signal('BR');
  protected readonly newEmail = signal('');
  protected readonly emailCurrentPassword = signal('');
  protected readonly passwordCurrentPassword = signal('');
  protected readonly newPassword = signal('');
  protected readonly confirmPassword = signal('');
  protected readonly deleteAccountPassword = signal('');
  protected readonly dialog = signal<SettingsDialog>(null);
  protected readonly busy = signal(false);
  protected readonly followRequests = signal<FollowRequestUser[]>([]);
  protected readonly followRequestCount = signal(0);
  protected readonly followRequestsStatus = signal<ConnectionLoadState>('loading');
  protected readonly followRequestsHasNext = signal(false);
  protected readonly followRequestsPage = signal(1);
  protected readonly loadingMoreFollowRequests = signal(false);
  protected readonly followRequestActionId = signal<string | null>(null);
  protected readonly followRequestsError = signal('');
  protected readonly blockedUsers = signal<BlockedUserRecord[]>([]);
  protected readonly blockedUserCount = signal(0);
  protected readonly blockedUsersStatus = signal<ConnectionLoadState>('loading');
  protected readonly blockedUsersHasNext = signal(false);
  protected readonly blockedUsersPage = signal(1);
  protected readonly loadingMoreBlockedUsers = signal(false);
  protected readonly blockedUserActionId = signal<string | null>(null);
  protected readonly blockedUsersError = signal('');
  protected readonly settingsBaseline = signal<SettingsForm | null>(null);
  protected readonly isProfileDirty = computed(() => {
    const baseline = this.settingsBaseline();
    if (!baseline) return false;
    return this.displayName().trim() !== (baseline.profile.name ?? '') ||
      this.username().trim() !== baseline.profile.username ||
      this.bio() !== (baseline.profile.description ?? '') ||
      this.profilePhoto() !== baseline.profile.profilePicture ||
      this.bannerImage() !== baseline.profile.banner ||
      this.removeBannerRequested();
  });
  protected readonly isVisibilityDirty = computed(() => {
    const baseline = this.settingsBaseline();
    return !!baseline && (this.visibility() === 'PUBLIC') !== (baseline.profile.isProfilePublic ?? false);
  });
  protected readonly isPreferencesDirty = computed(() => {
    const baseline = this.settingsBaseline();
    return !!baseline && (
      this.language() !== (baseline.contentPreferences.preferredLanguage ?? 'pt-BR') ||
      this.region() !== (baseline.contentPreferences.preferredRegion ?? 'BR')
    );
  });

  constructor() {
    inject(ActivatedRoute).fragment.pipe(takeUntilDestroyed()).subscribe(fragment => {
      if (fragment === 'settings-imports') this.activeSection.set('imports');
    });
    this.session.ensureUser().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((user) => {
      if (!user) return;
      this.displayName.set(user.name ?? '');
      this.username.set(user.username);
      this.profilePhoto.set(user.profilePicture ?? null);
      this.bannerImage.set(user.banner ?? null);
      this.visibility.set(user.isProfilePublic ? 'PUBLIC' : 'PRIVATE');
      this.language.set(user.preferredLanguage ?? 'pt-BR');
      this.region.set(user.preferredRegion ?? 'BR');
      this.loadSettings();
    });
  }

  protected retryFollowRequests(): void {
    this.loadFollowRequests();
  }

  protected loadMoreFollowRequests(): void {
    if (!this.followRequestsHasNext() || this.loadingMoreFollowRequests() || this.followRequestActionId()) return;
    const page = this.followRequestsPage() + 1;
    this.loadingMoreFollowRequests.set(true);
    this.notificationsApi.getFollowRequests(page, 20).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.followRequests.update((current) => page === 1 ? result.content : [...current, ...result.content.filter((user) => !current.some((item) => item.id === user.id))]);
        this.followRequestCount.set(result.totalElements);
        this.followRequestsPage.set(result.page);
        this.followRequestsHasNext.set(result.hasNext);
        this.loadingMoreFollowRequests.set(false);
      },
      error: () => {
        this.loadingMoreFollowRequests.set(false);
        this.toasts.error(this.copy.loadMoreRequestsError);
      },
    });
  }

  protected decideFollowRequest(request: FollowRequestUser, decision: FollowRequestDecision): void {
    if (this.followRequestActionId() || this.loadingMoreFollowRequests()) return;
    this.followRequestActionId.set(request.id);
    this.followRequestsError.set('');
    const action = decision === 'accepted'
      ? this.notificationsApi.acceptFollowRequest(request.id)
      : this.notificationsApi.rejectFollowRequest(request.id);
    action.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.followRequests.update((current) => current.filter((user) => user.id !== request.id));
        this.followRequestCount.update((count) => Math.max(0, count - 1));
        this.followRequestActionId.set(null);
        this.toasts.success(decision === 'accepted' ? this.copy.requestAccepted : this.copy.requestRejected);
      },
      error: () => {
        this.followRequestActionId.set(null);
        this.toasts.error(this.copy.updateRequestError);
      },
    });
  }

  protected retryBlockedUsers(): void {
    this.loadBlockedUsers();
  }

  protected loadMoreBlockedUsers(): void {
    if (!this.blockedUsersHasNext() || this.loadingMoreBlockedUsers() || this.blockedUserActionId()) return;
    const page = this.blockedUsersPage() + 1;
    this.loadingMoreBlockedUsers.set(true);
    this.settingsApi.getBlockedUsers(page, 20).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.blockedUsers.update((current) => page === 1 ? result.content : [...current, ...result.content.filter((item) => !current.some((entry) => entry.user.id === item.user.id))]);
        this.blockedUserCount.set(result.totalElements);
        this.blockedUsersPage.set(result.page);
        this.blockedUsersHasNext.set(result.hasNext);
        this.loadingMoreBlockedUsers.set(false);
      },
      error: () => {
        this.loadingMoreBlockedUsers.set(false);
        this.toasts.error(this.copy.loadMoreBlockedError);
      },
    });
  }

  protected unblockUser(record: BlockedUserRecord): void {
    if (this.blockedUserActionId() || this.loadingMoreBlockedUsers()) return;
    this.blockedUserActionId.set(record.user.id);
    this.blockedUsersError.set('');
    this.settingsApi.unblockUser(record.user.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.blockedUsers.update((current) => current.filter((item) => item.user.id !== record.user.id));
        this.blockedUserCount.update((count) => Math.max(0, count - 1));
        this.blockedUserActionId.set(null);
        this.toasts.success(this.copy.userUnblocked);
      },
      error: () => {
        this.blockedUserActionId.set(null);
        this.toasts.error(this.copy.unblockError);
      },
    });
  }

  protected connectionName(name: string | null, username: string): string {
    return name?.trim() || username;
  }

  protected requestDate(value: string | null): string {
    if (!value) return this.copy.dateUnavailable;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return this.copy.dateUnavailable;
    const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
    if (minutes < 60) return this.copy.minutesAgo.replace('{count}', String(Math.max(1, minutes)));
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return this.copy.hoursAgo.replace('{count}', String(hours));
    const days = Math.floor(hours / 24);
    if (days === 1) return this.copy.yesterday;
    if (days < 7) return this.copy.daysAgo.replace('{count}', String(days));
    return this.copy.onDate.replace('{date}', SHORT_DATE_FORMATTER.format(date));
  }

  protected openSection(section: SettingsSection): void {
    this.activeSection.set(section);
    if (window.matchMedia('(max-width: 760px)').matches) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    document.getElementById(`settings-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected closeMobileSection(): void {
    this.activeSection.set(null);
  }

  protected onPhotoSelected(event: Event, target: 'profile' | 'banner'): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.showUnavailable(this.copy.imageType);
      return;
    }
    if (file.size > MAX_PREVIEW_IMAGE_BYTES) {
      this.showUnavailable(this.copy.imageTooLarge);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : null;
      if (target === 'profile') this.profilePhoto.set(url);
      else {
        this.bannerImage.set(url);
        this.removeBannerRequested.set(false);
      }
      this.toasts.warning(this.copy.previewOnly);
    };
    reader.readAsDataURL(file);
  }

  protected removeBanner(): void {
    this.bannerImage.set(null);
    this.removeBannerRequested.set(!!this.settingsBaseline()?.profile.banner);
  }

  protected saveProfile(): void {
    if (this.busy() || !this.settingsLoaded()) return;
    const baseline = this.settingsBaseline();
    if (!baseline) return;
    const name = this.displayName().trim();
    const username = this.username().trim();
    if (!name) return this.showUnavailable(this.copy.nameRequired);
    if (!/^[A-Za-z0-9._]{3,30}$/.test(username)) {
      return this.showUnavailable(this.copy.usernameInvalid);
    }

    const patch: UpdateUserSettingsRequest = {};
    if (name !== (baseline.profile.name ?? '')) patch.name = name;
    if (username !== baseline.profile.username) patch.username = username;
    if (this.bio() !== (baseline.profile.description ?? '')) patch.description = this.bio();
    const hasPatch = Object.keys(patch).length > 0;
    const removeBanner = this.removeBannerRequested();
    const photoDraft = this.profilePhoto();
    const bannerDraft = this.bannerImage();
    const hasLocalOnlyMedia = photoDraft !== baseline.profile.profilePicture ||
      (!removeBanner && bannerDraft !== baseline.profile.banner);

    if (!hasPatch && !removeBanner) {
      if (hasLocalOnlyMedia) {
        this.showUnavailable(this.copy.photoNotUploaded);
      }
      return;
    }

    this.busy.set(true);
    const finish = (message: string, kind: 'success' | 'error' = 'success'): void => {
      if (hasLocalOnlyMedia) {
        this.profilePhoto.set(photoDraft);
        if (!removeBanner) this.bannerImage.set(bannerDraft);
      }
      this.busy.set(false);
      const fullMessage = hasLocalOnlyMedia && kind === 'success'
        ? `${message} ${this.copy.imageRemainsPreview}`
        : message;
      if (kind === 'success') this.toasts.success(fullMessage);
      else this.toasts.error(fullMessage);
    };
    const removeBannerAfterPatch = (): void => {
      if (!removeBanner) {
        finish(this.copy.profileUpdated);
        return;
      }
      this.settingsApi.removeBanner().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => {
          this.markBannerRemoved();
          finish(this.copy.profileUpdatedBannerRemoved);
        },
        error: (error: unknown) => finish(this.errorMessage(error, this.copy.removeBannerError), 'error'),
      });
    };

    if (!hasPatch) {
      removeBannerAfterPatch();
      return;
    }
    this.settingsApi.updateUser(patch).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (updated) => {
        this.applyUpdatedUser(updated);
        this.displayName.set(updated.name ?? '');
        this.username.set(updated.username);
        this.bio.set(updated.description ?? '');
        if (!hasLocalOnlyMedia) this.profilePhoto.set(updated.profilePicture);
        if (!hasLocalOnlyMedia && !removeBanner) this.bannerImage.set(updated.banner);
        removeBannerAfterPatch();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.showUnavailable(this.errorMessage(error, this.copy.saveProfileError), 'error');
      },
    });
  }

  protected saveVisibility(): void {
    if (this.busy() || !this.isVisibilityDirty()) return;
    const isProfilePublic = this.visibility() === 'PUBLIC';
    this.submitUserPatch({ isProfilePublic }, this.copy.visibilityUpdated, (updated) => {
      this.visibility.set(updated.isProfilePublic ? 'PUBLIC' : 'PRIVATE');
      this.loadFollowRequests();
    });
  }

  protected savePreferences(): void {
    if (this.busy() || !this.isPreferencesDirty()) return;
    this.submitUserPatch({ preferredLanguage: this.language(), preferredRegion: this.region() }, this.copy.preferencesUpdated, (updated) => {
      this.language.set(updated.preferredLanguage ?? this.language());
      this.region.set(updated.preferredRegion ?? this.region());
    });
  }

  protected updateEmail(): void {
    if (this.busy()) return;
    const email = this.newEmail().trim().toLowerCase();
    const currentPassword = this.emailCurrentPassword();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return this.showUnavailable(this.copy.emailInvalid);
    }
    if (!currentPassword) return this.showUnavailable(this.copy.emailPasswordRequired);
    if (email === (this.user()?.email ?? '').toLowerCase()) {
      return this.showUnavailable(this.copy.emailUnchanged);
    }
    this.submitUserPatch({ email, currentPassword }, this.copy.emailLinkSent, () => {
      this.newEmail.set('');
      this.emailCurrentPassword.set('');
    });
  }

  protected updatePassword(): void {
    if (this.busy()) return;
    const currentPassword = this.passwordCurrentPassword();
    const password = this.newPassword();
    if (!currentPassword) return this.showUnavailable(this.copy.passwordRequired);
    if (password.length < 8 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      return this.showUnavailable(this.copy.passwordInvalid);
    }
    if (new TextEncoder().encode(password).byteLength > 72) {
      return this.showUnavailable(this.copy.passwordTooLong);
    }
    if (password !== this.confirmPassword()) return this.showUnavailable(this.copy.passwordMismatch);
    this.busy.set(true);
    this.settingsApi.updateUser({ password, currentPassword }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.sessionLifecycle.clearAll({ navigateToLogin: true });
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.showUnavailable(this.errorMessage(error, this.copy.updatePasswordError), 'error');
      },
    });
  }

  protected resetProfile(): void {
    const baseline = this.settingsBaseline();
    if (!baseline) return;
    this.displayName.set(baseline.profile.name ?? '');
    this.username.set(baseline.profile.username);
    this.bio.set(baseline.profile.description ?? '');
    this.profilePhoto.set(baseline.profile.profilePicture);
    this.bannerImage.set(baseline.profile.banner);
    this.removeBannerRequested.set(false);
  }

  protected logoutHere(): void {
    this.signOut(false);
  }

  protected logoutAllSessions(): void {
    this.signOut(true);
  }

  private signOut(allSessions: boolean): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.session.beginSignOut();
    const request = allSessions ? this.authApi.logoutAll() : this.authApi.logout();
    const clearSession = () => {
      if (allSessions) this.closeDialog();
      this.sessionLifecycle.clearAll({ navigateToLogin: true });
    };
    request.pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => {
        this.session.endSignOut();
        this.busy.set(false);
      }),
    ).subscribe({
      next: clearSession,
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status === 401) {
          clearSession();
          return;
        }
        this.toasts.error(this.copy.signOutError);
      },
    });
  }

  protected openDialog(dialog: Exclude<SettingsDialog, null>): void {
    this.deleteAccountPassword.set('');
    this.dialog.set(dialog);
  }

  protected closeDialog(): void {
    this.deleteAccountPassword.set('');
    this.dialog.set(null);
  }

  protected deleteAccount(): void {
    if (this.busy()) return;
    const password = this.deleteAccountPassword();
    if (!password) return this.showUnavailable(this.copy.deletePasswordRequired);
    this.busy.set(true);
    this.settingsApi.deleteAccount(password).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.closeDialog();
        this.sessionLifecycle.clearAll({ navigateToLogin: true });
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.showUnavailable(this.errorMessage(error, this.copy.deleteAccountError), 'error');
      },
    });
  }

  protected showUnavailable(message: string = this.copy.operationUnavailable, type: 'warning' | 'error' = 'warning'): void {
    if (type === 'error') this.toasts.error(message);
    else this.toasts.warning(message);
  }

  private loadFollowRequests(): void {
    this.followRequestsStatus.set('loading');
    this.followRequestsError.set('');
    this.notificationsApi.getFollowRequests(1, 20).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.followRequests.set(result.content);
        this.followRequestCount.set(result.totalElements);
        this.followRequestsPage.set(result.page);
        this.followRequestsHasNext.set(result.hasNext);
        this.followRequestsStatus.set('ready');
      },
      error: () => {
        this.followRequestsStatus.set('error');
        this.followRequestsError.set(this.copy.loadRequestsError);
      },
    });
  }

  private loadSettings(): void {
    this.settingsApi.getSettings().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (settings) => this.applySettings(settings),
      error: () => {
        this.followRequestsStatus.set('error');
        this.followRequestsError.set(this.copy.loadRequestsError);
        this.blockedUsersStatus.set('error');
        this.blockedUsersError.set(this.copy.loadBlockedError);
        this.showUnavailable(this.copy.loadSettingsError, 'error');
      },
    });
  }

  private applySettings(settings: SettingsView): void {
    this.settingsBaseline.set(settings);
    this.settingsLoaded.set(true);
    this.displayName.set(settings.profile.name ?? '');
    this.username.set(settings.profile.username);
    this.bio.set(settings.profile.description ?? '');
    this.profilePhoto.set(settings.profile.profilePicture);
    this.bannerImage.set(settings.profile.banner);
    this.removeBannerRequested.set(false);
    this.visibility.set(settings.profile.isProfilePublic ? 'PUBLIC' : 'PRIVATE');
    this.language.set(settings.contentPreferences.preferredLanguage ?? 'pt-BR');
    this.region.set(settings.contentPreferences.preferredRegion ?? 'BR');
    const current = this.user();
    const sessionUser: SessionUser = {
      id: settings.profile.id,
      username: settings.profile.username,
      email: settings.account.email,
      name: settings.profile.name ?? undefined,
      description: settings.profile.description,
      profilePicture: settings.profile.profilePicture,
      banner: settings.profile.banner,
      isProfilePublic: settings.profile.isProfilePublic,
      preferredLanguage: settings.contentPreferences.preferredLanguage,
      preferredRegion: settings.contentPreferences.preferredRegion,
    };
    this.session.updateUser({ ...current, ...sessionUser });

    const privacy = settings.privacy;
    this.followRequests.set(privacy.pendingFollowRequests.map(item => ({
      ...item, description: null, isProfilePublic: null, createdAt: item.createdAt ?? null,
    })));
    this.followRequestCount.set(privacy.pendingFollowRequestsCount);
    this.followRequestsPage.set(0);
    this.followRequestsHasNext.set(privacy.pendingFollowRequestsCount > privacy.pendingFollowRequests.length);
    this.followRequestsStatus.set('ready');

    this.blockedUsers.set(privacy.blockedUsers.map(item => ({
      user: { ...item, description: null, isProfilePublic: null, createdAt: null },
      createdAt: item.createdAt ?? '',
    })));
    this.blockedUserCount.set(privacy.blockedUsersCount);
    this.blockedUsersPage.set(0);
    this.blockedUsersHasNext.set(privacy.blockedUsersCount > privacy.blockedUsers.length);
    this.blockedUsersStatus.set('ready');
  }

  private applyUpdatedUser(updated: UserSettingsUpdate): void {
    const baseline = this.settingsBaseline();
    if (baseline) {
      this.settingsBaseline.set({
        ...baseline,
        profile: {
          ...baseline.profile,
          id: updated.id,
          username: updated.username,
          name: updated.name,
          description: updated.description,
          profilePicture: updated.profilePicture,
          banner: updated.banner,
          isProfilePublic: updated.isProfilePublic,
        },
        contentPreferences: {
          preferredLanguage: updated.preferredLanguage,
          preferredRegion: updated.preferredRegion,
        },
        account: { email: updated.email },
      });
    }
    const current = this.user();
    this.session.updateUser({
      ...current,
      id: updated.id,
      username: updated.username,
      email: updated.email,
      name: updated.name ?? undefined,
      description: updated.description,
      profilePicture: updated.profilePicture,
      banner: updated.banner,
      isProfilePublic: updated.isProfilePublic,
      preferredLanguage: updated.preferredLanguage,
      preferredRegion: updated.preferredRegion,
    });
  }

  private markBannerRemoved(): void {
    this.bannerImage.set(null);
    this.removeBannerRequested.set(false);
    const baseline = this.settingsBaseline();
    if (baseline) {
      this.settingsBaseline.set({ ...baseline, profile: { ...baseline.profile, banner: null } });
    }
    const current = this.user();
    if (current) this.session.updateUser({ ...current, banner: null });
  }

  private submitUserPatch(
    patch: UpdateUserSettingsRequest,
    successMessage: string,
    afterSuccess?: (updated: UserSettingsUpdate) => void,
  ): void {
    this.busy.set(true);
    this.settingsApi.updateUser(patch).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (updated) => {
        this.applyUpdatedUser(updated);
        afterSuccess?.(updated);
        this.busy.set(false);
        this.toasts.success(successMessage);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.showUnavailable(this.errorMessage(error, this.copy.saveSettingsError), 'error');
      },
    });
  }

  private errorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 401) return this.copy.passwordOrSessionInvalid;
    if (error.status === 409) return this.copy.usernameOrEmailInUse;
    if (error.status === 400) return this.copy.invalidSettings;
    if (error.status === 0 || error.status >= 500) return this.copy.apiUnavailable;
    return fallback;
  }

  private loadBlockedUsers(): void {
    this.blockedUsersStatus.set('loading');
    this.blockedUsersError.set('');
    this.settingsApi.getBlockedUsers(1, 20).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.blockedUsers.set(result.content);
        this.blockedUserCount.set(result.totalElements);
        this.blockedUsersPage.set(result.page);
        this.blockedUsersHasNext.set(result.hasNext);
        this.blockedUsersStatus.set('ready');
      },
      error: () => {
        this.blockedUsersStatus.set('error');
        this.blockedUsersError.set(this.copy.loadBlockedError);
      },
    });
  }
}
