# SCIR — NIR CEMETRON

Versão preparada para publicação na Vercel com base PostgreSQL no Supabase. O navegador mantém apenas uma cópia de segurança; a fonte principal passa a ser a nuvem.

## Atualização de uma versão já publicada

Substitua no GitHub os arquivos antigos por todos os arquivos desta versão, preservando as pastas `api`, `lib` e `supabase`. Mantenha as variáveis já cadastradas na Vercel. A atualização 1.16.27 não exige novas variáveis nem alteração no SQL do Supabase. Após o envio ao GitHub, aguarde o deploy automático ou faça **Deployments → Redeploy**.

Esta versão inclui no Dashboard a área **Segurança e backup dos dados**, com estado da cópia local e da nuvem, teste de sincronização, exportação, importação e recuperação local.

### Versão 1.27.0 — assinatura eletrônica VIDaaS nos documentos

- Ao lado de cada **Gerar PDF** (SBAR, relatório do plantão, histórico, Meus plantões, informes, parecer/autorização, negativa, relatório gerencial) há o botão **Assinar com VIDaaS**: o SCIR gera o PDF no servidor (Chromium, mesma página da impressão) e devolve-o assinado (ICP-Brasil, PAdES `ETSI.CAdES.detached`).
- Rodapé "Documento assinado eletronicamente" em todas as páginas: nome, CPF parcial, data/hora, referência ao validar.iti.gov.br e numeração de páginas.
- No login, o SCIR pergunta se você autoriza a assinatura por 4, 8, 12 ou 24 horas (aprovação única no app VIDaaS, por PUSH). Se a autorização expirar, o pedido aparece e o documento é assinado assim que aprovar. Cada login tem a própria autorização.
- Só o hash SHA-256 do PDF vai ao VIDaaS; o token fica no servidor (Supabase). Ativação única pelo login principal (aba Assinatura VIDaaS).
- Ícones redesenhados com o conjunto Lucide (licença ISC, `assets/LICENSE-lucide.txt`) na tela e nos documentos: menu, módulos (pendências, transferências, avaliações, autorizações, negativas), e-mails, censo e listas de orientações. Os textos copiados para o WhatsApp mantêm os emojis.
- SBAR: o relatório detalhado segue em sequência ao SBAR (sem página forçada); ícone em "Pendências recebidas".
- Fontes do PDF no servidor: Liberation Sans (medidas da Arial) e Noto Color Emoji, ambas SIL OFL, em `lib/fonts`.

### Versão 1.26.0 — SBAR de passagem de plantão

- No topo: **Plantão recebido de** (plantonista do plantão encerrado anterior, de qualquer login) e **Pendências recebidas** (o que ficou em aberto nele), preenchidos sozinhos e editáveis. A consulta `/api/state?handoff=1` devolve só isso — o restante dos dados de cada login continua separado.
- Quadro **Atenção imediata** no topo: pendências e transferências externas paradas há 2 h ou mais e e-mails sem ciência nem resposta.
- **S** com a situação calculada: leitos livres no censo (e UTI), pendências em aberto, transferências aguardando, avaliações/exames a acompanhar.
- **R — Recomendações para o próximo plantão**: lista automática dos itens em aberto com o tempo de espera; o texto livre continua como "Relatório do plantão".
- **Plantão recebido por** (nome e horário; em branco sai linha para assinar) e botão **Copiar resumo para WhatsApp**.
- O "Resumo do plantão" (contagens) passou para o início da página detalhada, para a passagem caber na primeira página.

### Versão 1.25.0 — resumo do e-mail no WhatsApp

- Cada e-mail novo vira uma mensagem com remetente, destinatário, assunto, prévia do texto (até ~450 caracteres) e nomes dos anexos. Com mais de 5 de uma vez, os demais chegam numa lista única.
- O CallMeBot só envia texto: os arquivos anexos não são enviados (o conector 1.3 lê apenas os nomes deles).

### Versão 1.24.0 — aviso de e-mail no WhatsApp

- O servidor do SCIR não alcança o Zimbra (logs: tempo esgotado nas portas 993 e 443 — a SESAU bloqueia acessos de fora). Por isso quem vigia o e-mail é o **conector do Chrome 1.2**, no computador do NIR: a cada minuto confere o webmail e informa ao SCIR só remetente e horário dos e-mails novos.
- O servidor (`/api/whatsapp-relay`) envia o aviso pelo CallMeBot **somente com o plantão do login principal aberto**, só para e-mails recebidos depois do início do plantão e nunca duas vezes o mesmo e-mail. A mensagem traz remetente e horário, **nunca o assunto** (pode conter nome de paciente).
- Variáveis na Vercel: `WHATSAPP_PHONE` (ex.: +5569999999999) e `CALLMEBOT_APIKEY`. O token do conector é derivado do `SESSION_SECRET`.
- Painel “Aviso no WhatsApp” na Caixa de entrada (login principal): situação do servidor, do conector e do plantão, e mensagem de teste.

### Versão 1.23.2 — volta ao visual da 1.20 e correção da barra amarela

- Removida a “versão mais leve” (1.21): o visual volta a ser o da 1.20. Mantida apenas a correção que impede “Não informado” de quebrar linha no censo.
- Corrigida a faixa amarela vazia no topo: o aviso “Você está vendo os dados de…” só aparece ao consultar outro login.

### Versão 1.23.1 — gráficos no relatório para a gestão

- O relatório passa a ter gráficos: demanda por dia, registros por tipo (cores dos módulos), decisões regulatórias (negativas com hachura), origem da solicitação, perfil, unidades de origem, destinos, turno, plantonista e solicitações por hora do dia (pico destacado). Cada barra traz nome, quantidade e percentual escritos, legíveis impressos e por quem tem daltonismo.

### Versão 1.23.0 — estatística objetiva, em tempo real e relatório para a gestão

- Atualização automática a cada 20 segundos com a aba aberta e ao voltar para ela; indicador “Ao vivo” com o horário da última conferência.
- “Resumo do período” abre com uma frase objetiva (registros, plantões, taxa de autorização, transferências aguardando, pendências, tempo de resposta a e-mails, ocupação).
- Tela mais simples: período e datas à vista; demais filtros em “Mais filtros”; detalhamento por tipo/origem/destino, ocupação por setor e lista de registros recolhidos.
- Novo **Relatório para a gestão (PDF)**: indicadores do período, registros por tipo, origem da solicitação, perfil, turno, unidades de origem, destinos, faixa horária e produção por plantonista. Respeita os filtros e o escopo de logins; não contém nomes de pacientes.

