import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { PRESERVE_SESSION_ON_RETRY_UNAUTHORIZED } from '../../../core/session/auth-session.interceptor';

export interface BlockedUserPreview {
  id: string;
  username: string;
  name: string | null;
  profilePicture: string | null;
  description: string | null;
  isProfilePublic: boolean | null;
  createdAt: string | null;
}

export interface BlockedUserRecord {
  user: BlockedUserPreview;
  createdAt: string;
}

export interface SettingsPage<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

export interface SettingsConnectionPreview {
  createdAt?: string | null;
  id: string;
  username: string;
  name: string | null;
  profilePicture: string | null;
}

export interface SettingsForm {
  profile: {
    id: string;
    username: string;
    name: string | null;
    description: string | null;
    profilePicture: string | null;
    banner: string | null;
    isProfilePublic: boolean | null;
  };
  contentPreferences: {
    preferredLanguage: string | null;
    preferredRegion: string | null;
  };
  account: { email: string };
}

export interface SettingsView extends SettingsForm {
  privacy: {
    followersCount: number;
    followingCount: number;
    pendingFollowRequestsCount: number;
    pendingFollowRequests: SettingsConnectionPreview[];
    blockedUsersCount: number;
    blockedUsers: SettingsConnectionPreview[];
  };
}

export interface UserSettingsUpdate {
  id: string;
  username: string;
  name: string | null;
  email: string;
  description: string | null;
  profilePicture: string | null;
  isProfilePublic: boolean | null;
  banner: string | null;
  preferredLanguage: string | null;
  preferredRegion: string | null;
}

export interface UpdateUserSettingsRequest {
  username?: string;
  name?: string;
  email?: string;
  password?: string;
  description?: string;
  profilePicture?: string;
  isProfilePublic?: boolean;
  currentPassword?: string;
  banner?: string;
  preferredLanguage?: string;
  preferredRegion?: string;
}

@Injectable({ providedIn: 'root' })
export class SettingsApiService {
  constructor(private readonly http: HttpClient) {}

  getSettings(): Observable<SettingsView> {
    return this.http.get<SettingsView>('/api/v1/users/me/settings');
  }

  getSettingsForm(): Observable<SettingsForm> {
    return this.http.get<SettingsForm>('/api/v1/users/me/settings/form');
  }

  updateUser(settings: UpdateUserSettingsRequest): Observable<UserSettingsUpdate> {
    const context = typeof settings.currentPassword === 'string'
      ? new HttpContext().set(PRESERVE_SESSION_ON_RETRY_UNAUTHORIZED, true)
      : undefined;
    return this.http.patch<UserSettingsUpdate>('/api/v1/users/me', settings, { context });
  }

  removeBanner(): Observable<void> {
    return this.http.delete<void>('/api/v1/users/me/banner');
  }

  deleteAccount(password: string): Observable<void> {
    return this.http.delete<void>('/api/v1/users/me', {
      body: { password },
      context: new HttpContext().set(PRESERVE_SESSION_ON_RETRY_UNAUTHORIZED, true),
    });
  }

  getBlockedUsers(page = 1, size = 20): Observable<SettingsPage<BlockedUserRecord>> {
    const params = new HttpParams().set('page', page).set('size', size);
    return this.http.get<SettingsPage<BlockedUserRecord>>('/api/v1/users/me/blocked', { params });
  }

  blockUser(userId: string): Observable<void> {
    return this.http.post<void>(`/api/v1/users/me/blocked/${encodeURIComponent(userId)}`, null);
  }

  unblockUser(userId: string): Observable<void> {
    return this.http.delete<void>(`/api/v1/users/me/blocked/${encodeURIComponent(userId)}`);
  }
}
