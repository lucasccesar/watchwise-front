import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { RetryablePosts } from '../../../core/publication/retryable-posts';

export type SocialReportTargetType = 'USER' | 'COMMENT' | 'REVIEW' | 'CONTENT_REVIEW';
export type SocialReportReason =
  | 'SPAM_OR_MISLEADING'
  | 'HARASSMENT_OR_BULLYING'
  | 'HATE_SPEECH'
  | 'UNMARKED_SPOILER'
  | 'SEXUAL_OR_VIOLENT_CONTENT'
  | 'OTHER';

export interface SocialReportRequest {
  targetType: SocialReportTargetType;
  targetId: string;
  reason: SocialReportReason;
  details?: string;
}

@Injectable({ providedIn: 'root' })
export class ReportApiService {
  private readonly retryablePosts = new RetryablePosts();

  constructor(private readonly http: HttpClient) {}

  createReport(request: SocialReportRequest): Observable<unknown> {
    return this.retryablePosts.post(this.http, '/api/v1/reports', request);
  }
}
