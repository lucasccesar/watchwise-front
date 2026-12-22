import { Routes } from '@angular/router';
import { authenticatedGuard } from './core/session/authenticated.guard';
import { movieMessages } from './features/content/i18n/movie.messages';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./layout/public-layout.component').then(
        (module) => module.PublicLayoutComponent,
      ),
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'login',
      },
      {
        path: 'login',
        loadChildren: () =>
          import('./features/auth/auth.routes').then(
            (module) => module.AUTH_ROUTES,
          ),
      },
      {
        path: 'register',
        title: 'Criar conta | Watchwise',
        loadComponent: () =>
          import('./features/auth/pages/signup/signup.component').then(
            (module) => module.SignupComponent,
          ),
      },
      {
        path: 'forgot-password',
        title: 'Recuperar senha | Watchwise',
        loadComponent: () =>
          import('./features/auth/pages/password-recovery/password-recovery.component').then(
            (module) => module.PasswordRecoveryComponent,
          ),
      },
      {
        path: 'terms',
        loadComponent: () =>
          import('./shared/public-info/public-info.component').then(
            (module) => module.PublicInfoComponent,
          ),
        data: { publicPage: 'terms' },
      },
      {
        path: 'privacy',
        loadComponent: () =>
          import('./shared/public-info/public-info.component').then(
            (module) => module.PublicInfoComponent,
          ),
        data: { publicPage: 'privacy' },
      },
      {
        path: 'community-guidelines',
        loadComponent: () =>
          import('./shared/public-info/public-info.component').then(
            (module) => module.PublicInfoComponent,
          ),
        data: { publicPage: 'guidelines' },
      },
      {
        path: 'help-contact',
        loadComponent: () =>
          import('./shared/public-info/public-info.component').then(
            (module) => module.PublicInfoComponent,
          ),
        data: { publicPage: 'help' },
      },
    ],
  },
  {
    path: '',
    canActivate: [authenticatedGuard],
    canActivateChild: [authenticatedGuard],
    loadComponent: () =>
      import('./layout/authenticated-layout.component').then(
        (module) => module.AuthenticatedLayoutComponent,
      ),
    children: [
      {
        path: 'home',
        title: 'Início | Watchwise',
        loadComponent: () =>
          import('./features/home/pages/home/home.component').then(
            (module) => module.HomeComponent,
          ),
      },
      {
        path: 'search',
        title: 'Busca | Watchwise',
        loadComponent: () =>
          import('./features/search-content/pages/search-results/search-results.component').then(
            (module) => module.SearchResultsComponent,
          ),
      },
      {
        path: 'users/:username',
        title: 'Perfil | Watchwise',
        children: [
          {
            path: '',
            pathMatch: 'full',
            data: { profileSection: 'profile' },
            loadComponent: () =>
              import('./features/profile/pages/profile/profile.component').then(
                (module) => module.ProfileComponent,
              ),
          },
          {
            path: 'episode-ratings-map/:seriesTmdbId',
            data: { profileSection: 'episode-ratings-map-show' },
            loadComponent: () =>
              import('./features/profile/pages/profile/profile.component').then(
                (module) => module.ProfileComponent,
              ),
          },
          {
            path: 'followers',
            title: 'Seguidores | Watchwise',
            data: { connectionsMode: 'followers' },
            loadComponent: () =>
              import('./features/profile/pages/connections/connections.component').then(
                (module) => module.ConnectionsComponent,
              ),
          },
          {
            path: 'following',
            title: 'Seguindo | Watchwise',
            data: { connectionsMode: 'following' },
            loadComponent: () =>
              import('./features/profile/pages/connections/connections.component').then(
                (module) => module.ConnectionsComponent,
              ),
          },
          ...[
            ['progress', 'progress', 'Progresso do perfil'],
            ['history', 'history', 'Histórico do perfil'],
            ['reviews', 'reviews', 'Avaliações do perfil'],
            ['lists', 'lists', 'Listas do perfil'],
            ['watchlist', 'watchlist', 'Watchlist do perfil'],
            ['picks', 'picks', 'Picks do perfil'],
            ['episode-ratings-map', 'episode-ratings-map', 'Mapa de notas de episódios'],
          ].map(([path, profileSection, title]) => ({
            path,
            data: { profileSection },
            title: title + ' | Watchwise',
            loadComponent: () =>
              import('./features/profile/pages/profile/profile.component').then(
                (module) => module.ProfileComponent,
              ),
          })),
          { path: 'month-in-review', pathMatch: 'full', redirectTo: '/home' },
          { path: 'year-in-review', pathMatch: 'full', redirectTo: '/home' },
          { path: 'all-time-stats', pathMatch: 'full', redirectTo: '/home' },
        ],
      },
      {
        path: 'settings',
        title: 'Configurações | Watchwise',
        loadComponent: () =>
          import('./features/settings/pages/settings/settings.component').then(
            (module) => module.SettingsComponent,
          ),
      },
      {
        path: 'diary/reviews',
        title: 'Resenhas | Diário | Watchwise',
        data: { mode: 'reviews' },
        loadComponent: () =>
          import('./features/diary/pages/diary/diary.component').then(
            (module) => module.DiaryComponent,
          ),
      },
      {
        path: 'diary/entry/:entryId',
        title: 'Resenha | Diário | Watchwise',
        loadComponent: () =>
          import('./features/diary/pages/review-detail/review-detail.component').then(
            (module) => module.DiaryReviewDetailComponent,
          ),
      },
      {
        path: 'diary',
        title: 'Diário | Watchwise',
        loadComponent: () =>
          import('./features/diary/pages/diary/diary.component').then(
            (module) => module.DiaryComponent,
          ),
      },
      {
        path: 'progress',
        title: 'Progresso | Watchwise',
        data: { profileSection: 'progress' },
        loadComponent: () =>
          import('./features/profile/pages/profile/profile.component').then(
            (module) => module.ProfileComponent,
          ),
      },
      {
        path: 'watchlist',
        title: 'Watchlist | Watchwise',
        loadComponent: () =>
          import('./features/watchlist/pages/watchlist/watchlist.component').then(
            (module) => module.WatchlistComponent,
          ),
      },
      {
        path: 'calendar',
        title: 'Calendário | Watchwise',
        loadComponent: () =>
          import('./features/calendar/pages/calendar/calendar.component').then(
            (module) => module.CalendarComponent,
          ),
      },
      {
        path: 'lists/community',
        title: 'Listas da comunidade | Watchwise',
        data: { mode: 'community' },
        loadComponent: () => import('./features/lists/pages/lists/lists.component').then((module) => module.ListsComponent),
      },
      {
        path: 'lists/create',
        title: 'Criar lista | Watchwise',
        loadComponent: () => import('./features/lists/pages/list-create/list-create.component').then((module) => module.ListCreateComponent),
      },
      {
        path: 'lists',
        title: 'Listas | Watchwise',
        loadComponent: () => import('./features/lists/pages/lists/lists.component').then((module) => module.ListsComponent),
      },
      {
        path: 'lists/:listId/progress',
        title: 'Progresso da lista | Watchwise',
        loadComponent: () => import('./features/lists/pages/list-progress/list-progress.component').then((module) => module.ListProgressComponent),
      },
      {
        path: 'lists/:listId/edit',
        title: 'Editar lista | Watchwise',
        loadComponent: () => import('./features/lists/pages/list-create/list-create.component').then((module) => module.ListCreateComponent),
      },
      {
        path: 'lists/:listId',
        title: 'Lista | Watchwise',
        loadComponent: () => import('./features/lists/pages/list-detail/list-detail.component').then((module) => module.ListDetailComponent),
      },
      {
        path: 'picks/create',
        title: 'Criar modelo | Watchwise',
        loadComponent: () => import('./features/picks/pages/pick-create/pick-create.component').then((module) => module.PickCreateComponent),
      },
      {
        path: 'picks/import',
        title: 'Importar modelo | Watchwise',
        loadComponent: () => import('./features/picks/pages/pick-import/pick-import.component').then((module) => module.PickImportComponent),
      },
      {
        path: 'picks/templates',
        title: 'Modelos de escolhas | Watchwise',
        pathMatch: 'full',
        loadComponent: () => import('./features/picks/pages/picks-explore/picks-explore.component').then((module) => module.PicksExploreComponent),
      },
      {
        path: 'picks/templates/:templateId/new',
        title: 'Nova escolha | Watchwise',
        loadComponent: () => import('./features/picks/pages/pick-fill/pick-fill.component').then((module) => module.PickFillComponent),
      },
      {
        path: 'picks/templates/:templateId',
        title: 'Modelo de escolhas | Watchwise',
        loadComponent: () => import('./features/picks/pages/pick-template/pick-template.component').then((module) => module.PickTemplateComponent),
      },
      {
        path: 'picks/explore',
        title: 'Explorar escolhas | Watchwise',
        pathMatch: 'full',
        loadComponent: () => import('./features/picks/pages/picks-explore/picks-explore.component').then((module) => module.PicksExploreComponent),
      },
      {
        path: 'picks/:pickId',
        title: 'Escolha | Watchwise',
        loadComponent: () => import('./features/picks/pages/pick-detail/pick-detail.component').then((module) => module.PickDetailComponent),
      },
      {
        path: 'picks',
        title: 'Escolhas | Watchwise',
        pathMatch: 'full',
        loadComponent: () => import('./features/picks/pages/picks-my/picks-my.component').then((module) => module.PicksMyComponent),
      },
      {
        path: 'social',
        title: 'Social | Watchwise',
        loadComponent: () =>
          import('./features/social/pages/social/social.component').then(
            (module) => module.SocialComponent,
          ),
      },
      {
        path: 'notifications',
        title: 'Notificações | Watchwise',
        loadComponent: () =>
          import('./features/notifications/pages/notifications/notifications.component').then(
            (module) => module.NotificationsComponent,
          ),
      },
      {
        path: 'trending',
        title: 'Em alta | Watchwise',
        loadComponent: () =>
          import('./features/trending/pages/trending/trending.component').then(
            (module) => module.TrendingComponent,
          ),
      },
      {
        path: 'content/movie/:tmdbId',
        title: movieMessages['pt-BR'].pageTitle,
        loadComponent: () =>
          import('./features/content/pages/movie/movie.component').then(
            (module) => module.MovieComponent,
          ),
      },
      {
        path: 'content/series/:tmdbId/season/:seasonNumber/episode/:episodeNumber',
        title: 'Episódio | Watchwise',
        loadComponent: () =>
          import('./features/content/pages/episode/episode.component').then(
            (module) => module.EpisodeComponent,
          ),
      },
      {
        path: 'content/series/:tmdbId/season/:seasonNumber',
        title: 'Temporada | Watchwise',
        loadComponent: () =>
          import('./features/content/pages/season/season.component').then(
            (module) => module.SeasonComponent,
          ),
      },
      {
        path: 'content/series/:tmdbId',
        title: 'Série | Watchwise',
        loadComponent: () =>
          import('./features/content/pages/series/series.component').then(
            (module) => module.SeriesComponent,
          ),
      },
    ],
  },
  {
    path: 'games/play/:gameType',
    pathMatch: 'full',
    redirectTo: '/home',
  },
  {
    path: 'games/ranking',
    pathMatch: 'full',
    redirectTo: '/home',
  },
  {
    path: 'games/day/:challengeDate',
    pathMatch: 'full',
    redirectTo: '/home',
  },
  {
    path: 'games',
    pathMatch: 'full',
    redirectTo: '/home',
  },
  {
    path: '**',
    loadComponent: () =>
      import('./layout/public-layout.component').then(
        (module) => module.PublicLayoutComponent,
      ),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./shared/not-found/not-found.component').then(
            (module) => module.NotFoundComponent,
          ),
      },
    ],
  },
  // /explore remains unassigned for the future public presentation page.
];