### Versão 1.22.0 — dados separados por login

- Cada login tem os próprios dados: plantões, registros, relatório, SBAR, histórico, meus plantões, mensagens padrão, escalas, censo e ocupação do Hospub. No banco, o login principal continua na linha histórica (`nir-cemetron-principal`); os demais usam `nir-cemetron-principal:login:<usuário>`. Os dados existentes permanecem com o login principal, sem migração.
- A cópia local do navegador também é separada por login (chaves com sufixo `::<usuário>`), então dois logins no mesmo computador não se misturam.
- O login principal pode consultar os dados dos outros pelo seletor “Ver dados de”, **somente leitura** (o servidor recusa gravação em outro login), e ver a estatística de “Todos os logins”.
- Avisos de e-mail por plantão e por login: cada plantão recebe os avisos dos e-mails chegados desde o seu início, mesmo com mais de um plantão aberto. Login comum só lista e altera avisos próprios. A caixa do NIR continua sendo uma só.

### Versão 1.21.0 — estatística ao vivo e visual mais leve

- **Estatística conta o plantão em andamento sempre:** ao abrir a aba e a cada minuto com ela aberta, confere a versão mais recente na nuvem (somente leitura) e inclui registros salvos em outro computador. Nunca substitui os dados nem os formulários da tela. O plantão aberto prevalece sobre uma cópia arquivada com o mesmo id.
- **Painel “Plantão em andamento — agora”:** registros (com média dos plantões encerrados nos últimos 30 dias), pendências, transferências aguardando, decisões, avaliações/exames, e-mails sem resposta, tempo médio de resposta, duração do plantão e último registro.
- **Novos indicadores no resumo executivo:** tempo médio de resposta a e-mails e horário de pico das solicitações.
- **Visual mais leve:** menos negrito, censo e totais com cabeçalhos claros, indicadores sem maiúsculas nem enfeites, e-mail atrasado só com faixa lateral. Funções e PDFs inalterados.

### Versão 1.20.1 — documentos com o plantonista do plantão

- PDFs de avaliação, exame, transferência externa, autorização e negativa, seus textos copiados e o SBAR passam a identificar o **plantonista registrado no início do plantão** (nome e CRM do campo “Plantonista”), em vez do nome e CRM fixos no código. Sem plantonista informado, mantém a identificação anterior. Layout dos documentos inalterado.

### Versão 1.20.0 — nova identidade visual (somente tela)

- Fonte IBM Plex Sans hospedada no próprio site (`assets/fonts`, licença OFL): 1/l/I bem distintos, zero sem corte.
- Fundo frio, painéis com bordas suaves, contadores dos módulos com faixa de cor e números grandes, plantão em andamento destacado em verde, tabelas com cabeçalho claro, campos com foco visível.
- Tudo em `assets/scir-theme.css`, dentro de `@media screen`: funções, impressão e PDFs não foram alterados.

### Versão 1.19.0 — três logins e botões padronizados

- Até **três usuários** (o principal e mais dois), cada um com a própria senha, nas variáveis da Vercel:
  `ADMIN_USERNAME` / `ADMIN_PASSWORD` (principal), `ADMIN_USERNAME_2` / `ADMIN_PASSWORD_2` e `ADMIN_USERNAME_3` / `ADMIN_PASSWORD_3`.
  Também aceita `ADMIN_PASSWORD_HASH_2` / `_3` no lugar da senha. Usuário sem senha fica desativado.
  Trocar a senha de um usuário encerra só as sessões dele; remover as variáveis encerra o acesso dele.
- Cada registro mostra **quem registrou** e **quem alterou por último**.
- Novo padrão visual único de botões (`assets/scir-buttons.css`): mesma altura, cantos, fonte e estados; a cor indica a função.

### Versão 1.18.0 — e-mail vira registro, alerta de pendência e publicação protegida

- **Criar registro a partir do e-mail:** botão no leitor e nos avisos. Abre o Novo registro com horário do e-mail, origem (CRUE/CEREL quando aparece no remetente/assunto) e um resumo no status; o registro guarda o vínculo e mostra “E-mail de origem” para reabrir a mensagem. Ao salvar, o aviso pendente é marcado como lido.
- **Alerta de e-mail sem resposta:** após 30 min sem resposta ou ciência, o aviso fica vermelho, mostra há quanto tempo está parado e toca o alerta uma vez. O Dashboard e o Relatório do plantão mostram o **tempo médio de resposta**.
- **Publicação protegida:** a Vercel roda `npm test` antes de publicar (`ignoreCommand`); se algum teste falhar, a versão anterior continua no ar. O GitHub Actions também roda os testes a cada envio.
- Node fixado em 22.x.

### Versão 1.17.3 — leitura pelo webmail (HTTPS) quando o IMAP está bloqueado

- O diagnóstico mostrou que a SESAU aceita a conexão na porta 993, mas não responde ao TLS para a nuvem. O servidor agora usa o webmail (HTTPS, porta 443) com a mesma senha configurada, para listar, abrir e-mails e gerar os avisos do plantão. O IMAP volta a ser tentado a cada 10 minutos.
- `sanitize-html` fixado em 2.17.0: a versão 2.18 depende de um `htmlparser2` só-ESM que quebra no Node 26 da Vercel (`ERR_REQUIRE_ESM`).
- O diagnóstico testa também o login e a leitura pelo webmail HTTPS.

### Versão 1.17.2 — leitor do servidor não derruba mais a função

- A função `/api/email-message` quebrava ao carregar na Vercel (`FUNCTION_INVOCATION_FAILED`), antes mesmo de consultar o Zimbra. As bibliotecas de decodificação agora são carregadas só ao abrir um e-mail, com `postal-mime` como alternativa se o `mailparser` falhar.
- O diagnóstico informa o estado das bibliotecas de leitura.

### Versão 1.17.1 — diagnóstico do servidor de e-mail

- Botão **Diagnosticar servidor** na Caixa de entrada: testa variáveis, banco, senha protegida, DNS, porta 993, certificado e login IMAP, e mostra em qual passo para.
- Falhas inesperadas da função passam a responder com o motivo, em vez de um erro 500 vazio.

