import { describe, expect, it } from 'vitest';
import { legalDocumentMarkdown } from './legal-documents';
import { parseLegalDocument } from './legal-document-parser';

describe('parseLegalDocument', () => {
  it.each(['terms', 'privacy', 'guidelines'] as const)('parses the published %s document', (page) => {
    const document = parseLegalDocument(page, legalDocumentMarkdown[page]);
    expect(document.title).not.toBe('');
    expect(document.updatedAt).not.toBe('');
    expect(document.sections.length).toBeGreaterThan(0);
    expect(new Set(document.sections.map((section) => section.id)).size).toBe(document.sections.length);
    expect(document.sections.every((section) => section.blocks.length > 0)).toBe(true);
  });

  it('preserves section anchors, local routing and structured content', () => {
    const document = parseLegalDocument('privacy', [
      '# Privacidade',
      '**Última atualização:** 22 de dezembro de 2026',
      'Leia os [Termos](termos-de-uso.md).',
      '## 1. Proteção de dados',
      '> Acesso restrito.',
      '1. Primeiro',
      '2. Segundo',
      '| Campo | Fonte |',
      '| --- | --- |',
      '| Nome | **Perfil** |',
    ].join('\n'));

    expect(document.introduction).toEqual([{ type: 'paragraph', segments: [
      { text: 'Leia os ' }, { text: 'Termos', routerLink: '/terms' }, { text: '.' },
    ] }]);
    expect(document.sections).toMatchObject([{
      id: 'protecao-de-dados',
      blocks: [
        { type: 'quote', segments: [{ text: 'Acesso restrito.' }] },
        { type: 'list', ordered: true, items: [[{ text: 'Primeiro' }], [{ text: 'Segundo' }]] },
        { type: 'table', headers: [[{ text: 'Campo' }], [{ text: 'Fonte' }]], rows: [
          [[{ text: 'Nome' }], [{ text: 'Perfil', bold: true }]],
        ] },
      ],
    }]);
  });
});
