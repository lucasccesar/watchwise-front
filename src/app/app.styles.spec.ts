import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('initial stylesheet', () => {
  it('leaves feature styles to the components that render them', () => {
    const styles = readFileSync('src/styles.css', 'utf8');
    const imports = Array.from(styles.matchAll(/@import\s+['"]([^'"]+)['"]/g), (entry) => entry[1]);
    expect(imports).not.toContain('./app/features/auth/auth-shared.css');
    expect(imports).not.toContain('./app/layout/authenticated-layout.component.css');
    expect(imports).not.toContain('./app/features/search-content/components/header-search/header-search.component.css');
    expect(imports).not.toContain('./app/shared/components/share-preview/share-ratings-map.css');
  });

  it('leaves drag and drop presentation to the lazy list pages', () => {
    const styles = readFileSync('src/styles.css', 'utf8');
    expect(styles.includes('.lists-order-row.cdk-drag-preview')).toBe(false);
  });

  it('keeps the profile overview switch usable and substitutes only the loading body', () => {
    const template = readFileSync('src/app/features/profile/pages/profile-overview/profile-overview.component.html', 'utf8');
    const switchIndex = template.indexOf('class="profile-type-switch ');
    const loadingIndex = template.indexOf('@if (profileOverviewLoading() && !summary())');
    expect(switchIndex).toBeGreaterThan(0);
    expect(loadingIndex).toBeGreaterThan(switchIndex);
    expect(template).toContain('<app-profile-skeleton variant="profile" [showHero]="false"');
  });
});

describe('list picker dialogs', () => {
  it.each([
    ['trending/pages/trending/trending', 'tr-list-picker'],
    ['lists/pages/list-detail/list-detail', 'list-detail-list-picker'],
  ])('delegates keyboard and return focus to the dialog directive in %s', (path, className) => {
    const template = readFileSync(`src/app/features/${path}.component.html`, 'utf8');
    const picker = Array.from(template.matchAll(/<section\b[^>]+>/g), ([tag]) => tag)
      .find(tag => tag.includes(`class="${className}"`));
    expect(picker).toEqual(expect.stringContaining('appModalFocus'));
    expect(picker).toEqual(expect.stringContaining('[modalReturnFocus]'));
    expect(picker).toEqual(expect.stringContaining('(modalDismiss)'));
  });
});

describe('modal scroll ownership', () => {
  it.each([
    'features/content/components/content-video-modal/content-video-modal',
    'features/content/pages/season/season',
    'features/content/pages/series/series',
    'shared/components/post-watch-rating-prompt/post-watch-rating-prompt',
    'shared/components/series-bulk-watch-dialog/series-bulk-watch-dialog',
  ])('locks scrolling once for dialogs in %s', (path) => {
    const template = readFileSync(`src/app/${path}.component.html`, 'utf8');
    expect(template.includes('appModalFocus')).toBe(true);
    expect(template.includes('appModalScrollLock')).toBe(false);
  });
});

describe('profile stylesheets', () => {
  it('loads every feature and skeleton stylesheet through a local source reference', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' });
    const references = new Set<string>();
    for (const file of files.filter(path => /\.(?:ts|css)$/.test(path) && !path.endsWith('.spec.ts'))) {
      const source = readFileSync(resolve('src', file), 'utf8');
      for (const [, target] of source.matchAll(/['"](\.{1,2}\/[^'"]+\.css)['"]/g)) {
        references.add(resolve('src', file, '..', target));
      }
    }
    const required = files.filter(file =>
      /^app[\\/](?:features[\\/]profile|shared[\\/]components[\\/]page-skeleton)[\\/].*\.css$/.test(file));
    expect(required.length).toBeGreaterThan(0);
    expect(required.filter(file => !references.has(resolve('src', file)))).toEqual([]);
  });

  it('keeps the Top 5 preview inside the profile shell so descendant styles apply', () => {
    const template = readFileSync('src/app/features/profile/pages/profile-overview/profile-overview.component.html', 'utf8');
    expect(template).toMatch(/<article class="profile-top-five-editor-card"[^>]*\bcdkDragPreviewContainer="parent"/);
  });
});