### Versão 1.17.0 — leitura de e-mails e Caixa de entrada

- Corrige o “Não foi possível carregar o e-mail”: funções na região São Paulo (`gru1`), limite de 12 s para conectar ao Zimbra e erro real exibido (senha, rede, DNS, certificado).
- Leitura alternativa pelo conector do Chrome (v1.1.0), usando o webmail já logado no computador quando o servidor não alcança o Zimbra. Somente leitura.
- Nova tela **Caixa de entrada** com as 40 mensagens recentes, busca e filtro de não lidos.
- Variável opcional `ZIMBRA_TLS_CA` para a cadeia de certificado da SESAU.

### Versão 1.16.27 — estatísticas durante o plantão

- Inclui por padrão o plantão em andamento e os plantões encerrados, sem precisar encerrar para atualizar as estatísticas.
- Recalcula os indicadores, gráficos, rankings e tabela imediatamente após salvar, editar ou excluir registros, salvar o censo ou iniciar/encerrar um plantão nesta sessão.
- Atualiza a produtividade de e-mails após cada consulta automática e mudança de situação do e-mail. O monitor existente consulta aproximadamente a cada 10 segundos durante o plantão.
- Adiciona o filtro **Situação do plantão**: todos, em andamento ou encerrados. Mantém os demais filtros.
- Identifica dados parciais do plantão ativo no resumo, na tabela e no Excel. Os cálculos de ocupação usam também os censos manuais já salvos durante o plantão ativo.
- Ao encerrar, usa apenas o registro arquivado: o plantão e seus registros/censos não são somados novamente. Plantões diferentes na mesma data permanecem separados.
- Consultar estatísticas não grava nem modifica o histórico ou o SBAR. Campos de formulário ainda não salvos não entram nos indicadores.
- A atualização imediata usa os dados da sessão aberta. Esta versão não acrescenta sincronização automática de alterações feitas em outra sessão ou dispositivo; mantém o mecanismo de nuvem existente.
- Sem novas dependências, migração SQL ou novas variáveis de ambiente. Pacote preparado para atualizar a publicação existente; não publicado automaticamente.

### Versão 1.16.26 — texto de e-mail e anexos (somente leitura)

- `Abrir e-mail` nos avisos existentes abre texto completo, destinatários e anexos.
- HTML sanitizado sem conteúdo ativo, estilos externos ou imagens remotas. Alternativa em texto simples.
- Download com verificação SHA-256 e fragmentos de até 3 MB para respeitar o tamanho de resposta da hospedagem. PDFs e imagens comuns oferecem pré-visualização; se o navegador não suportar, utilize Baixar.
- Mensagens MIME de até 25 MB e texto + HTML até 2 MB. Mensagens maiores devem ser consultadas no webmail; o leitor não trunca silenciosamente.
- Consulta apenas à INBOX, com sessão autenticada. Mensagens movidas/excluídas podem ficar indisponíveis. Novos avisos guardam UID/UIDVALIDITY; anteriores usam Message-ID e data para evitar abrir outra mensagem.
- Não marca a mensagem como lida no Zimbra. As ações manuais de acompanhamento existentes no SCIR permanecem independentes. Não envia respostas nem dados ao ChatGPT.
- Corpo e anexos ficam apenas na memória durante a consulta, sem cópia no estado ou backup. Baixar salva no dispositivo por ação do usuário.
- Sem migração SQL, sem redefinir senha ou SESSION_SECRET. Publicar todos os arquivos, incluindo dependências, APIs e assets novos. Não foi realizado deploy nem acesso à caixa real nesta entrega.
- Homologação após publicar: entrar, abrir aviso recebido, conferir texto/acentos, visualizar PDF/imagem, baixar e conferir anexo; testar no iPad. Testes automatizados usam e-mails sintéticos.

### Versão 1.16.25 — histórico SBAR por data

- Preserva os campos, as informações e o padrão visual do formulário, do relatório e do PDF do SBAR atual.
- Acrescenta **Histórico SBAR** à mesma aba, com consulta individual pela data do plantão e filtro por turno.
- Mantém separados os plantões realizados na mesma data.
- Salva os últimos campos preenchidos ao encerrar o plantão, mesmo sem clicar novamente em **Gerar/Atualizar SBAR**.
- Arquiva o SBAR, os registros, o resumo de e-mails e o censo daquele momento; novos plantões não alteram as informações arquivadas.
- Abre o relatório histórico completo em modo de consulta, com **Copiar SBAR** e **Gerar PDF / Imprimir** no mesmo padrão já utilizado.
- Inclui o histórico no salvamento local, na sincronização e nos backups existentes.
- Permite consultar os plantões anteriores a esta atualização a partir dos dados efetivamente arquivados. Informações antigas não salvas não são preenchidas com dados do plantão atual.
- Mantém o login e as integrações existentes. Não exige nova tabela, novo SQL ou novas variáveis de ambiente.

**Como usar:** encerre o plantão normalmente. Na aba **Relatório SBAR**, vá a **Histórico SBAR**, selecione a data e clique em **Consultar SBAR** no plantão desejado.

### Versão 1.16.24 — acesso exclusivo para um usuário autorizado

- Reintroduz uma página de login institucional e responsiva, sem expor a senha no pacote ou no navegador.
- Mantém um único usuário configurado pelas variáveis protegidas `ADMIN_USERNAME` e `ADMIN_PASSWORD` da Vercel.
- Protege no servidor a sincronização, os registros, as configurações do Zimbra e as notificações de e-mail; a tela de login não é apenas uma camada visual.
- Usa sessão de 24 horas em cookie `HttpOnly`, `SameSite=Strict` e `Secure` no ambiente publicado.
- Limita tentativas repetidas de login e devolve mensagens genéricas para credenciais inválidas.
- Adiciona o botão **Sair do sistema** ao menu lateral e bloqueia novamente a interface quando a sessão expira.
- Preserva integralmente a base do Supabase, o backup local e a cópia de recuperação; entrar ou sair não apaga dados.
- Não exige alteração no SQL do Supabase.

### Versão 1.16.23 — responsividade e menu lateral recolhível

