import { layoutMessages } from './catalogs/layout.messages';
import { authMessages } from './catalogs/auth.messages';
import { homeMessages } from './catalogs/home.messages';
import { diaryMessages } from './catalogs/diary.messages';
import { listsMessages, listDetailPageMessages, listProgressPageMessages, publicationMessages } from './catalogs/lists.messages';
import { picksMessages, pickTemplatePageMessages, pickFillPageMessages, pickDetailPageMessages, pickCreatePageMessages, pickImportPageMessages } from './catalogs/picks.messages';
import { profileMessages, connectionsPageMessages } from './catalogs/profile.messages';
import { socialMessages } from './catalogs/social.messages';
import { watchlistMessages } from './catalogs/watchlist.messages';
import { trendingMessages } from './catalogs/trending.messages';
import { calendarMessages } from './catalogs/calendar.messages';
import { notificationsMessages } from './catalogs/notifications.messages';
import { shareMessages, sharePreviewMessages, shareProfilePreviewMessages, shareRatingsMapPreviewMessages } from './catalogs/share.messages';
import { searchMessages } from './catalogs/search.messages';
import { gamesMessages, gamesPlayPageMessages, gameRankingPageMessages } from './catalogs/games.messages';
import { progressMessages } from './catalogs/progress.messages';
import { publicInfoMessages } from './catalogs/public-info.messages';
import { settingsMessages } from './catalogs/settings.messages';

export const ptBrMessages = {
  publicInfo: publicInfoMessages,
  settingsPage: settingsMessages,
  sharePreview: sharePreviewMessages,
  layout: layoutMessages,
  shareListPreview: shareMessages,
  shareProfilePreview: shareProfilePreviewMessages,
  shareRatingsMapPreview: shareRatingsMapPreviewMessages,
  searchResults: searchMessages,
  home: homeMessages,
  trendingPage: trendingMessages,
  socialPage: socialMessages,
  diaryPage: diaryMessages,
  watchlistPage: watchlistMessages,
  calendarPage: calendarMessages,
  gamesPage: gamesMessages,
  gamesPlayPage: gamesPlayPageMessages,
  gameRankingPage: gameRankingPageMessages,
  picksPage: picksMessages,
  pickTemplatePage: pickTemplatePageMessages,
  pickFillPage: pickFillPageMessages,
  pickDetailPage: pickDetailPageMessages,
  publication: publicationMessages,
  pickCreatePage: pickCreatePageMessages,
  pickImportPage: pickImportPageMessages,
  listsPage: listsMessages,
  connectionsPage: connectionsPageMessages,
  profilePage: profileMessages,
  listDetailPage: listDetailPageMessages,
  listProgressPage: listProgressPageMessages,
  progressPage: progressMessages,
  notificationsPage: notificationsMessages,
  auth: authMessages,
} as const;

export const messageCatalog = { 'pt-BR': ptBrMessages } as const;

export function loadEnglishMessageCatalog() {
  return import('./messages.en').then(module => module.enMessages);
}
