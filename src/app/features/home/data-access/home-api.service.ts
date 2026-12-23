import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { RetryablePosts } from '../../../core/publication/retryable-posts';

export interface GenreCount {
  genre: string;
  count: number;
}

export interface DailyWatchCount {
  watchedDate: string;
  count: number;
}

export interface HomeContentCard {
  contentId: string | null;
  type: string | null;
  tmdbId: string | null;
  seriesTmdbId: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  title: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  customPosterUrl: string | null;
  releaseDate: string | null;
  releaseYear: number | null;
  runtimeMinutes: number | null;
  totalRuntimeMinutes: number | null;
  numberOfSeasons: number | null;
  numberOfEpisodes: number | null;
  tmdbVoteAverage?: number | null;
  genres: string[] | null;
  previewStatus: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE' | null;
}

export interface NextEpisode {
  seriesTmdbId: string;
  maxSeasonNumber: number | null;
  maxEpisodeNumber: number | null;
  lastWatchedDate: string | null;
  watchedEpisodeCount: number | null;
  totalEpisodeCount: number | null;
  watchedPercentage: number | null;
  seriesTitle: string | null;
  episodeTitle: string | null;
  stillPath: string | null;
  runtimeMinutes: number | null;
  releaseDate: string | null;
  contentId: string | null;
  communityAverageScore: number | null;
  tmdbVoteAverage: number | null;
  availableToWatch: boolean | null;
}

export interface UpcomingReleaseContent {
  tmdbId?: string | null;
  seriesTmdbId?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  episodeCount?: number | null;
  title?: string | null;
  seriesTitle?: string | null;
  posterPath?: string | null;
  stillPath?: string | null;
}

/** The API DTO currently serializes `date`; the local screen snapshot names this field `releaseDate`. */
export interface UpcomingRelease {
  date: string;
  eventType: 'MOVIE' | 'EPISODE' | 'SEASON' | 'SERIES';
  releaseStatus: 'RELEASED' | 'UPCOMING' | 'UNKNOWN';
  watchStatus: 'WATCHED' | 'PARTIALLY_WATCHED' | 'UNWATCHED' | 'UNKNOWN';
  sources: ('IN_PROGRESS' | 'WATCHLIST')[];
  content: UpcomingReleaseContent;
  releaseContext: {
    releaseTime: string | null;
    network: string | null;
  } | null;
}

export interface HomeViewer {
  name: string | null;
  username: string | null;
  profilePicture: string | null;
  followingCount?: number;
  followerCount?: number;
}

export interface HomeRecentlyWatched {
  id: string;
  content: {
    id: string | null;
    tmdbId: string | null;
    type: string | null;
    seriesTmdbId: string | null;
    seasonNumber: number | null;
    episodeNumber: number | null;
    runtimeMinutes: number | null;
  };
  score: number | null;
  watchedDate: string;
  customPosterUrl: string | null;
  companionProfilePictures: string[];
  card: HomeContentCard | null;
  seriesTitle: string | null;
}

export interface HomeSocialActivity {
  eventType:
    | 'DIARY_ENTRY'
    | 'CONTENT_REVIEW'
    | 'DROPPED'
    | 'TOP5_UPDATE'
    | 'PICK_CREATED'
    | 'PICKS_TEMPLATE_CREATED'
    | 'DAILY_GAME_RESULT';
  id: string;
  user: {
    id?: string;
    username?: string | null;
    name?: string | null;
    profilePicture?: string | null;
  };
  content: {
    id: string | null;
    tmdbId: string | null;
    type: string | null;
    seriesTmdbId: string | null;
    seasonNumber: number | null;
    episodeNumber: number | null;
  } | null;
  targetLabel: string | null;
  likesCount: number | null;
  commentsCount: number | null;
  score?: number | null;
  comment?: string | null;
  likedByMe?: boolean | null;
  episodeTitle?: string | null;
  seriesTitle?: string | null;
  createdAt: string;
  card: HomeContentCard | null;
}

export interface HomeSummary {
  totalMinutesWatchedMovies: number;
  totalMinutesWatchedEpisodes: number;
  totalMoviesWatched: number;
  totalDistinctMoviesWatched: number;
  totalEpisodesWatched: number;
  distinctSeriesWatched: number;
  latestWatchedBackdropPath: string | null;
  nextEpisodes: NextEpisode[];
  upcomingReleases: UpcomingRelease[];
  watchCountByDayLast30Days: DailyWatchCount[];
  genreCountsMoviesLast30Days: GenreCount[];
  genreCountsEpisodesLast30Days: GenreCount[];
  viewer: HomeViewer | null;
  hasUnreadNotifications: boolean;
  recentlyWatched: HomeRecentlyWatched[];
  socialActivities: HomeSocialActivity[];
}

export interface DiaryEpisodeReference {
  type: 'EPISODE';
  seriesTmdbId: string;
  seasonNumber: number;
  episodeNumber: number;
}

export interface DiaryMovieReference {
  type: 'MOVIE';
  tmdbId: string;
}

export type DiaryContentReference = DiaryEpisodeReference | DiaryMovieReference;

export interface DiaryEntryCreationRequest {
  content: DiaryContentReference;
  watchedDate: string;
  isRewatch: boolean;
  score?: number;
  comment?: string;
  watchedInTheater?: boolean;
}

export interface DiaryEntryUpdateRequest {
  score?: number | null;
  comment?: string | null;
  watchedDate?: string;
  isRewatch?: boolean;
  watchedInTheater?: boolean;
  watchedWith?: string[];
}

@Injectable({ providedIn: 'root' })
export class HomeApiService {
  private readonly retryablePosts = new RetryablePosts();

  constructor(private readonly http: HttpClient) {}

  getHomeSummary(userId: string, includeDiaryActivity = false): Observable<HomeSummary> {
    const url = `/api/v1/users/${encodeURIComponent(userId)}/summary/home`;
    return includeDiaryActivity
      ? this.http.get<HomeSummary>(url, { params: { includeDiaryActivity } })
      : this.http.get<HomeSummary>(url);
  }

  createDiaryEntry(request: DiaryEntryCreationRequest): Observable<unknown> {
    const { watchedInTheater, ...entry } = request;
    const body = request.content.type === 'MOVIE' ? request : entry;
    return this.retryablePosts.post(this.http, '/api/v1/diary', body);
  }

  updateDiaryEntry(
    diaryEntryId: string,
    request: DiaryEntryUpdateRequest,
  ): Observable<unknown> {
    return this.http.patch<unknown>(
      `/api/v1/diary/${encodeURIComponent(diaryEntryId)}`,
      request,
    );
  }
}