- Adiciona ao menu lateral um botão de três barras para recolher ou expandir a navegação em computadores.
- Mantém o botão de três barras no cabeçalho de tablets e celulares, com abertura do menu em painel lateral.
- Salva no navegador a preferência de menu recolhido ou expandido, sem alterar os registros do SCIR.
- Permite que o conteúdo central encolha corretamente, evitando cortes quando o menu lateral está visível.
- Torna filtros, indicadores, gráficos, cartões de ocupação e rankings da aba **Estatísticas** adaptativos à largura disponível.
- Preserva a rolagem horizontal somente nas tabelas extensas, mantendo os demais indicadores integralmente visíveis.

### Versão 1.16.22 — estatísticas de ocupação pelo censo da dashboard

- Reestrutura a aba **Estatísticas** com resumo executivo, evolução da demanda, decisões regulatórias, transferências externas, avaliações/exames e rankings.
- Adiciona filtros específicos para situação da transferência e para avaliações ou exames, além de atalhos de período.
- Usa exclusivamente os registros manuais do **Censo diário da dashboard** como fonte de disponibilidade de leitos.
- Considera **91 leitos operacionais** conforme o quadro de referência aprovado e calcula `ocupados = operacionais − disponíveis`.
- Exibe a taxa média de ocupação consolidada, o último censo completo e taxas por setor quando existe correspondência segura entre capacidade e campo do censo.
- Mantém como **N/D** os setores sem capacidade informada ou sem campo próprio no censo, sem criar estimativas artificiais.
- Desconsidera censos incompletos ou acima da capacidade no cálculo consolidado e informa a qualidade dos dados ao usuário.
- Inclui os indicadores e a tabela de ocupação na exportação para Excel.

### Versão 1.16.21 — relatório detalhado contínuo no SBAR

- Mantém integralmente a primeira página aprovada, incluindo o **Resumo do plantão** dentro da seção **R** e a frase de continuidade.
- Remove a quebra forçada entre avaliações/exames e autorizações, deixando todos os grupos ocuparem continuamente o espaço disponível.
- Mantém cada registro íntegro e muda de página apenas quando o espaço restante for insuficiente.
- Inclui o bloco **Encerramento do plantão** com a orientação padronizada para confirmação das vagas e acompanhamento das pendências.
- Mantém no rodapé a identificação do médico à esquerda e a data e o horário de emissão à direita.

### Versão 1.16.20 — novo PDF do SBAR

- Aplica ao PDF do SBAR a identidade visual aprovada do SCIR, com a logo oficial do CEMETRON e cartões com bordas arredondadas.
- Mantém na primeira página as seções **S**, **B**, **A** e **R**, incluindo o **Resumo do plantão** dentro da seção **R**.
- Encerra a primeira página com a frase **“Relatório detalhado do plantão nas próximas páginas.”**.
- Inicia a segunda página pela **Produtividade de e-mails**, seguida das pendências, transferências externas e avaliações/exames.
- Reserva a página seguinte para autorizações e negativas, preservando as cores de cada grupo.
- Aguarda o carregamento de todas as logos antes de abrir a impressão, evitando cabeçalhos incompletos no PDF.

### Versão 1.16.19 — aprimoramento visual do censo

- Recupera o padrão visual em cards para Infectologia e Clínica Médica, mantendo as três colunas **Setor**, **Leitos disponíveis** e **Enf/Leito**.
- Substitui a aparência de planilha por linhas leves, espaçamento maior, tags de disponibilidade e identificação visual dos setores.
- Restaura a janela própria de preenchimento, com data, hora, responsável, totais automáticos e observações.
- Posiciona as observações abaixo dos dois cards no resumo da dashboard.
- Mantém o conteúdo de **Enf/Leito** em todos os fluxos já existentes.

### Versão 1.16.18 — arquivo independente sem reutilização da visualização anterior

- Consolida o censo da dashboard com três colunas visíveis: **Setor**, **Leitos disponíveis** e **Enf/Leito**.
- Distribui esta versão em arquivo HTML e pacote com nomes exclusivos, evitando a reabertura da versão anterior chamada “Index 2”.

### Versão 1.16.17 — coluna Enf/Leito sempre preenchível

- Corrige definitivamente a tabela do censo da dashboard para exibir, em cada bloco, **Setor | Leitos disponíveis | Enf/Leito**.
- Mantém um campo livre de preenchimento na coluna **Enf/Leito** em todas as linhas, sem bloqueio condicionado ao quantitativo de vagas.
- Preserva o conteúdo de **Enf/Leito** no salvamento, histórico, SBAR, sincronização e backup.

### Versão 1.16.16 — censo preenchível diretamente na dashboard

- Transforma o censo da dashboard em uma tabela operacional preenchível, sem necessidade de abrir uma janela separada.
- Organiza **Infectologia** e **Clínica Médica** lado a lado, seguindo a lógica visual do modelo fornecido.
- Mantém as colunas **Setor**, **Leitos disponíveis** e **Enf/Leito**, com totais automáticos por bloco e total geral.
- Integra data, hora, responsável, observações e salvamento no histórico do plantão, preservando os dados anteriores.
- Mantém o layout responsivo em celulares e tablets, empilhando os blocos quando necessário.

### Versão 1.16.15 — tabela do censo com três colunas

- Padroniza a tabela do censo com as colunas **Setor**, **Leitos disponíveis** e **Enf/Leito**.
- Mantém o preenchimento da quantidade e da identificação da enfermaria ou do leito em cada setor.
- Preserva a compatibilidade com os censos e backups já registrados.

### Versão 1.16.14 — censo manual no padrão da Ocupação Hospub

- Reorganiza o Censo diário inicial em uma tabela operacional única, próxima ao padrão visual da **Ocupação Hospub**.
- Exibe, por setor, **Leitos disponíveis** e **Enf/Leito**, permitindo identificar as vagas que podem ser cedidas.
- Adiciona indicadores de Infectologia, Clínica Médica e total geral, além dos subtotais por área.
- Mantém a descrição dos leitos no SBAR, histórico, texto copiado, sincronização e backup.

### Versão 1.16.13 — quantidade e identificação dos leitos livres

- Cria duas colunas distintas por clínica: **Nº de leitos livres** e **Quais leitos estão disponíveis**.
- A primeira recebe somente a quantidade, como `2`; a segunda identifica os leitos, como `201, 202`.
- Mantém a identificação dos leitos no Dashboard, no SBAR, no histórico e no texto copiado do censo.

### Versão 1.16.12 — duas colunas de disponibilidade

