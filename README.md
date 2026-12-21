# Message Manager

API que liga um número de WhatsApp à **API oficial do WhatsApp (Cloud API da Meta)** para:

- **ler as mensagens automaticamente**: cada mensagem recebida chega pelo webhook, é gravada (texto cifrado) e marcada como lida;
- **gerar resumos e relatórios** das conversas com IA, à sua escolha: GPT (OpenAI) ou Gemini (Google);
- **fazer disparos quando você pedir**: texto ou template aprovado, para uma lista de contatos, no ritmo que você definir;
- **monitorar conversas e executar ações**: regras de palavra-chave, expressão regular, qualquer mensagem ou "sem resposta há N minutos", que respondem, avisam você, mandam resumo ou chamam um webhook (n8n, por exemplo);
- **receber comandos seus pelo próprio WhatsApp**: `/resumo`, `/relatorio`, `/pendentes`.

As páginas de política de privacidade, exclusão de dados e termos de uso ficam em [`docs/`](docs/) e são publicadas no GitHub Pages:
https://zforgehq.github.io/message-manager/

## Como funciona

```
WhatsApp ──► Meta (Cloud API) ──webhook──► Message Manager ──► Postgres
                    ▲                         │   │   │
                    └──── envios ─────────────┘   │   └──► GPT ou Gemini (resumos e relatórios)
                                                  └──────► n8n / outros webhooks (ações)
Você ──► API REST (assinada com a Tessera) ou comandos no WhatsApp
```

