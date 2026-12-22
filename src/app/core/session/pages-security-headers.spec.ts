import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('production content security policy', () => {
  const policy = readFileSync('public/_headers', 'utf8').match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1] ?? '';
  const directives = new Map(policy.split(';').map(directive => {
    const [name, ...values] = directive.trim().split(/\s+/);
    return [name, values] as const;
  }));

  it('permits fetch for local uploads and external HTTPS images in share exports', () => {
    expect(directives.get('connect-src')).toEqual(expect.arrayContaining(["'self'", 'blob:', 'https:']));
  });

  it('keeps script, frame, base URL and object sources restricted', () => {
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('script-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/client']);
    expect(directives.get('frame-src')).toEqual(['https://accounts.google.com/gsi/', 'https://www.youtube-nocookie.com']);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'self'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
  });
});