- Mantém duas informações distintas para cada clínica: **Nº de vagas disponíveis** e **Nº do leito disponível**.
- A primeira coluna registra a quantidade de vagas; a segunda identifica o número do leito, como `201` ou `201, 202`.
- O campo de número do leito permanece habilitado somente quando houver ao menos uma vaga.

### Versão 1.16.11 — identificação dos leitos disponíveis

- Separa, no Censo diário, o **número de vagas disponíveis** da identificação dos **leitos disponíveis**.
- Habilita o campo de identificação dos leitos somente quando o setor possui uma ou mais vagas.
- Exibe os leitos informados no Dashboard, no SBAR, no histórico do plantão e no texto copiado do censo.
- Mantém compatibilidade com censos e backups anteriores, sem perda dos quantitativos já registrados.

### Versão 1.16.10 — identidade oficial nos documentos

- Substitui a logomarca anterior pela imagem oficial do **CEMETRON — Centro de Medicina Tropical de Rondônia**, em maior resolução.
- Insere a logo centralizada no cabeçalho dos PDFs de avaliação, exame, transferência externa, autorização e negativa.
- Mantém o título, a identificação **NIR CEMETRON** e a faixa de cor correspondente a cada tipo de documento.
- Preserva a estética, os dados e as ações de copiar e gerar PDF/imprimir já existentes.

### Versão 1.16.9 — documentos de transferência e simetria do Dashboard

- Atualiza a situação da transferência externa para **Autorizada** ou **Aguardando**.
- Mantém E-mail/RegulaRO e protocolo nos casos que estão aguardando, com migração automática dos registros anteriores.
- Adiciona **Copiar** e **Gerar PDF / Imprimir** ao cartão de transferência externa.
- Aplica a identidade roxa do módulo aos detalhes e ao documento, com tags verde para Autorizada e amarela para Aguardando.
- Alinha os seis indicadores do Dashboard na mesma linha, com dimensões, tipografia e espaçamento uniformes em telas amplas.

### Versão 1.16.8 — transferências externas separadas

- Separa **Transferências externas** de **Avaliações / Exames** nos registros, Dashboard, histórico, estatísticas e SBAR.
- Permite classificar a situação da transferência externa.
- Para solicitações, registra o meio (**E-mail** ou **RegulaRO**) e exige o protocolo quando o RegulaRO for selecionado.
- Para transferências autorizadas, registra destino e **Enfermaria/Leito**.
- Migra automaticamente as transferências antigas para a nova categoria, sem perda de dados.

### Versão 1.16.7 — padronização visual do SBAR

- Padroniza as tags **INFECTO** e **INFECTO/PPL** em verde-claro.
- Altera a tag **CM** para azul-claro.
- Mantém as mesmas cores na visualização e na impressão/PDF do SBAR.
- Corrige o rótulo **HD/PROBLEMAS** para **HD/Problemas** em todas as páginas do SBAR.

### Versão 1.16.6 — Masculina 2 - PPL no censo

- Inclui **Masculina 2 - PPL** na seção Infectologia do **Censo diário**.
- Disponibiliza o campo no formulário de registro e na visualização consolidada do Dashboard.
- Integra o novo setor aos totais, ao histórico, ao SBAR e às exportações.
- Mantém os censos anteriores compatíveis, deixando o novo campo em branco até o próximo preenchimento.

### Versão 1.16.5 — totais do censo diário

- Adiciona uma linha **TOTAL** ao final das colunas de Infectologia e Clínica Médica no **Censo diário**.
- Soma automaticamente os leitos disponíveis informados em cada grupo, considerando zero como valor válido.
- Mantém o total como **—** enquanto nenhum quantitativo tiver sido informado.
- Utiliza o mesmo padrão visual dos totais da tabela **Ocupação Hospub**.

### Versão 1.16.4 — perfil do paciente

- Adiciona ao **Novo registro** a seleção obrigatória do perfil do paciente: Enfermaria, Isolamento, UTI ou Pronto Atendimento.
- Exibe o perfil em tags coloridas: Enfermaria em verde, Isolamento em roxo, UTI em vermelho e Pronto Atendimento em laranja.
- Inclui o perfil nos cartões, documentos, SBAR, relatórios, histórico e exportações PDF/Excel.
- Adiciona filtro e consolidação por perfil do paciente na aba **Estatísticas**.
- Mantém os registros anteriores compatíveis, exibindo **Não informado** quando o perfil ainda não estiver cadastrado.

### Versão 1.16.3 — cores das origens e opção N/A

- Ajusta as tags para **CRUE em vermelho**, **CEREL em laranja**, **Interna em verde** e **Direta em azul**.
- Adiciona a opção **N/A** em cinza e a mantém selecionada por padrão quando nenhuma origem específica é informada.
- Exibe como **N/A** os registros anteriores que ainda não possuem origem da solicitação cadastrada.
- Inclui N/A nos filtros e consolidações da aba **Estatísticas**.

### Versão 1.16.2 — origem da solicitação e ajustes visuais

- Adiciona ao **Novo registro** a seleção obrigatória da origem da solicitação: CRUE, CEREL, Interna ou Direta.
- Exibe cada origem como uma tag com cor própria nos cartões, relatórios, histórico e estatísticas.
- Inclui filtro e consolidação por origem da solicitação na aba **Estatísticas**.
- Padroniza as setas dos campos de seleção e centraliza o conteúdo dos botões.
- Mantém registros anteriores compatíveis, identificando a origem ainda não registrada como **Não informada**.

### Versão 1.16.1 — destino assistido em todos os registros

- Disponibiliza as opções de destino do CEMETRON em todos os tipos de registro, mantendo o preenchimento livre.
- Unifica enfermaria e leito em um único campo **Enfermaria/Leito** nas autorizações.
- Mantém compatibilidade com registros criados na versão anterior.

### Versão 1.16.0 — cadastro assistido de transferências

- Adiciona sugestões de unidades de origem, mantendo o campo livre para outras unidades.
- Nas autorizações de transferência/internação, oferece os destinos do CEMETRON previamente cadastrados.
- Inclui a identificação da enfermaria e do leito nas autorizações.
- Leva destino, enfermaria e leito para os cartões, relatórios, histórico, SBAR e documentos de autorização.
- Remove **Autorização de transferência** da barra lateral e mantém a função dentro de **Novo registro**.

### Versão 1.15.0 — estatísticas dos plantões

