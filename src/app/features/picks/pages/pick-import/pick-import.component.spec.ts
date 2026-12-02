import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PickImportComponent } from './pick-import.component';

class ImportEditor extends PickImportComponent {
  input(value: unknown) { this.updateJson({ target: { value: JSON.stringify(value) } } as unknown as Event); }
  result() { return this.validation(); }
  submit() { this.importTemplate(); }
  select(file: File) { this.handleFile({ target: { files: [file], value: 'file' } } as unknown as Event); }
  cancelSelection() { this.handleFile({ target: { files: [], value: '' } } as unknown as Event); }
  remove() { this.clearFile(); }
  text() { return this.jsonText(); }
}

function setup() {
  const navigateByUrl = vi.fn();
  const injector = Injector.create({ providers: [{ provide: Router, useValue: { navigateByUrl } }] });
  return { editor: runInInjectionContext(injector, () => new ImportEditor()), navigateByUrl };
}

const categories = (count: number) => Array.from({ length: count }, (_, i) => ({ name: 'Category ' + (i + 1), type: 'movie' }));
const template = (count: number) => ({ title: 'Fixture', categories: categories(count) });

describe('PickImportComponent', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([[0, false], [1, true], [49, true], [50, true], [51, false]])('accepts %d categories only inside the publication limit', (count, valid) => {
    const { editor } = setup();
    editor.input(template(count));
    expect(editor.result().valid).toBe(valid);
  });

  it.each([
    ['2024-02-29', '2024-02-29', true], ['2024-02-30', '2024-03-01', false],
    ['2023-02-29', '2024-02-01', false], ['2024-13-01', '2025-01-01', false],
    ['2024-01-01', '', false], ['0000-01-01', '9999-01-01', false],
    ['2024-01-01T00:00:00Z', '2024-02-01', false], ['2024-03-02', '2024-03-01', false],
    ['0001-01-01', '9999-12-31', true], ['2024-1-01', '2024-03-01', false],
  ])('validates the Gregorian interval %s through %s', (start, end, valid) => {
    const { editor } = setup();
    editor.input({ ...template(1), eligibility: { start, end } });
    expect(editor.result().valid).toBe(valid);
  });

  it('reports the path of an invalid category and prevents handoff', () => {
    const { editor, navigateByUrl } = setup();
    editor.input({ ...template(1), categories: [{ name: 'Valid', type: 'movie' }, { name: 'Invalid', type: 'x' }] });
    expect(editor.result().errors.join(' ')).toContain('categories[1]');
    editor.submit();
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('enforces the per-category and total option limits before transfer', () => {
    const { editor } = setup();
    const group = (size: number) => ({ name: 'Options', type: 'movie', nominees: Array.from({ length: size }, (_, i) => `Nominee ${i}`) });
    for (const [groups, valid] of [[[group(100), group(100)], true], [[group(101)], false], [[group(100), group(100), group(1)], false]] as const) {
      editor.input({ title: 'Limits', categories: groups });
      expect(editor.result().valid).toBe(valid);
    }
  });

  it.each([[true, true], [true, false], [false, true]])('keeps only the selection most recently made (%s, %s)', (oldValid, latestValid) => {
    const readers: FakeReader[] = [];
    class FakeReader {
      static LOADING = 1;
      readyState = FakeReader.LOADING;
      result = '';
      onload?: () => void;
      abort = vi.fn();
      readAsText() { readers.push(this); }
    }
    vi.stubGlobal('FileReader', FakeReader);
    const { editor, navigateByUrl } = setup();
    editor.select({ name: 'old.json' } as File);
    editor.select({ name: 'latest.json' } as File);
    expect(editor.result().valid).toBe(false);
    expect(readers[0].abort).toHaveBeenCalledOnce();
    readers[1].result = latestValid ? JSON.stringify({ ...template(1), title: 'Latest' }) : '{';
    readers[1].onload?.();
    readers[0].result = oldValid ? JSON.stringify(template(1)) : '{';
    readers[0].onload?.();
    expect(editor.result().valid).toBe(latestValid);
    editor.cancelSelection();
    expect(editor.result().data?.title).toBe(latestValid ? 'Latest' : undefined);
    editor.submit();
    if (latestValid) {
      expect(navigateByUrl).toHaveBeenCalledWith('/picks/create', { state: { importedTemplate: expect.objectContaining({ title: 'Latest' }) } });
    } else {
      expect(navigateByUrl).not.toHaveBeenCalled();
    }
    editor.select({ name: 'retry.json' } as File);
    editor.remove();
    readers[2].onload?.();
    expect(editor.text()).toBe('');
    editor.select({ name: 'exit.json' } as File);
    editor.ngOnDestroy();
    readers[3].onload?.();
    expect(readers[3].abort).toHaveBeenCalledOnce();
    expect(editor.text()).toBe('');
  });
});
