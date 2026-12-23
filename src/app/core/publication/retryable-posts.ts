import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { defer, Observable, tap } from 'rxjs';
import { retryKeyFor, type RequestRetryKey } from './request-retry-key';

const MAX_TRACKED_WRITES = 32;

export class RetryablePosts {
  private readonly attempts = new Map<string, RequestRetryKey>();

  post<T>(http: HttpClient, url: string, body: object): Observable<T> {
    return defer(() => {
      const fingerprint = JSON.stringify([url, body]);
      const attempt = retryKeyFor(body, this.attempts.get(fingerprint));
      this.attempts.delete(fingerprint);
      this.attempts.set(fingerprint, attempt);
      if (this.attempts.size > MAX_TRACKED_WRITES) {
        const oldest = this.attempts.keys().next();
        if (!oldest.done) this.attempts.delete(oldest.value);
      }

      const forget = () => {
        if (this.attempts.get(fingerprint) === attempt) this.attempts.delete(fingerprint);
      };
      return http.post<T>(url, body, { headers: { 'Idempotency-Key': attempt.key } }).pipe(
        tap({
          next: forget,
          error: (error: unknown) => {
            // Keep the key when the write may have reached the server without a response.
            if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500
              && error.status !== 408 && error.status !== 429) forget();
          },
        }),
      );
    });
  }
}