- Cria a aba **Estatísticas**, baseada exclusivamente no histórico de plantões encerrados.
- Adiciona filtros combináveis por período, tipo de plantão, plantonista, categoria do registro, origem, destino e busca textual.
- Exibe plantões analisados, registros, média por plantão, e-mails recebidos e tratados e atualizações do censo.
- Apresenta distribuição por categoria, evolução diária, principais unidades de origem e destinos e detalhamento dos registros.
- Exporta todos os resultados filtrados para Excel.

### Versão 1.14.0 — módulo de escalas

- Substitui o acesso direto ao Google Drive por uma página interna **Consultar escalas**.
- Permite cadastrar, editar, abrir e excluir links individuais, identificados por nome e competência ou setor.
- Inclui os links cadastrados na cópia local, na sincronização em nuvem e nos arquivos de backup.
- Mantém **Segurança e backup dos dados** abaixo do módulo **Censo diário**.

### Versão 1.13.2 — organização do Dashboard

- Renomeia o link da barra lateral para **Consultar escalas**.
- Move **Segurança e backup dos dados** para depois do módulo **Censo diário**.

### Versão 1.13.1 — acesso às escalas

- Adiciona à barra lateral o link **Escalas CEMETRON**, que abre a pasta institucional no Google Drive em uma nova aba.

### Versão 1.13.0 — diagnóstico da nuvem e central de backup

- Corrige valores do Supabase colados com espaços, aspas ou com o caminho `/rest/v1` incluído na URL.
- Faz uma segunda tentativa automática em falhas transitórias e aplica tempo-limite às consultas.
- Mostra a causa específica da falha sem revelar URL completa, chave ou outros dados sensíveis.
- Preserva a cópia local quando ela for mais recente que a versão encontrada na nuvem.
- Cria no Dashboard a área **Segurança e backup dos dados**, com datas das últimas gravações local e remota.
- Adiciona o botão **Testar sincronização**.
- Exporta backups identificados e mantém compatibilidade com os arquivos JSON antigos.
- Antes de importar, baixa automaticamente um backup do estado atual e mantém uma cópia de recuperação no navegador.

### Versão 1.12.2 — texto do PDF SBAR

- Corrige a observação para **“Relatório detalhado do plantão nas próximas páginas.”**

### Versão 1.12.1 — sincronização corrigida e proteção local

- Corrige a autenticação da base para chaves novas `sb_secret_`, enviadas
  somente pelo cabeçalho `apikey`, conforme o padrão atual do Supabase.
- Mantém compatibilidade com chaves legadas `service_role` em formato JWT.
- Cada alteração é salva primeiro no navegador e preserva uma cópia local
  anterior para recuperação.
- Uma base remota vazia não substitui automaticamente dados locais existentes;
  o conteúdo local é reenviado para a nuvem.
- O botão **Recuperar cópia local anterior** permite restaurar a versão local
  imediatamente anterior sem perder o estado atual.
- Se a nuvem falhar, o SCIR continua funcionando com os dados locais e tenta
  sincronizar novamente a cada 15 segundos.
- A faixa de status informa que os dados locais estão protegidos enquanto a
  sincronização estiver pendente.

### Versão 1.12 — acesso direto sem login

- A página de login e o botão **Sair** foram removidos.
- O SCIR abre diretamente no Dashboard e carrega a base integrada sem cookie de sessão.
- Sincronização, notificações de e-mail e configuração do Zimbra funcionam sem autenticação prévia no SCIR.
- `ADMIN_USERNAME` e `ADMIN_PASSWORD` deixaram de ser necessários na Vercel.
- `SESSION_SECRET` continua obrigatório exclusivamente para criptografar a senha do Zimbra.

### Versão 1.2 — celular e tablet

- Menu lateral recolhível com fundo de proteção e fechamento automático ao navegar.
- Formulários e botões com áreas de toque ampliadas.
- Reorganização de painéis, indicadores e ações para telas estreitas.
- Tabelas com rolagem horizontal por toque.
- Calendário mensal convertido automaticamente em agenda no celular.
- Compatibilidade com áreas seguras de iPhone/iPad e prevenção de zoom involuntário em campos.

### Versão 1.3 — identidade institucional e login

- Nova página de login institucional, responsiva e com melhor hierarquia visual.
- Logo oficial do CEMETRON no login, menu lateral e cabeçalho móvel.
- Opção para mostrar ou ocultar a senha.
- Mensagens de autenticação acessíveis e indicação visual durante a entrada.

### Versão 1.4 — produtividade no plantão

- Bloco de notas na Dashboard, sincronizado com a base integrada.
- Cadastro de mensagens padrão com ações de copiar, editar e excluir.
- Lembrete de registro do ponto de entrada ao iniciar um novo plantão.
- Lembrete de registro do ponto de saída ao encerrar o plantão.

### Versão 1.5 — notificações do Zimbra

- Sino de notificações com contador no computador, tablet e celular.
- Alerta visual no formato “Novo e-mail recebido”, com remetente, assunto e horário.
- Histórico recente de e-mails no Dashboard e no centro de notificações.
- Atualização automática a cada 10 segundos enquanto o SCIR está aberto.
- Deduplicação automática por mensagem.
- Armazenamento mínimo: nenhum corpo de e-mail ou anexo é enviado ao SCIR.

### Versão 1.6 — configuração simplificada

- Consulta direta ao Zimbra pelas funções da Vercel.
- Não depende de Docker, computador ligado, Terminal ou monitor externo.
- Servidor e usuário do e-mail já configurados.
- Tela interna “Configurar e-mail”: basta informar a senha uma única vez.
- Teste da conexão antes da ativação.
- Senha protegida com AES-256-GCM e nunca devolvida ao navegador.
- Usa a tabela `app_state` já existente; não exige nova migração do Supabase.
- Alerta sonoro curto para cada e-mail novo, ativado por padrão.
- Controle no centro de notificações para silenciar ou reativar o som.
- E-mails ainda não tratados recebem tag amarela `Pendente` e destaque amarelo suave.
- `Marcar como lida` altera o cartão para azul e mostra a tag `Lido`.
- Depois disso, `Marcar como respondido` altera o cartão para verde e mostra a tag `Respondido`.
- Os status `Lido` e `Respondido` são sincronizados entre os dispositivos conectados ao SCIR.

### Versão 1.7 — acompanhamento por plantão

