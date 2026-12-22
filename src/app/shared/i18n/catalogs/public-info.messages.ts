export const publicInfoMessages = {
  helpTitle: 'Ajuda e contato',
  helpDescription: 'Respostas rápidas sobre sua conta, privacidade e comunidade, além dos canais para falar com a equipe Watchwise.',
  helpTopics: 'Tópicos de ajuda',
  contactTitle: 'Fale conosco',
  contactDescription: 'Não encontrou sua resposta? Escolha o canal certo para sua dúvida.',
  contactOperator: 'Responsável pelo atendimento do Watchwise · {name}',
  policies: 'Políticas',
  onThisPage: 'Nesta página',
  documentSections: 'Seções do documento',
  updatedAt: 'Atualizado em',
  googleUnavailable: 'No momento, a opção de entrar com o Google não está disponível.',
  documents: {
    terms: { title: 'Termos de Uso', subtitle: 'Regras para usar o serviço' },
    privacy: { title: 'Privacidade', subtitle: 'Como seus dados são tratados' },
    guidelines: { title: 'Diretrizes da comunidade', subtitle: 'O que você pode publicar' },
  },
  categories: {
    'conta-e-acesso': {
      title: 'Conta e acesso',
      description: 'Login, senha e exclusão da conta',
      questions: {
        free: { question: 'O Watchwise é gratuito?', answer: 'Sim. Na versão atual, o Watchwise é gratuito e não oferece pagamentos ou assinaturas.' },
        google: { question: 'Posso entrar com o Google?', answer: 'Sim. Você pode iniciar a autenticação com uma conta Google existente.' },
        password: { question: 'Esqueci minha senha. O que faço?', answer: 'Use o link “Esqueceu a senha?” na tela de login. Se a recuperação não estiver disponível, entre em contato com o suporte.' },
        deleteAccount: { question: 'Como excluo minha conta?', answer: 'Acesse Configurações e escolha a opção de exclusão da conta. A ação pede confirmação da senha.' },
      },
    },
    'privacidade-e-perfil': {
      title: 'Privacidade e perfil',
      description: 'Visibilidade, imagens e seus dados',
      questions: {
        profileVisibility: { question: 'Meu perfil é público?', answer: 'O perfil pode ser público ou privado. Confira e altere a visibilidade nas configurações do perfil.' },
        listVisibility: { question: 'Quem pode ver minhas listas?', answer: 'Cada lista pode ter sua própria visibilidade: pública, apenas seguidores ou privada.' },
        profileImages: { question: 'Como altero minha foto de perfil ou a imagem do banner?', answer: 'Edite seu perfil e informe uma URL de imagem que você tenha autorização para usar.' },
        exportData: { question: 'Posso baixar meus dados?', answer: 'A exportação de dados não está disponível no autoatendimento analisado. Use o canal de privacidade para fazer uma solicitação.' },
      },
    },
    'comunidade-e-denuncias': {
      title: 'Comunidade e denúncias',
      description: 'Spoilers, denúncias e moderação',
      questions: {
        report: { question: 'Como denuncio um conteúdo ou perfil?', answer: 'Abra o menu de opções do conteúdo ou perfil e escolha “Denunciar”. Informe apenas os detalhes necessários.' },
        afterReport: { question: 'O que acontece após denunciar?', answer: 'Uma pessoa autorizada revisa a denúncia manualmente. O envio não garante remoção ou prazo de resposta.' },
        spoiler: { question: 'Vi um spoiler sem aviso. O que faço?', answer: 'Denuncie o conteúdo. Comentários e resenhas podem ser marcados como spoiler.' },
        copyright: { question: 'Encontrei uma infração autoral.', answer: 'Envie avisos e contranotificações pelo canal de direitos autorais abaixo. Inclua o link ou a identificação do conteúdo e as evidências relevantes. A administração do Watchwise recebe e registra o pedido, identifica o conteúdo, solicita informações complementares quando necessário, analisa a solicitação e as evidências, determina as providências cabíveis, registra a decisão e comunica o resultado. O procedimento preserva a confidencialidade e protege as informações pessoais.' },
      },
    },
    'filmes-e-series': {
      title: 'Filmes e séries',
      description: 'Origem e correção de dados do catálogo',
      questions: {
        catalogSource: { question: 'De onde vêm as informações de filmes e séries?', answer: 'O Watchwise usa dados de catálogo fornecidos pelo TMDB. O serviço não é endossado nem certificado pelo TMDB.' },
        catalogCorrection: { question: 'Encontrei um dado incorreto.', answer: 'As informações vêm do catálogo do TMDB. Você pode consultar e sugerir correções diretamente na plataforma do catálogo.' },
      },
    },
  },
  contacts: {
    mail: { title: 'Suporte e dúvidas gerais', description: 'Problemas com sua conta, o aplicativo ou o uso do serviço.' },
    shield: { title: 'Privacidade e dados pessoais', description: 'Acesso, correção, exclusão ou cópia dos seus dados.' },
    flag: { title: 'Denúncias e recursos', description: 'Para quem não tem conta ou quer recorrer de uma decisão.' },
    copyright: { title: 'Direitos autorais', description: 'Notificações de infração e contranotificações.' },
  },
} as const;