- NestJS 11 + TypeScript, Postgres, SQL direto (sem ORM), validação com zod.
- Autenticação por requisição assinada com HMAC-SHA256 ([`@zforgehq/tessera`](https://github.com/zforgehq/tessera)).
- Uma instância só, sem Redis: a fila de disparos é uma tabela (`SELECT ... FOR UPDATE SKIP LOCKED`) e os nonces da Tessera ficam em memória.
- `WA_DRY_RUN=true` desliga as chamadas à Meta para testar tudo localmente.

### Regras que a API aplica sozinha

| Regra | Por quê |
|---|---|
| Texto livre só com a **janela de 24h** aberta (o contato mandou mensagem nas últimas 24h). Fora dela, só template aprovado. | Regra da Meta (erro 131047). |
| Mensagem iniciada por você (template, disparo) só para quem **já falou com o número ou tem opt-in** marcado, e nunca para quem saiu. | Política do WhatsApp Business e a política de privacidade publicada. |
| Contato que manda **PARAR / SAIR** fica com opt-out; **VOLTAR** reverte. | Política de privacidade (revogação do consentimento). |
| Contato que manda **"Excluir meus dados"** tem contato e conversas apagados na hora. | Página de exclusão de dados. |
| Conversas sem mensagem há `RETENTION_DAYS` (90) dias são apagadas; registros de acesso, após `ACCESS_LOG_DAYS` (180). | Prazos da política (LGPD e Marco Civil). |
| Disparo com no máximo `DISPATCH_MAX_RECIPIENTS` destinatários, no ritmo de `DISPATCH_PER_MINUTE`. | Evitar bloqueio do número por envio em massa. |

## Autenticação (Tessera)

Toda rota, menos `/webhook` (a Meta assina com o App Secret) e `/health`, exige uma requisição **assinada** com a [Tessera](https://github.com/zforgehq/tessera). Não existe chave fixa no header: cada chamada leva quatro headers, e a assinatura vale para aquela requisição só.

| Header | Conteúdo |
|---|---|
| `x-api-key` | `keyId` do acesso (público), ex. `mm_3f9a0c1e7b2d4a68` |
| `x-api-timestamp` | segundos Unix; a API recusa diferença maior que 5 min |
| `x-api-nonce` | valor aleatório; a API recusa o mesmo nonce duas vezes |
| `x-api-signature` | `HMAC-SHA256(secretKey, timestamp + MÉTODO + caminho + query ordenada + sha256(corpo) + nonce)` em hex |

Quem copiar uma requisição não consegue repeti-la nem trocar o corpo, e o `secretKey` nunca trafega.

**Acessos.** Ficam na tabela `api_accesses`, com o segredo cifrado por `HMAC_SECRET_CIPHER_KEY`. Um por cliente (você, o n8n, um script), para poder desligar um sem afetar os outros:

```bash
pnpm access create n8n --descricao "fluxos do n8n"   # mostra keyId e secretKey uma vez só
pnpm access list
pnpm access rotate mm_3f9a0c1e7b2d4a68                # troca o segredo, mantém o keyId
pnpm access disable mm_3f9a0c1e7b2d4a68               # vale na requisição seguinte
```

No container: `docker compose exec api node dist/access/access.cli.js create n8n`.

**Clientes.**

- Node/TypeScript: `createHmacFetch` ou `createHmacAxios` da `@zforgehq/tessera` (NestJS: `HmacClientModule`).
- Terminal: `pnpm exec tessera request` (exemplos abaixo).
- n8n e outros lugares sem a lib: [`scripts/tessera-sign.js`](scripts/tessera-sign.js), que gera os quatro headers só com o `crypto` do Node. No n8n, cole a função num Code node (o compose já libera o `crypto` com `NODE_FUNCTION_ALLOW_BUILTIN`) e passe os headers para o HTTP Request. Assine exatamente o corpo que vai ser enviado.

Cada acesso fica registrado no `access_log` com o `keyId` que o fez.

## Rotas

| Método e rota | O que faz |
|---|---|
| `GET /health` | Saúde da API e do banco. |
| `GET /webhook` · `POST /webhook` | Verificação e recebimento de eventos da Meta. |
| `GET /contacts?search=` | Lista contatos (número, apelido ou nome de perfil). |
| `POST /contacts` | Cadastra um contato, ex. quem autorizou receber mensagens (`optedIn: true`). |
| `GET /contacts/:waId` · `PATCH /contacts/:waId` | Consulta e altera apelido, opt-in e opt-out. |
| `DELETE /contacts/:waId` | Exclusão de dados a pedido do titular. |
| `GET /contacts/:waId/messages?limit=&before=` | Conversa com o contato (texto já decifrado). |
| `POST /messages` | Envio avulso: `{ to, text }` ou `{ to, template }`. |
| `POST /dispatches` | Cria um disparo. Quem não pode receber volta em `skipped`. |
| `GET /dispatches` · `GET /dispatches/:id` | Andamento: enviados, entregues, lidos, falhas. |
| `POST /dispatches/:id/cancel` | Cancela o que ainda não saiu. |
| `POST /reports/conversations/:waId/summary` | Resumo da conversa (padrão: últimos 7 dias). |
| `POST /reports` | Relatório do período (padrão: 7 dias), com ou sem IA (`ai: false`). |
| `GET /ai/providers` | Provedores de IA, modelo de cada um, qual está em uso e quais têm chave. |
| `GET/POST /monitors` · `GET/PUT/DELETE /monitors/:id` | Monitores. |
| `POST /monitors/:id/enable` · `/disable` · `GET /monitors/:id/runs` | Liga, desliga e histórico de execuções. |

Números (`waId`) vão com DDI e DDD, só dígitos ou formatados: `5534999998888` ou `+55 (34) 99999-8888`.

### Exemplos

```bash
# O segredo só é lido do ambiente, nunca da linha de comando.
export MM=https://mm.seudominio.com.br TESSERA_KEY_ID=mm_... TESSERA_SECRET_KEY=...
alias mm='pnpm exec tessera request'

# Responder uma conversa (janela de 24h aberta)
mm POST $MM/messages --data '{"to":"5534999998888","text":"Oi! Já te respondo."}'

# Disparo com template aprovado; {nome} vira o apelido ou o nome de perfil de cada contato
mm POST $MM/dispatches --data '{"name":"lembrete","template":{"name":"lembrete_consulta","language":"pt_BR","bodyParams":["{nome}","22/12 às 14h"]},"recipients":["5534999998888","5534988887777"]}'

# Resumo das últimas 48h de uma conversa
mm POST $MM/reports/conversations/5534999998888/summary --data "{\"since\":\"$(date -u -v-48H +%FT%TZ)\"}"

# Relatório da semana, só números (sem IA)
mm POST $MM/reports --data '{"ai":false}'
```

### Monitores

Um monitor tem **gatilho**, **ação** e, opcionalmente, um contato (sem contato, vale para todas as conversas) e um intervalo de espera (`cooldownMinutes`).

| Gatilho | Dispara quando |
|---|---|
| `{ "type": "any" }` | chega qualquer mensagem |
| `{ "type": "keyword", "value": "orçamento, nota fiscal" }` | a mensagem tem uma das palavras ou expressões (ignora maiúsculas e acentos) |
| `{ "type": "regex", "value": "pedido\\s*#?\\d+" }` | a expressão regular casa com a mensagem |
| `{ "type": "silence", "minutes": 30 }` | a conversa está há 30 min esperando sua resposta |

| Ação | Faz |
|---|---|
| `{ "type": "reply", "text": "Oi {nome}, recebi!" }` | responde ao contato (não vale para `silence`) |
| `{ "type": "notify" }` | avisa você no WhatsApp com a mensagem recebida |
| `{ "type": "summary", "hours": 24 }` | manda para você o resumo das últimas N horas da conversa |
| `{ "type": "webhook", "url": "http://n8n:5678/webhook/..." }` | chama a URL com o evento em JSON |

```bash
# Me avise quando alguém pedir orçamento
mm POST $MM/monitors --data '{"name":"Orçamentos","trigger":{"type":"keyword","value":"orçamento, preço, quanto custa"},"action":{"type":"notify"},"cooldownMinutes":10}'

# Resumo para mim se o cliente ficar 1h sem resposta
mm POST $MM/monitors --data '{"name":"Cliente esperando","contactWaId":"5534999998888","trigger":{"type":"silence","minutes":60},"action":{"type":"summary","hours":24}}'
```

O webhook recebe:

```json
{
  "event": "monitor.triggered",
  "firedAt": "2026-12-21T15:19:19.373Z",
  "monitor": { "id": "2", "name": "Para o n8n", "trigger": "any" },
  "contact": { "waId": "5534988887777", "name": "Ana Souza", "windowOpen": true },
  "message": { "id": "1", "wamid": "wamid....", "type": "text", "text": "Oi! Pode me mandar um orçamento?", "sentAt": "..." }
}
```

Com `MONITOR_WEBHOOK_SECRET` definido, vai junto o header `X-MM-Signature: sha256=<HMAC-SHA256 do corpo>`.

### Comandos pelo seu WhatsApp

Mande do número em `OWNER_WA_ID` para o número da API:

- `/resumo Ana` ou `/resumo 5534999998888 48` — resumo da conversa (padrão 24h)
- `/relatorio 7` — relatório dos últimos 7 dias
- `/pendentes` — quem está esperando resposta
- `/ajuda`

Os avisos para você saem como texto quando você falou com o número nas últimas 24h. Fora disso, a API usa o template `OWNER_NOTIFY_TEMPLATE`: crie na Meta um template de **utilidade** com uma variável, por exemplo `Aviso do Message Manager: {{1}}`. Sem ele, mande qualquer mensagem para o número de vez em quando para manter a janela aberta.

## Provedores de IA

Os resumos e relatórios podem sair do **GPT** (OpenAI) ou do **Gemini** (Google). Os dois recebem o mesmo pedido (mesmo prompt de sistema, mesmo formato de resposta validado por schema) e devolvem o mesmo JSON, então trocar de um para outro não muda nada no resto da API.

**A IA é opcional.** Sem `OPENAI_API_KEY` nem `GEMINI_API_KEY`, a aplicação sobe e funciona normalmente: recebe e grava mensagens, envia, faz disparos, roda monitores e comandos. Só as análises ficam de fora:

| Onde | Sem IA |
|---|---|
| `POST /reports/conversations/:waId/summary` e `/resumo` | 503 com mensagem genérica |
| `POST /reports` e `/relatorio` | saem com as contagens e quem aguarda resposta; `ai` vem `null` e `aiError` diz o motivo |
| Monitor com ação `summary` | avisa o dono com a mensagem que disparou o monitor, sem o resumo |

Cada provedor usa dois modelos: um **barato** para os resumos de conversa (rota de resumo, `/resumo` e monitores com a ação `summary`), que são frequentes e simples, e um **forte** para o relatório do período (rota de relatório e `/relatorio`), que é raro e precisa ordenar conversas por importância, achar pendências e levantar alertas.

| Provedor | Resumos (barato) | Relatórios (forte) | Raciocínio |
|---|---|---|---|
| `openai` (padrão) | `gpt-6-luna`: US$ 0,10 / 0,50 | `gpt-6.2-sol`: US$ 2 / 10 | `OPENAI_REASONING_EFFORT` |
| `gemini` | `gemini-3.5-flash-lite`: US$ 0,30 / 2,50 | `gemini-helium`: US$ 1,50 / 7,50 | `GEMINI_THINKING_LEVEL` |

Preços por milhão de tokens de entrada / saída, conferidos nas páginas oficiais em 21/12/2026; o raciocínio do modelo é cobrado como saída. Na OpenAI, acima de 272 mil tokens de entrada o preço sobe (Luna 0,20 / 0,75; Sol 4 / 15). Os quatro modelos aceitam cerca de 1 milhão de tokens de entrada. Para relatórios mais caprichados, `OPENAI_REPORT_MODEL=gpt-6.3-astra` (US$ 8 / 40).

Estimativa por chamada (nível de raciocínio `medium`; o log da API mostra os tokens reais):

| Uso | GPT | Gemini |
|---|---|---|
| Resumo de uma conversa de ~200 mensagens (~10 mil tokens de entrada, ~2 mil de saída) | ~US$ 0,002 | ~US$ 0,008 |
| Relatório semanal de ~30 conversas (~60 mil de entrada, ~6 mil de saída) | ~US$ 0,18 | ~US$ 0,14 |
| Mês com 5 resumos por dia e 4 relatórios | ~US$ 1 | ~US$ 1,75 |

**Trocar de provedor:**

- Para todos os pedidos: `AI_PROVIDER=openai` no `.env` (e a chave dele) e reinicie a API.
- Num pedido só: `"provider"` e, se quiser, `"model"` no corpo de `POST /reports` ou do resumo (o modelo informado vale no lugar do barato ou do forte, conforme a rota):

  ```bash
  mm POST $MM/reports/conversations/5534999998888/summary --data '{"provider":"gemini","model":"gemini-3.5-flash-lite"}'
  ```

- Reserva automática: com `AI_FALLBACK_PROVIDER=gemini`, se o provedor principal estiver sem chave, sem crédito, fora do ar ou no limite de uso, o pedido é repetido no reserva (com o modelo barato ou forte dele, conforme a rota). Recusa do modelo ou resposta cortada não trocam de provedor.

A resposta diz quem gerou o resultado em `generatedBy: { provider, model }`, e o log da API registra os tokens de cada chamada. Os comandos do WhatsApp e os monitores usam o provedor padrão. `GET /ai/providers` mostra os dois modelos de cada provedor.

Todas as opções (modelos, nível de raciocínio, teto de saída, limite de entrada, timeout, tentativas, endpoint compatível da OpenAI) estão no [`.env.example`](.env.example).

**Como o código está organizado** (`src/ai/`):

- `ai-provider.ts`: o contrato `AiProvider` (Strategy) e os erros normalizados (`AiProviderError`: sem chave, credencial recusada, limite, conexão, erro do servidor, recusa, corte, formato inválido).
- `providers/`: um adaptador por SDK oficial (Adapter): `openai` (Responses API com Structured Outputs) e `@google/genai` (JSON com schema). Cada um escolhe o modelo barato ou forte pela finalidade do pedido (`summary` ou `report`).
- `ai-provider.registry.ts`: registro que entrega o provedor pelo id (Registry/Factory).
- `ai.service.ts`: fachada usada pelo resto da aplicação (Facade): escolhe o provedor, aplica prompt, limites, reserva e transforma falhas em respostas HTTP genéricas.

Para incluir outro provedor: crie o adaptador em `providers/`, acrescente o id em `AI_PROVIDER_IDS` (`src/config.ts`) com as variáveis dele e registre a classe no `AiModule`. O registro não deixa a API subir se faltar adaptador para algum id.

## Configurar na Meta

1. Em [developers.facebook.com](https://developers.facebook.com/apps), crie um app do tipo **Business** e adicione o produto **WhatsApp**.
2. Cadastre o número que a API vai usar. Ele não pode estar em uso no app do WhatsApp. Anote o **Phone number ID** (`WA_PHONE_NUMBER_ID`).
3. No Business Manager, crie um **usuário do sistema** com as permissões `whatsapp_business_messaging` e `whatsapp_business_management` e gere um token permanente (`WA_ACCESS_TOKEN`). O token temporário do painel vence em 24h.
4. Em App > Configurações > Básico, copie a **Chave secreta do app** (`WA_APP_SECRET`) e preencha as URLs:
   - Política de privacidade: https://zforgehq.github.io/message-manager/privacidade.html
   - Termos de serviço: https://zforgehq.github.io/message-manager/termos.html
   - Exclusão de dados: https://zforgehq.github.io/message-manager/exclusao.html
5. Em WhatsApp > Configuração > Webhook, informe `https://SEU_HOST/webhook` e o mesmo texto de `WA_VERIFY_TOKEN`, e assine o campo **messages**.
6. Crie os templates que for usar nos disparos (e o de aviso, se quiser) em WhatsApp > Modelos de mensagem.

## Rodar localmente

A `@zforgehq/tessera` vem do GitHub Packages. O `.npmrc` do projeto só aponta o escopo para lá; o token (escopo `read:packages`, com acesso à organização zforgehq) fica no seu `~/.npmrc`:

```ini
//npm.pkg.github.com/:_authToken=ghp_...
```

```bash
corepack enable
pnpm install
cp .env.example .env    # preencha; para testar sem a Meta use WA_DRY_RUN=true
docker compose up -d db # ou aponte DATABASE_URL para outro Postgres
pnpm start:dev          # aplica as migrações e sobe em http://localhost:3000
pnpm access create eu   # seu acesso à API
```

Para a Meta alcançar o webhook na sua máquina, exponha a porta com um túnel HTTPS (`cloudflared tunnel --url http://localhost:3000`, por exemplo).

Testes:

```bash
pnpm test -- --maxWorkers=2   # unitários
MM_KEY_ID=... MM_SECRET_KEY=... node scripts/smoke.mjs   # ponta a ponta, com a API local em WA_DRY_RUN (veja o cabeçalho do script)
```

## Onde hospedar barato

A API precisa ficar **sempre ligada**: a Meta entrega cada mensagem por webhook na hora, e os monitores de silêncio e a fila de disparos rodam em segundo plano. Serviços que "dormem" atrasam a leitura das mensagens.

| Opção | Custo aproximado | Prós | Contras |
|---|---|---|---|
| **VM Always Free da Oracle Cloud** (ARM) + `docker compose` | R$ 0 | Cabe API, Postgres, n8n e Caddy numa máquina só | Difícil conseguir capacidade em algumas regiões; há relato de corte do limite grátis para 2 OCPU / 12 GB em jun/2026 (a página da Oracle ainda mostra 4 / 24 GB); conta grátis ociosa pode ter a VM recuperada |
| **VPS pequena** (ex.: Hetzner CAX11) + `docker compose` | ~€6/mês | Preço fixo, sempre ligada, n8n junto sem custo extra | Os planos baratos da Hetzner ficaram indisponíveis em alguns períodos de 2026 e subiram de preço em junho |
| **Railway Hobby** + **Neon Free** (Postgres) | ~US$ 5/mês | Sem administrar servidor; deploy pelo GitHub | O n8n à parte custa mais; o Neon grátis tem 1 GB e desliga o banco após 5 min parado (a primeira consulta depois disso demora) |
| Render Free | US$ 0 | Bom para testar | Dorme após 15 min sem acesso e leva 30 s ou mais para acordar: não use em produção |
| n8n Cloud Starter | ~€20–24/mês, 2.500 execuções | Nada para administrar | Caro para este uso, e cada mensagem que passa por ele conta como execução |

**Recomendação:** uma VM só com `docker compose` (Oracle grátis se conseguir a máquina; senão, uma VPS de ~€5). Rodar o **n8n self-hosted** (edição Community, grátis) ao lado da API. Não vale pagar o n8n Cloud: a API já faz a leitura, os resumos, os disparos e os monitores, e o n8n entra só para ações extras (planilha, e-mail, CRM, agenda), recebendo os webhooks dos monitores e chamando a API com requisições assinadas (um acesso próprio para ele).

```bash
# Na VPS (Docker instalado, domínio apontando para o IP, portas 80 e 443 abertas)
git clone https://github.com/zforgehq/message-manager.git && cd message-manager
cp .env.example .env && nano .env            # preencha, inclusive PUBLIC_HOST
nano ~/.npmrc                                # token do GitHub Packages escrito por extenso (o build lê como secret)
docker compose --profile https up -d --build # API + Postgres + HTTPS automático (Caddy)
docker compose exec api node dist/access/access.cli.js create eu
docker compose --profile https --profile n8n up -d   # com o n8n (acesse por túnel SSH: ssh -L 5678:127.0.0.1:5678 vps)
```

O `~/.npmrc` da VPS precisa ter `@zforgehq:registry=https://npm.pkg.github.com` e `//npm.pkg.github.com/:_authToken=<token>` com o token escrito: uma referência como `${GITHUB_PACKAGES_TOKEN}` não funciona, porque a variável não existe dentro do build. Sem domínio (para testar), suba sem o perfil `https`: a API fica em `127.0.0.1:3000` da máquina.

No Railway: crie o serviço a partir do repositório (ele usa o `Dockerfile`), adicione as variáveis do `.env.example` com `DATABASE_URL` do Neon e `DATABASE_SSL=true`, e use a URL pública do serviço no webhook da Meta. O build precisa do secret `npmrc` com a linha do token do GitHub Packages: confira na documentação do Railway como expor uma variável como secret de build do Docker.

### Outros custos

- **WhatsApp:** a Meta cobra por mensagem entregue, conforme a categoria do template. No Brasil, as tabelas de terceiros falam em ~US$ 0,06–0,07 por template de marketing e ~US$ 0,007 por template de utilidade. Respostas de atendimento dentro da janela de 24h eram grátis, mas há relatos de mudança em outubro de 2026. Confira a [tabela oficial](https://developers.facebook.com/docs/whatsapp/pricing) antes de disparar.
- **IA:** cobrada à parte pelo provedor escolhido (OpenAI ou Google), por token; assinaturas como ChatGPT Plus ou Gemini Advanced não cobrem a API. Com os modelos padrão, o uso pessoal fica entre US$ 1 e 2 por mês (estimativas em [Provedores de IA](#provedores-de-ia)). A IA só é chamada quando você pede um resumo ou relatório, ou por monitores com a ação `summary`. Defina um teto de gasto no painel do provedor.

## Segurança e privacidade

- O texto das mensagens fica cifrado no banco (AES-256-GCM com `DATA_KEY`). Guarde a `DATA_KEY` fora do servidor: sem ela as mensagens gravadas não podem ser lidas.
- As rotas da API exigem requisição assinada pela Tessera, com proteção contra replay (nonce) e janela de 5 min. Segredos dos acessos ficam cifrados no banco (`HMAC_SECRET_CIPHER_KEY`); trocar essa chave invalida todos os acessos.
- O webhook só aceita eventos com `X-Hub-Signature-256` válido (HMAC com o App Secret) e do `WA_PHONE_NUMBER_ID` configurado.
- O texto das conversas vai para o provedor de IA escolhido só quando um resumo ou relatório é gerado. Isso está declarado na política de privacidade (seção 5). No Gemini, use o plano pago: no gratuito o Google pode usar o conteúdo para melhorar os produtos dele. Na OpenAI, a API é chamada com `store: false`.
- O prompt dos resumos (o mesmo para os dois provedores) trata as mensagens como conteúdo de terceiros e manda o modelo ignorar instruções escritas nelas.
- Se mudar o que a API faz com os dados (novo fornecedor, novo uso), atualize `docs/privacidade.html`.