- Alerta sonoro mais alto, com três tons, para facilitar a percepção durante o plantão.
- Resumo no Dashboard com a quantidade de e-mails `Pendentes`, `Lidos` e `Respondidos`.
- E-mails respondidos saem da lista em acompanhamento e permanecem disponíveis em **Ver todas → Histórico**.
- O monitoramento do Zimbra começa somente ao iniciar um plantão e atualiza a
  caixa aproximadamente a cada 10 segundos enquanto o SCIR permanece aberto.
- Ao encerrar o plantão, as consultas e os alertas de novos e-mails são interrompidos.
- Ao iniciar o plantão seguinte, o sistema considera apenas os e-mails que chegarem a partir daquele momento.

### Versão 1.7.1 — campo ampliado no SBAR

- O campo **Vagas disponíveis** passou a aceitar texto longo e possui o mesmo
  tamanho dos demais campos descritivos do relatório SBAR.

### Versão 1.7.2 — padronização reforçada do SBAR

- Os quatro campos descritivos do SBAR usam explicitamente a mesma classe,
  quantidade de linhas, altura e possibilidade de redimensionamento.

### Versão 1.8 — histórico de e-mails por plantão

- Cada nova notificação de e-mail é vinculada ao plantão em que foi recebida.
- As contagens, a lista em acompanhamento e **Ver todas → Histórico** exibem
  somente os e-mails do plantão atual, inclusive depois de seu encerramento.
- E-mails pendentes, lidos ou respondidos de plantões anteriores não aparecem
  no plantão seguinte.

### Versão 1.9 — produtividade do plantão

- O relatório do plantão registra os totais de e-mails recebidos, respondidos
  e classificados como `Ciente 👍🏻`.
- `Ciente 👍🏻` é um desfecho final em roxo para mensagens que não exigem
  resposta; após a leitura, pode ser escolhido no lugar de `Respondido`.
- Cada atualização do censo realizada durante o plantão é preservada com data,
  hora, responsável, disponibilidade informada e observações.
- Os indicadores e as atualizações do censo aparecem na tela do relatório, no
  histórico de plantões e nas exportações PDF e Excel.

### Versão 1.10 — edição das ações dos e-mails

- Cada cartão de e-mail possui o campo **Editar ação**, com as opções
  `Pendente`, `Lido`, `Respondido` e `Ciente 👍🏻`.
- Um e-mail respondido ou ciente pode ser corrigido para qualquer outro status.
- Ao retornar para `Pendente` ou `Lido`, o e-mail reaparece automaticamente em
  **Em acompanhamento** e as contagens de produtividade são recalculadas.
- A alteração permanece restrita ao histórico do mesmo plantão e é sincronizada
  entre os dispositivos conectados ao SCIR.

### Versão 1.11.6 — alerta de paciente em Sala Vermelha

- Em **PA/Sala Vermelha** e **Sala Vermelha Isolamento**, a coluna
  **Pacientes internados** fica vermelha e recebe o símbolo `⚠` quando o total
  for maior que zero.
- Quando o setor estiver vazio, o indicador permanece verde e sem alerta.
- O alerta utiliza exatamente o mesmo desenho, tamanho e espaçamento do símbolo
  já exibido na taxa de ocupação máxima.

### Versão 1.11.5 — alerta de lotação e tags configuráveis

- Setores com taxa de ocupação igual ou superior a 100% exibem o símbolo `⚠`
  dentro da coluna **Taxa de ocupação**.
- O botão **Configurar leitos e tags** permite escolher individualmente a tag
  assistencial de cada setor.
- Opções disponíveis: sem tag, `INFECTO`, `CM`, `INFECTO/CM`,
  `INFECTO/PPL` e `PPL`.
- A escolha é salva na nuvem junto com a configuração de leitos.
- Masculina 2 passa a usar inicialmente a tag `INFECTO/PPL`.

### Versão 1.11.4 — destaque visual dos setores críticos

- Linhas de PA receberam fundo amarelo suave.
- Linhas de Sala Vermelha receberam fundo vermelho suave, inclusive
  **PA/Sala Vermelha**.
- Linhas de UTI receberam fundo laranja suave.
- Uma faixa lateral mais intensa reforça cada categoria sem prejudicar a
  leitura das tags e dos indicadores.

### Versão 1.11.3 — simetria e identificação assistencial

- O status do conector, a última atualização e o botão de atualização possuem
  agora a mesma largura, altura, alinhamento e raio de borda.
- Cada setor recebeu sua tag assistencial: `INFECTO`, `CM` ou `INFECTO/CM`.
- As tags usam cores próprias e permanecem alinhadas ao nome do setor em todas
  as linhas da tabela.

### Versão 1.11.2 — leitura de setores sem pacientes

- Corrigida a consulta de setores como **PA/Observação** quando o Hospub mostra
  somente `Lista de Pacientes - (0)`, sem repetir o nome da clínica no título.
- A mensagem `Nenhum paciente encontrado para a busca` passa a ser reconhecida
  como total zero válido.
- Uma falha isolada deixa de interromper toda a atualização: o conector segue
  para os setores seguintes e sinaliza atualização parcial.
- Setores ainda não lidos agora mostram `Aguardando Hospub`, em vez de zero.
- Os quatro ícones dos indicadores foram centralizados e padronizados em
  proporção e espessura de traço.
- A tabela de ocupação agora possui uma linha final `TOTAL`, com leitos
  operacionais, pacientes internados, leitos disponíveis e taxa consolidada.

### Versão 1.11.1 — correção de ativação do conector Hospub

- O conector agora se ativa automaticamente na página do Hospub ao receber uma
  solicitação do SCIR, sem depender apenas da injeção feita ao atualizar a aba.
- A tela **Consulta por Clínica** também é localizada quando o Hospub a carrega
  dentro de um quadro interno.
- Se houver mais de uma aba do Hospub aberta, o conector prioriza aquela que já
  está exibindo a seleção de clínicas.
- As mensagens de erro agora diferenciam aba ausente, permissão do Chrome e
  extensão desatualizada.

### Versão 1.11 — módulo Ocupação Hospub

- Novo módulo independente **Ocupação Hospub**, sem alterar o censo manual já
  existente na Dashboard.
- O conector do Chrome percorre automaticamente as clínicas do Visual Hospub,
  incluindo todas as opções iniciadas por `PA`.
