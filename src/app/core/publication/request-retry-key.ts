import { createUuid } from './random-uuid';

export interface RequestRetryKey {
  body: string;
  key: string;
}

export function retryKeyFor(body: object, previous?: RequestRetryKey): RequestRetryKey {
  const serialized = JSON.stringify(body);
  return previous?.body === serialized ? previous : { body: serialized, key: createUuid() };
}
