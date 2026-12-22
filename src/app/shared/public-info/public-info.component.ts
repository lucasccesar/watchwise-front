import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { GOOGLE_OAUTH_CLIENT_ID } from '../../features/auth/auth.config';
import { publicInfoMessages } from '../i18n/catalogs/public-info.messages';
import { legalDocumentMarkdown } from './legal-documents';
import { LegalDocument, LegalDocumentPage, parseLegalDocument } from './legal-document-parser';

type PublicInfoPage = 'terms' | 'privacy' | 'guidelines' | 'help';

@Component({
  selector: 'app-public-info',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './public-info.component.html',
  styleUrl: './public-info.component.css',
})
export class PublicInfoComponent {
  private readonly route = inject(ActivatedRoute);
  protected readonly page = this.route.snapshot.data['publicPage'] as PublicInfoPage;
  protected readonly expandedQuestions = signal<ReadonlySet<string>>(new Set());
  protected readonly tocOpen = signal(false);

  protected readonly copy = publicInfoMessages;
  protected readonly documents = [
    { id: 'terms', href: '/terms', ...this.copy.documents.terms },
    { id: 'privacy', href: '/privacy', ...this.copy.documents.privacy },
    { id: 'guidelines', href: '/community-guidelines', ...this.copy.documents.guidelines },
  ];

  private readonly legalPage: LegalDocumentPage = this.page === 'help' ? 'terms' : this.page;
  protected readonly legalDocument: LegalDocument = parseLegalDocument(
    this.legalPage,
    legalDocumentMarkdown[this.legalPage],
  );
  protected readonly helpCategories = ([
    { id: 'conta-e-acesso', icon: 'user' },
    { id: 'privacidade-e-perfil', icon: 'lock' },
    { id: 'comunidade-e-denuncias', icon: 'flag' },
    { id: 'filmes-e-series', icon: 'film' },
  ] as const).map(({ id, icon }) => {
    const { title, description, questions } = this.copy.categories[id];
    return {
      id, icon, title, description,
      questions: Object.entries(questions).map(([key, entry]) => ({
        id: id + ':' + key,
        question: entry.question,
        answer: key === 'google' && !GOOGLE_OAUTH_CLIENT_ID ? this.copy.googleUnavailable : entry.answer,
      })),
    };
  });

  protected readonly contacts = Object.entries(this.copy.contacts).map(([icon, contact]) => ({ icon, ...contact }));

  protected title(): string {
    return this.page === 'help' ? this.copy.helpTitle : this.legalDocument.title;
  }

  protected toggleToc(): void { this.tocOpen.update((open) => !open); }
  protected toggleQuestion(key: string): void {
    this.expandedQuestions.update((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  }
  protected questionOpen(key: string): boolean { return this.expandedQuestions().has(key); }
}