- As opções `Todas`, `Teste Hospub Clínica` e `XXXXXXX` são desconsideradas.
- Cadastros repetidos que exibem a mesma lista são identificados localmente para
  evitar dupla contagem.
- O módulo correlaciona pacientes internados, leitos operacionais, leitos
  disponíveis e taxa de ocupação por setor.
- Leitos operacionais são configurados uma única vez pela própria tela do SCIR.
- A consulta é iniciada e repetida a cada cinco minutos somente durante plantão
  ativo; ao encerrar o plantão, o monitoramento é interrompido.
- Mudanças nos totais são registradas no histórico do plantão e incluídas nos
  relatórios PDF e Excel.
- Somente setor, total de pacientes e horário são transmitidos. Nenhum nome,
  prontuário, leito individual, CID ou diagnóstico é enviado ou armazenado.

#### Instalar o conector Hospub

1. Abra `chrome://extensions` no Google Chrome.
2. Ative **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione a pasta
   `conector-hospub` deste pacote.
4. Atualize as abas do Visual Hospub e do SCIR.
5. No Hospub, mantenha aberta a tela **Internação → Consulta por Clínica**.
6. Inicie o plantão no SCIR e abra **Ocupação Hospub**.
7. Configure os leitos operacionais e clique em **Atualizar do Hospub**.

Ao atualizar de uma versão anterior, substitua os arquivos, abra
`chrome://extensions` e clique em **Recarregar** no cartão do conector. Se a
pasta extraída mudou de lugar, remova o conector antigo e carregue novamente a
nova pasta `conector-hospub`.

Não é necessário executar novo SQL nem cadastrar variável adicional na Vercel.

## 1. Criar a base no Supabase

1. Crie um projeto em https://supabase.com.
2. Abra **SQL Editor**, cole o conteúdo de `supabase/schema.sql` e clique em **Run**.
3. Em **Project Settings → API Keys**, copie:
   - Project URL;
   - a **Secret key**, iniciada por `sb_secret_`. Se o projeto mostrar apenas chaves antigas, use a chave `service_role`. Não use `anon` nem `publishable`.

## 2. Publicar no GitHub

Crie um repositório vazio e envie **todo o conteúdo desta pasta**, mantendo as pastas `api`, `lib` e `supabase`.

## 3. Publicar na Vercel

1. Na Vercel, clique em **Add New → Project** e importe o repositório.
2. Em **Framework Preset**, escolha **Other**.
3. Não preencha Build Command nem Output Directory.
4. Em **Environment Variables**, cadastre:

| Variável | Valor |
| --- | --- |
| `SUPABASE_URL` | Project URL do Supabase |
| `SUPABASE_SECRET_KEY` | Secret key `sb_secret_...` do Supabase |
| `ADMIN_USERNAME` | Nome do único usuário autorizado a entrar no SCIR |
| `ADMIN_PASSWORD` | Senha longa e exclusiva desse usuário; cadastre somente na Vercel |
| `SESSION_SECRET` | Texto aleatório com pelo menos 32 caracteres, usado na sessão e na proteção da senha do Zimbra |

5. Clique em **Deploy**.

Para gerar `SESSION_SECRET`, use um gerenciador de senhas ou execute
localmente: `openssl rand -hex 32`. Se essa variável já existe no projeto, não
troque o valor, pois ela também protege a senha já configurada do Zimbra.

Depois de cadastrar ou alterar as variáveis, faça um novo **Redeploy**. Não
informe a senha no GitHub, no arquivo `.env.example` nem em mensagens.

## 4. Ativar as notificações do Zimbra

1. Publique os arquivos atualizados na Vercel.
2. Acesse o SCIR normalmente.
3. No Dashboard, clique em **Configurar e-mail**.
4. Informe a senha do e-mail `nr.cemetron@sesau.ro.gov.br`.
5. Clique em **Testar e ativar**.

O SCIR testará o acesso a `webmail.sesau.ro.gov.br` pela porta IMAP segura 993.
Se a conexão for aceita, as notificações serão ativadas imediatamente. Nenhuma
edição de código, SQL, variável da Vercel ou serviço adicional é necessária.

O som é reproduzido somente para mensagens novas detectadas durante um plantão
ativo. Mensagens antigas e mensagens recebidas entre plantões não disparam o
alerta. O navegador libera o áudio após a primeira interação do usuário com a
página. O volume final também depende do volume configurado no computador,
tablet ou celular.

## Migração dos dados atuais

Se a nova versão substituir um site já publicado **no mesmo domínio**, abra-a primeiro no navegador que contém os dados antigos. Se a base estiver vazia, o sistema envia automaticamente a cópia local existente ao Supabase.

Se o sistema anterior era aberto como arquivo HTML no computador ou estava em outro domínio, o navegador não permite que o novo site leia diretamente aqueles dados. Nesse caso, obtenha o JSON da base antiga e use **Importar backup**. A chave usada pela versão anterior é `nirCemetronFinalStateV2`. No Chrome, ela pode ser consultada em Ferramentas do desenvolvedor → Application → Local Storage. Guarde uma cópia antes de qualquer migração.

Depois da primeira migração, todos os dispositivos que acessarem o endereço do SCIR passam a compartilhar a mesma base. O botão **Exportar backup** gera uma cópia JSON para segurança ou transferência manual.

## Segurança

- A chave privilegiada do Supabase fica somente nas funções da Vercel e nunca é enviada ao navegador.
- O SCIR exige o usuário único configurado na Vercel antes de exibir os dados ou acessar qualquer API operacional.
- A sessão fica em cookie protegido e expira após 24 horas; o botão **Sair do sistema** encerra o acesso sem apagar os dados.
- A senha de acesso não é incluída no pacote, no GitHub, no HTML ou nas respostas enviadas ao navegador.
- A tabela não permite acesso direto pelas chaves públicas do Supabase.
- A senha do Zimbra é criptografada com AES-256-GCM usando uma chave derivada
  do `SESSION_SECRET` configurado na Vercel.
- A senha nunca é incluída no pacote, no GitHub ou nas respostas enviadas ao navegador.
- Corpo e anexos do e-mail não são processados.
- Não publique arquivos `.env` nem coloque senhas diretamente no código.

## Backup

O Supabase mantém os dados em PostgreSQL. Para uma cópia adicional, use os relatórios e exportações do próprio SCIR e habilite os backups disponíveis no plano escolhido do Supabase.
