import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { RetryablePosts } from '../../../core/publication/retryable-posts';

export type PicksOrigin = 'OFFICIAL' | 'COMMUNITY';
export type PicksTemplateSort = 'POPULAR_WEEK' | 'MOST_PICKED' | 'RECENT';

export interface PicksUserPreview {
  id: string;
  username: string;
  name: string;
  profilePicture: string | null;
  isProfilePublic: boolean | null;
}

export interface PicksCommentPreview {
  id: string;
  user: PicksUserPreview;
  parentCommentId: string | null;
  text: string;
  containsSpoiler: boolean;
  createdAt: string;
  likesCount: number | null;
  likedByMe: boolean | null;
}

export interface PicksTemplatePreview {
  id: string;
  creator: PicksUserPreview | null;
  origin: PicksOrigin;
  name: string;
  description: string | null;
  coverImage: string | null;
  createdAt: string | null;
  picksCount: number;
  categoriesCount: number;
  categoryNames: string[];
  likesCount: number | null;
  commentsCount: number;
  isLikedByViewer: boolean | null;
  myPicksCount: number;
  latestMyPickId: string | null;
  recentComments: PicksCommentPreview[];
}

export interface PicksTemplatePage {
  content: PicksTemplatePreview[];
  backdropPath?: string | null;
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

export interface PicksMyPickCard {
  id: string;
  picksTemplate: PicksTemplatePreview;
  user: PicksUserPreview;
  visibility: 'PUBLIC' | 'FOLLOWERS' | 'PRIVATE';
  createdAt: string;
  progress: 'EMPTY' | 'PARTIAL' | 'COMPLETE';
  answeredCategoriesCount: number;
  totalCategoriesCount: number;
  answeredCategories: Array<{
    categoryId: string;
    name: string;
    group: 'PRIMARY' | 'SECONDARY' | null;
    displayOrder: number | null;
    isAnswered: boolean | null;
    isValid: boolean | null;
  }>;
  likesCount: number | null;
  commentsCount: number;
  isLikedByViewer: boolean | null;
}

export interface PicksMyPickPage {
  content: PicksMyPickCard[];
  backdropPath?: string | null;
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

export interface PicksMyListCard {
  id: string;
  picksTemplate: {
    name: string;
    coverImage: string | null;
    creator: { username: string | null; name: string | null; profilePicture: string | null } | null;
  };
  visibility: PicksMyPickCard['visibility'];
  createdAt: string;
  answeredCategoriesCount: number;
  totalCategoriesCount: number;
  answeredCategories: Array<{ categoryId: string; name: string }>;
  likesCount: number;
  commentsCount: number;
}

export type PicksMyListPage = Omit<PicksMyPickPage, 'content' | 'backdropPath'> & {
  content: PicksMyListCard[];
};

export interface PicksTemplateCategory {
  optionsPage?: PicksOptionViewPage;
  id: string;
  name: string;
  description: string | null;
  group: 'PRIMARY' | 'SECONDARY';
  displayOrder: number;
  allowedType: 'MOVIE' | 'SERIES' | 'EPISODE' | 'PERSON';
  optionMode: 'OPEN' | 'FIXED';
  options: Array<{ id: string; target: PicksTargetSearch }>;
}

export interface PicksContentReference {
  type: 'MOVIE' | 'SERIES' | 'EPISODE' | 'SEASON';
  tmdbId: string | null;
  seriesTmdbId: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
}

export interface PicksTargetSearch {
  id?: string;
  content: PicksContentReference | null;
  personTmdbId: string | null;
  contextContent: PicksContentReference | null;
}

export interface PicksTargetPreview {
  contentCard: { contentId: string | null; type: 'MOVIE' | 'SERIES' | 'EPISODE' | 'SEASON'; tmdbId: string | null; seriesTmdbId: string | null; seasonNumber: number | null; episodeNumber: number | null; title: string | null; posterPath: string | null; customPosterUrl: string | null; releaseYear: number | null; tmdbVoteAverage?: number | null; stats: { averageScore: number | null } | null } | null;
  person: { tmdbId: string; name: string; profileUrl: string | null } | null;
  contextCard: { title: string | null; posterPath: string | null } | null;
}

export interface PicksOptionView {
  id: string;
  target: PicksTargetSearch;
  preview: PicksTargetPreview;
}

export interface PicksAnswer {
  categoryId: string;
  name: string;
  group: 'PRIMARY' | 'SECONDARY';
  displayOrder: number;
  allowedType: 'MOVIE' | 'SERIES' | 'EPISODE' | 'PERSON';
  optionMode: 'OPEN' | 'FIXED';
  target: PicksTargetSearch | null;
  preview: PicksTargetPreview | null;
  isAnswered: boolean | null;
  isValid: boolean | null;
}

export interface PicksPickView {
  id: string;
  picksTemplate: PicksTemplatePreview;
  user: PicksUserPreview;
  visibility: 'PUBLIC' | 'FOLLOWERS' | 'PRIVATE';
  createdAt: string;
  updatedAt: string;
  progress: 'EMPTY' | 'PARTIAL' | 'COMPLETE';
  answeredCategoriesCount: number;
  totalCategoriesCount: number;
  answers: PicksAnswer[];
  likesCount: number | null;
  commentsCount: number;
  isLikedByViewer: boolean | null;
}

export interface PicksTemplatePickView {
  id: string;
  user: PicksUserPreview;
  visibility: 'PUBLIC' | 'FOLLOWERS' | 'PRIVATE';
  createdAt: string;
  progress: 'EMPTY' | 'PARTIAL' | 'COMPLETE';
  answeredCategoriesCount: number;
  totalCategoriesCount: number;
  answeredCategories: PicksAnswer[];
  likesCount: number | null;
  commentsCount: number;
  isLikedByViewer: boolean | null;
}

export interface UserPickPreview {
  id: string;
  user: PicksUserPreview;
  visibility: 'PUBLIC' | 'FOLLOWERS' | 'PRIVATE';
  createdAt: string;
  likesCount: number | null;
  commentsCount: number;
  isLikedByViewer: boolean | null;
  answeredCategories: Array<{
    categoryId?: string;
    name?: string;
    target?: PicksTargetPreview | null;
  }>;
  recentComments?: PicksCommentPreview[];
}

export interface UserPickPreviewPage {
  content: UserPickPreview[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

export interface PickCreationSelection { categoryId: string; target: { content?: PicksContentReference | null; personTmdbId?: string | null; contextContent?: PicksContentReference | null }; }

export interface PicksTemplateDetail extends PicksTemplatePreview {
  instructions: string | null;
  eligibilityStartDate: string | null;
  eligibilityEndDate: string | null;
  updatedAt: string | null;
  categories: PicksTemplateCategory[];
}

export interface PicksTemplateCategoryInput {
  name: string;
  description?: string | null;
  group: 'PRIMARY' | 'SECONDARY';
  displayOrder: number;
  allowedType: 'MOVIE' | 'SERIES' | 'EPISODE' | 'PERSON';
  optionMode: 'OPEN' | 'FIXED';
  options?: Array<{ target: unknown }>;
}

export interface PicksTemplateCreation {
  name: string;
  description?: string | null;
  coverImage?: string | null;
  instructions?: string | null;
  eligibilityStartDate?: string | null;
  eligibilityEndDate?: string | null;
  categories: PicksTemplateCategoryInput[];
}

export interface PicksCommentPage {
  content: PicksCommentPreview[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  hasNext: boolean;
}

export type PicksOptionViewPage = Omit<PicksCommentPage, 'content'> & { content: PicksOptionView[] };

interface PicksTotals {
  picksCount: number | null;
  templatesCount: number | null;
}

export interface PicksExploreView {
  popularWeek: Omit<PicksTemplatePage, 'backdropPath'>;
  mostPicked: Omit<PicksTemplatePage, 'backdropPath'>;
  recent: Omit<PicksTemplatePage, 'backdropPath'>;
  myTotals: PicksTotals;
}

export interface PicksTemplateScreenView extends PicksTemplateDetail {
  myPicks?: Omit<PicksCommentPage, 'content'> & { content: PicksTemplatePickView[] };
  communityPicks?: Omit<PicksCommentPage, 'content'> & { content: PicksTemplatePickView[] };
  comments?: PicksCommentPage;
}

@Injectable({ providedIn: 'root' })
export class PicksApiService {
  private readonly retryablePosts = new RetryablePosts();

  constructor(private readonly http: HttpClient) {}

  getExploreView(options: { origin?: PicksOrigin; name?: string } = {}): Observable<PicksExploreView> {
    let params = new HttpParams();
    if (options.origin) params = params.set('origin', options.origin);
    if (options.name?.trim()) params = params.set('name', options.name.trim());
    return this.http.get<PicksExploreView>('/api/v1/picks/explore/view', { params });
  }

  getTemplates(options: { origin?: PicksOrigin; name?: string; page?: number; size?: number; sort?: PicksTemplateSort }): Observable<PicksTemplatePage> {
    let params = new HttpParams().set('page', options.page ?? 1).set('size', options.size ?? 20).set('sort', options.sort ?? 'POPULAR_WEEK');
    if (options.origin) params = params.set('origin', options.origin);
    if (options.name?.trim()) params = params.set('name', options.name.trim());
    return this.http.get<PicksTemplatePage>('/api/v1/picks-templates', { params });
  }

  getMyPicksView(page = 1, size = 10): Observable<PicksMyPickPage> {
    const params = new HttpParams().set('page', page).set('size', size);
    return this.http.get<PicksMyPickPage>('/api/v1/users/me/picks/view', { params });
  }

  getMyPicksList(page = 1, size = 10): Observable<PicksMyListPage> {
    const params = new HttpParams().set('page', page).set('size', size);
    return this.http.get<PicksMyListPage>('/api/v1/users/me/picks/list', { params });
  }

  getMyTotals(): Observable<PicksTotals> {
    return this.http.get<PicksTotals>('/api/v1/users/me/picks/totals');
  }

  getMyTemplates(options: { page?: number; size?: number; sort?: PicksTemplateSort } = {}): Observable<PicksTemplatePage> {
    let params = new HttpParams().set('page', options.page ?? 1).set('size', options.size ?? 20);
    if (options.sort) params = params.set('sort', options.sort);
    return this.http.get<PicksTemplatePage>('/api/v1/users/me/picks-templates/view', { params });
  }

  getTemplate(templateId: string): Observable<PicksTemplateDetail> {
    return this.http.get<PicksTemplateDetail>(`/api/v1/picks-templates/${encodeURIComponent(templateId)}`);
  }

  getTemplateView(
    templateId: string,
    options: { include?: 'all' | 'options'; communitySort?: 'POPULAR' | 'RECENT' } = {},
  ): Observable<PicksTemplateScreenView> {
    let params = new HttpParams();
    if (options.include) params = params.set('include', options.include);
    if (options.communitySort) params = params.set('communitySort', options.communitySort);
    return this.http.get<PicksTemplateScreenView>(
      `/api/v1/picks-templates/${encodeURIComponent(templateId)}/view`,
      { params },
    );
  }

  getTemplateOptionViews(templateId: string, categoryId: string, page = 1, size = 20): Observable<PicksOptionViewPage> {
    return this.http.get<PicksOptionViewPage>(
      `/api/v1/picks-templates/${encodeURIComponent(templateId)}/categories/${encodeURIComponent(categoryId)}/options/view`,
      { params: new HttpParams().set('page', page).set('size', Math.min(20, size)) },
    );
  }

  getTemplatePicks(templateId: string, options: { page?: number; size?: number; sort?: 'POPULAR' | 'RECENT' } = {}): Observable<PicksCommentPage & { content: PicksTemplatePickView[] }> {
    let params = new HttpParams().set('page', options.page ?? 1).set('size', options.size ?? 10).set('sort', options.sort ?? 'RECENT');
    return this.http.get<PicksCommentPage & { content: PicksTemplatePickView[] }>(`/api/v1/picks-templates/${encodeURIComponent(templateId)}/picks/view`, { params });
  }

  createPick(templateId: string, request: { visibility: 'PUBLIC' | 'FOLLOWERS' | 'PRIVATE'; selections: PickCreationSelection[] }): Observable<{ id: string }> {
    return this.retryablePosts.post<{ id: string }>(this.http, `/api/v1/picks-templates/${encodeURIComponent(templateId)}/picks`, request);
  }

  getPick(pickId: string): Observable<PicksPickView> {
    return this.http.get<PicksPickView>(`/api/v1/picks/${encodeURIComponent(pickId)}/view`);
  }

  getUserPicks(userId: string, page = 1, size = 20): Observable<UserPickPreviewPage> {
    const params = new HttpParams().set('page', page).set('size', size);
    return this.http.get<UserPickPreviewPage>(
      '/api/v1/users/' + encodeURIComponent(userId) + '/picks',
      { params },
    );
  }

  updatePickVisibility(pickId: string, visibility: 'PUBLIC' | 'FOLLOWERS' | 'PRIVATE'): Observable<void> {
    return this.http.patch<void>(`/api/v1/picks/${encodeURIComponent(pickId)}`, { visibility },
      { headers: { Prefer: 'return=minimal' } });
  }

  updateSelection(pickId: string, categoryId: string, target: PickCreationSelection['target']): Observable<unknown> {
    return this.http.put(`/api/v1/picks/${encodeURIComponent(pickId)}/categories/${encodeURIComponent(categoryId)}/selection`, target);
  }

  removeSelection(pickId: string, categoryId: string): Observable<void> {
    return this.http.delete<void>(`/api/v1/picks/${encodeURIComponent(pickId)}/categories/${encodeURIComponent(categoryId)}/selection`);
  }

  likePick(pickId: string): Observable<void> { return this.http.post<void>(`/api/v1/picks/${encodeURIComponent(pickId)}/like`, {}); }
  unlikePick(pickId: string): Observable<void> { return this.http.delete<void>(`/api/v1/picks/${encodeURIComponent(pickId)}/like`); }

  getPickComments(pickId: string, page = 1, size = 20): Observable<PicksCommentPage> {
    const params = new HttpParams().set('page', page).set('size', size);
    return this.http.get<PicksCommentPage>(`/api/v1/picks/${encodeURIComponent(pickId)}/comments`, { params });
  }

  createPickComment(pickId: string, request: { text: string; parentCommentId?: string; containsSpoiler?: boolean }): Observable<PicksCommentPreview> {
    return this.retryablePosts.post<PicksCommentPreview>(this.http, `/api/v1/picks/${encodeURIComponent(pickId)}/comments`, request);
  }

  createTemplate(request: PicksTemplateCreation, key?: string): Observable<PicksTemplateDetail> {
    return this.http.post<PicksTemplateDetail>('/api/v1/picks-templates', request,
      key ? { headers: { 'Idempotency-Key': key } } : {});
  }

  likeTemplate(templateId: string): Observable<void> {
    return this.http.post<void>(`/api/v1/picks-templates/${encodeURIComponent(templateId)}/like`, {});
  }

  unlikeTemplate(templateId: string): Observable<void> {
    return this.http.delete<void>(`/api/v1/picks-templates/${encodeURIComponent(templateId)}/like`);
  }

  createTemplateComment(templateId: string, request: { text: string; parentCommentId?: string; containsSpoiler?: boolean }): Observable<PicksCommentPreview> {
    return this.retryablePosts.post<PicksCommentPreview>(this.http, `/api/v1/picks-templates/${encodeURIComponent(templateId)}/comments`, request);
  }
}
