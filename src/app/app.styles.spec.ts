import { readFileSync } from 'node:fs';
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
