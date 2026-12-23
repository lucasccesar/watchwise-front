import { Observable, of } from 'rxjs';
import type { UserListPickerOption } from '../data-access/content-api.service';

export function extractCreatedListItemId(response: unknown): string | null {
  if (typeof response !== 'object' || response === null || !('id' in response)) return null;
  return typeof response.id === 'string' && response.id.trim() ? response.id : null;
}

export function resolvePickerItemId(
  list: UserListPickerOption,
  fallbackLookup: () => Observable<string | null>,
): Observable<string | null> {
  return list.contentItemId?.trim() ? of(list.contentItemId) : fallbackLookup();
}

export function applyPickerMembershipChange(
  list: UserListPickerOption,
  containsContent: boolean,
  contentItemId: string | null,
): UserListPickerOption {
  const countDelta = Number(containsContent) - Number(list.containsContent === true);
  return {
    ...list,
    containsContent,
    contentItemId: containsContent ? contentItemId : null,
    itemsCount: Math.max(0, (list.itemsCount ?? 0) + countDelta),
  };
}
