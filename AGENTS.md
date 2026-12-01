# AGENTS.md

Guia para agentes de IA que trabalham neste repositório. Leia antes de alterar qualquer coisa.
O [README.md](README.md) documenta a API para humanos (endpoints, payloads, exemplos de curl). Este arquivo foca em **como o código está organizado e quais convenções seguir**.

## Visão geral

API REST de blog em **TypeScript + Express 5 + Drizzle ORM + PostgreSQL 17**.

- Usuários se cadastram/logam e recebem um **token de sessão opaco** (64 chars hex), salvo na coluna `users.token`. Cada login gera um novo token e invalida o anterior (um token por usuário).
- Rotas protegidas usam `Authorization: Bearer <token>`.
- Posts: listagem paginada e consulta por id são **públicas para posts públicos** (autenticação opcional). Posts `premium` só entram para usuário premium. Criar/editar/apagar exige auth, e só o dono edita/apaga. Só usuário premium cria post com `premium: true`.
- Likes: usuário autenticado curte/descurte posts; a contagem é pública.
- Replies: usuário autenticado responde posts e só o autor da reply a apaga; as replies são públicas e aparecem no post individual.
- Imagens: foto do post e avatar do usuário, enviados via `multipart/form-data`, processados com **Sharp** e gravados em disco; o banco guarda só o caminho relativo. Ver [Uploads de imagem](#uploads-de-imagem-foto-do-post-e-avatar).
- Notificação por e-mail: o autor do post recebe um e-mail quando alguém responde ao post dele. O use case só cria um job na fila **BullMQ** (Redis); o worker envia via **Nodemailer**; em dev/teste o SMTP é o **Mailpit**. Ver [E-mail](#e-mail-notificação-de-nova-reply).
- Checkout: `POST /api/me/checkout` abre uma sessão de Checkout do Stripe (pagamento único) e devolve só a URL. `POST /api/webhook/stripe` confere a assinatura de `checkout.session.completed` e marca o usuário do `client_reference_id` como premium. Ver [Checkout Stripe](#checkout-stripe).
- Escopo fechado em **auth + posts + likes + replies + imagens + e-mail de nova reply + checkout Stripe + usuário e post premium** (sem logout, perfil além de `GET /me`, do avatar e do checkout, troca de senha, admin, thread de replies, like em reply, paginação ou edição de replies, nem outros e-mails, nem expirar/revogar premium — ver `docs/api.md`).

Idioma: código (identificadores, mensagens de erro da API) e mensagens de commit em **inglês**; comentários e docs em **português**.

## Comandos

| Comando | Uso |
|---|---|
| `npm run db:up` | Sobe os containers via Docker: Postgres `db` (porta **6000**) e `db_test` (**6001**); Mailpit `mailpit` (SMTP **1025**, UI http://localhost:8025) e `mailpit_test` (SMTP **1026**, UI/API **8026**); Redis `redis` (porta **6379**, com volume e AOF); Bull Board `bullboard` (painel das filas de dev, prefixo `bull`, http://localhost:3000, basic auth `BULL_BOARD_USER`/`BULL_BOARD_PASSWORD`, padrão `admin`/`admin`) e `bullboard_test` (prefixo `bull-test`, http://localhost:3001, mesmo login) |
| `npm run dev` | API em watch (tsx), lê `.env`, porta padrão 3333, prefixo `/api` |
| `npm test` | Vitest (precisa do `db_test` rodando; migrations aplicadas automaticamente) |
| `npm run typecheck` | `tsc` sem emitir — rode após qualquer mudança |
| `npm run build` | `tsc` + `vite build` (SSR) → `dist/server.js` |
| `npm run db:generate` | Gera migration SQL em `drizzle/` a partir de `src/db/schema.ts` |
| `npm run db:migrate` | Aplica migrations no banco de dev (`db:migrate:test` para o de teste) |

Requisitos: Node ≥ 22, Docker. O shell do usuário é Windows (PowerShell / Git Bash).

## Arquitetura em camadas

```
Route → [ensureAuthenticated] → [upload (Multer)] → Controller → Use Case → Repository / Utils (interfaces)
                                                          │                         ▲ implementados por
                                                    Zod (entrada)          Drizzle*Repository, BcryptPasswordHasher,
                                                    DTO mapper (saída)     CryptoTokenGenerator, SharpImageProcessor,
                                                                           DiskFileStorage, NodemailerMailer,
                                                                           StripeCheckoutGateway, StripeWebhookVerifier
```

| Pasta | Responsabilidade |
|---|---|
| `src/server.ts` | Sobe o servidor e faz shutdown gracioso (fecha o `pool`) |
| `src/app.ts` | `createApp()` — monta Express, rotas em `/api`, 404 e error handler. Usado pelos testes |
| `src/env.ts` | Valida `NODE_ENV`, `PORT`, `DATABASE_URL`, `UPLOAD_DIR`, as variáveis `SMTP_*`, `QUEUE_PREFIX` e as do Stripe (`STRIPE_SECRET_KEY`, `STRIP_PRICE_ID`, `STRIPE_SUCCESS_URL`, `STRIPE_CANCEL_URL`, `STRIPE_WEBHOOK_SECRET`) com Zod; a app não sobe se inválido (`REDIS_URL` é checada em `src/queues/connection.ts`) |
| `src/routes/` | Só mapeia método/caminho → middleware/controller |
| `src/controllers/` | HTTP: valida `body/params/query` com Zod, chama o use case, define status e responde via mapper de DTO. **Também é o ponto de composição (DI manual)** |
| `src/schemas/` | Schemas Zod de entrada + tipos inferidos (`RegisterInput`, `CreatePostInput`, `CreateReplyBody`…); `common.schema.ts` tem `positiveIntFromString` para ids/páginas da URL |
| `src/use-cases/` | Regras de negócio. Uma classe por operação implementando `UseCase<Input, Output>` (`execute`). Lançam `AppError` |
| `src/repositories/` | Interfaces (`PostRepository`, `LikeRepository`, `ReplyRepository`, `UserRepository`, `EmailJobRepository`) + adapters `Drizzle*Repository` e `BullMqEmailJobRepository`; `pg-error.ts` detecta códigos/constraints do Postgres |
| `src/utils/` | Interfaces `PasswordHasher`, `TokenGenerator`, `ImageProcessor`, `FileStorage`, `Mailer`, `CheckoutGateway` + adapters bcrypt / `node:crypto` / Sharp / disco (`node:fs/promises`) / Nodemailer / Stripe |
| `src/queues/` | BullMQ: `connection.ts` (ioredis compartilhado), `emails/` (`names.ts` sem efeitos colaterais, `queue.ts`, `processor.ts` puro sobre `Mailer`, `worker.ts` = composição do worker) e `pings/` (fila de exemplo). **Único lugar, junto com `BullMqEmailJobRepository`, que importa `bullmq`** |
| `src/emails/` | Conteúdo dos e-mails em funções puras (`buildNewReplyEmail`) + `escapeHtml` |
| `src/dtos/` | Tipos de saída da API + mappers puros (`toPostOutputDTO`, `toPostDetailOutputDTO`, `toPostListOutputDTO`, `toLikesOutputDTO`, `toReplyOutputDTO`, `toAuthOutputDTO`) |
| `src/middlewares/` | `ensureAuthenticated` (+ `getAuthenticatedUser(req)`), `optionalAuthentication` (+ `getOptionalUser(req)`), `errorHandler`/`notFoundHandler`, `upload.ts` (instâncias do Multer — **único lugar do projeto que importa `multer`**) e `stripe-raw-body.ts` (corpo cru do webhook, **antes** do `express.json()`) |
| `src/errors/app-error.ts` | `AppError(code, message, details?)`; o status HTTP sai do `code` |
| `src/db/` | `pool`, `db` (Drizzle) e `schema.ts` (tabelas `users`, `posts`, `post_likes`, `replies`) |
| `uploads/` | Imagens gravadas em runtime (`UPLOAD_DIR`), servidas em `/uploads` via `express.static`. **Gitignored** |
| `drizzle/` | Migrations SQL geradas + `meta/` (não editar à mão) |
| `tests/` | `integration/` (por endpoint), `unit/`, `helpers/` |

### Regras de dependência (respeite ao adicionar código)

- **Use cases dependem só de interfaces** (repositories/utils), nunca de Express, Multer, Sharp, Nodemailer, Stripe, Drizzle, bcrypt, `node:crypto` ou `node:fs`. Recebem dependências pelo construtor (campos `private readonly`, atribuídos no corpo do construtor — não use parameter properties, pois `erasableSyntaxOnly` está ligado).
- **Composição fica no topo do módulo do controller** (fora dos handlers): instancia `Drizzle*Repository`, adapters e use cases uma vez, tipando as variáveis com a abstração (`const getPost: UseCase<GetPostInput, PostWithAuthorRecord> = new GetPostUseCase(repo)`). O middleware `ensureAuthenticated` faz o mesmo com `FindUserByTokenUseCase`.
- **Use cases retornam dados de domínio** (`PostWithAuthorRecord`, `AuthSession`), não JSON da API. O controller converte com o mapper de DTO. Mappers escolhem campos explicitamente (hash de senha e e-mail do autor nunca saem) e convertem `Date` → ISO string.
- **Detalhes de banco ficam no adapter Drizzle** (ex.: código Postgres `23505` de unicidade é traduzido para `null` em `DrizzleUserRepository.create`; `23503` na FK do post vira "post não existe" em like e reply). Use `isPgError(error, code, constraint?)` de `pg-error.ts`.
- Controllers não têm try/catch: Express 5 encaminha rejeições de handlers async ao `errorHandler`.

### Fluxo típico para uma nova funcionalidade

1. Schema Zod de entrada em `src/schemas/`.
2. Se precisar de persistência nova: método na interface do repository + implementação no adapter Drizzle (e migration, se mudar o schema).
3. Use case em `src/use-cases/<domínio>/<nome>.use-case.ts` implementando `UseCase<I, O>`.
4. DTO/mapper de saída em `src/dtos/` se o formato for novo.
5. Composição + handler no controller; rota em `src/routes/`.
6. Testes de integração em `tests/integration/<domínio>/`.

## Convenções de código

- ESM com **extensão `.ts` explícita nos imports** (`import { db } from '../db/index.ts'`). `verbatimModuleSyntax`: use `import type` para tipos.
- TS estrito, `noUnusedLocals/Parameters` (prefixe com `_` parâmetros não usados), `erasableSyntaxOnly` (sem `enum`, `namespace` de runtime ou parameter properties).
- Nomes de arquivo em kebab-case com sufixo de papel: `*.controller.ts`, `*.use-case.ts`, `*.repository.ts`, `*.schema.ts`, `*-output.dto.ts`, `*.routes.ts`, `*.spec.ts`.
- Aspas simples, ponto e vírgula, vírgula final, indentação de 2 espaços (não há linter/formatter configurado — siga o estilo existente).
- Comentários explicam o *porquê* (segurança, corridas, limites), em português.

## Banco de dados

- `users`: `id` (identity), `name` varchar(100), `email` varchar(255) **unique**, `password` (hash bcrypt), `token` varchar(64) unique nullable, `premium` boolean **not null default false**, `created_at` timestamptz.
- `posts`: `id`, `title` varchar(200), `content` text, `premium` boolean **not null default false** (só na criação), `created_at`, `author_id` → `users.id` **on delete cascade**; índices em `author_id` e `created_at`.
- `post_likes`: `post_id`, `user_id`, `created_at`; **PK composta** (`post_id`, `user_id`) = 1 like por usuário por post; FKs com cascade para `posts` e `users`; índice em `user_id`.
- `replies`: `id`, `content` varchar(1000), `created_at`, `post_id`, `author_id`; FKs com cascade; índices em (`post_id`, `created_at`, `id`) e `author_id`.
- Imagens: `posts.image_path` e `users.avatar_path`, varchar(255) **nullable**, com o caminho **relativo a `UPLOAD_DIR`** (ex.: `posts/3f9a…c1.webp`). Nunca guardar caminho absoluto, URL nem o binário no banco.
- Colunas em snake_case no banco, camelCase no TS.
- Para mudar o schema: edite `src/db/schema.ts` → `npm run db:generate` → revise o SQL gerado → `npm run db:migrate`. Não edite migrations já commitadas.

## Regras de negócio e detalhes importantes

- **Erros**: sempre `{ error: { code, message, details? } }`. Códigos: `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `INTERNAL_ERROR` 500. `ZodError` vira 400 com `details` (`path`, `message`); JSON malformado vira 400; erros inesperados viram 500 genérico.
- **Logs seguros**: `errorHandler` loga `DrizzleQueryError` sem os params (que contêm hash, token, e-mail). Mantenha isso — há teste unitário cobrindo.
- **Auth**:
  - E-mail normalizado (trim + lowercase) no schema.
  - Senha 6..72 **bytes** UTF-8 (limite do bcrypt).
  - Login responde a mesma mensagem para e-mail inexistente ou senha errada e roda `bcrypt.compare` contra um hash fictício quando o usuário não existe (proteção contra timing attack).
  - bcrypt usa 4 rounds em `NODE_ENV=test`, 10 nos demais.
  - Token: `randomBytes(32).toString('hex')`. O middleware rejeita sem ir ao banco qualquer header fora de `^Bearer [a-f0-9]{64}$` (case-insensitive, normalizado para minúsculas).
  - Registro checa `existsByEmail` e também trata a corrida via violação de unicidade → 409.
- **Posts**:
  - Posse verificada por `ensurePostOwnership` (`use-cases/posts/post-ownership.ts`): 404 se não existe **ou se o post premium é invisível para aquele usuário**, 403 se é visível e não é dono. Update/delete tratam o post sumir entre a checagem e a escrita (404). `ensurePostVisible` faz o mesmo 404 antes de like, unlike e reply.
  - `premium` do post é booleano opcional na criação (default `false`). Só usuário premium envia `true` (senão 403). `PUT` é update parcial com `strictObject` (campos extras, inclusive `premium`, → 400) e exige `title` ou `content`. A marca não muda depois de criada.
  - `title`/`content` sofrem trim. `title` 1..200, `content` ≥ 1.
  - `id` e `page` aceitam só `^[1-9]\d*$` e ≤ 2147483647 (int do Postgres). `0`, `01`, `1.5`, `0x10` → 400.
  - Listagem: 10 por página (`POSTS_PER_PAGE`), ordem `created_at DESC, id DESC`; página e `count` lidos na mesma transação `repeatable read`. Página além da última → `data: []`, não 404. Resposta `{ data, meta: { page, limit, total, totalPages } }`.
  - Autor exposto só como `{ id, name }`.
  - Formatos: `PostSummary` (listagem, criação, edição, troca de imagem) com `premium`, `imageUrl` (ou `null`), `likesCount` e `repliesCount`, calculados por subconsultas correlacionadas no `DrizzlePostRepository`; `PostDetail` (`GET /:id`) acrescenta `likedByMe` e `replies`. Cadastro, login, `GET /me` e `PUT /me/avatar` expõem `premium` do usuário.
  - `GET /posts` e `GET /posts/:id` usam `optionalAuthentication`: sem header → anônimo (só posts públicos, `likedByMe: false`); token válido não premium → só públicos; token válido premium → públicos e premium na mesma ordem; header presente e inválido → 401. `meta.total` conta só o que o consultante pode ver.
- **Likes** (`POST`/`DELETE /posts/:id/likes`):
  - Idempotentes: like repetido usa `ON CONFLICT DO NOTHING`; unlike sem like não é erro. Ambos respondem `200 { likes }`.
  - Post inexistente ou premium invisível para o usuário → 404, **antes** de gravar ou apagar o like (no like, a FK `23503` ainda cobre o post sumir entre a checagem e o insert; no unlike, a checagem de existência só roda quando nada foi apagado).
- **Replies**:
  - `POST /posts/:id/replies`: `content` trim, 1..1000, `strictObject`; 201 com `{ id, content, createdAt, author }`; post inexistente ou premium invisível → 404 **antes** de criar a reply e o e-mail (a FK ainda cobre o post sumir no meio).
  - `DELETE /posts/:id/replies/:replyId`: só o autor da reply (403 até para o dono do post, mensagem `You can only delete your own replies`). Reply é buscada **dentro do post da URL**: inexistente ou de outro post → 404 `Reply not found`, antes da checagem de posse.
  - No `GET /posts/:id`, `replies` vem completa, sem paginação, em `created_at ASC, id ASC`; `repliesCount` é `replies.length` para não divergir da lista.
- **Health**: `GET /api/health` faz `select 1`; 200 `{status:'ok',database:'up'}` ou 503.

## Uploads de imagem (foto do post e avatar)

Princípio: **Multer só na borda; o use case recebe um `Buffer`; Sharp processa e o arquivo vai para o disco; o banco guarda o caminho.**

### Multer (borda HTTP)

- Configurado apenas em `src/middlewares/upload.ts` e usado só nas rotas `PUT /posts/:id/image` e `PUT /me/avatar`, ambas com o campo **`image`** via `singleImage()` (sempre **depois** de `ensureAuthenticated`). Nenhum controller, use case ou repository importa `multer` nem o tipo `Express.Multer.File`.
- Sempre `multer.memoryStorage()` — o Multer **não** grava em disco; quem grava é o `FileStorage`, depois do processamento.
- `limits`: `fileSize` de 5 MB, `files: 1`, `fields`/`parts` baixos. `fileFilter` aceita só `image/jpeg`, `image/png`, `image/webp`, mas isso é apenas um filtro barato: **o mimetype e a extensão vêm do cliente e não são confiáveis** — a validação real é o Sharp decodificar o arquivo.
- Os erros do Multer são traduzidos **dentro do próprio `upload.ts`** (o wrapper `singleImage` intercepta o callback), para o `errorHandler` não precisar conhecer o Multer: `LIMIT_FILE_SIZE` → `File too large`; `LIMIT_UNEXPECTED_FILE`/`LIMIT_FILE_COUNT` → `Unexpected file field`; demais códigos e erros do parser (multipart truncado) → `Invalid multipart body`. Todos `VALIDATION_ERROR`. Arquivo ausente → `Image is required`, no controller.
- O controller extrai só o necessário (`req.file.buffer`) e chama o use case com `{ ..., image: Buffer }`. Campos de texto do multipart, se houver, passam pelo schema Zod normalmente.

### Use case

- Recebe `Buffer` (nunca nome original, mimetype ou path temporário) e depende das interfaces:
  - `ImageProcessor` (`src/utils/image-processor.ts`) → adapter `SharpImageProcessor`: `process(buffer, preset: ImagePreset): Promise<Buffer>`; lança `AppError('VALIDATION_ERROR', 'Invalid image')` se o Sharp não conseguir decodificar **ou** se o formato real (`metadata().format`) não for `jpeg`/`png`/`webp` (barra SVG, GIF, TIFF…). Para um novo uso, acrescente um valor em `ImagePreset` e o `case` no adapter.
  - `FileStorage` (`src/utils/file-storage.ts`) → adapter `DiskFileStorage`: `save(dir, buffer, ext): Promise<string>` (retorna o caminho relativo) e `delete(relativePath): Promise<void>` (idempotente: arquivo inexistente não é erro).
- Ordem das operações (o disco não participa da transação do banco, então compense manualmente):
  1. Checar posse/existência (`ensurePostOwnership` para foto do post; avatar é sempre do usuário autenticado).
  2. `imageProcessor.process(...)` — antes de tocar o disco.
  3. `fileStorage.save(...)`.
  4. Atualizar o caminho no repository. **Se falhar (ou o registro sumir → 404/401), apagar o arquivo recém-salvo** antes de relançar.
  5. Só depois de gravar no banco, apagar o arquivo antigo (substituição). Falha ao apagar o antigo é logada, não quebra a resposta.
- Referências prontas: `UpdateAvatarUseCase` (`use-cases/users/update-avatar.use-case.ts`) e `UpdatePostImageUseCase` (`use-cases/posts/update-post-image.use-case.ts`), com `deleteQuietly` para que uma falha na compensação não mascare o erro original.
- O método do repository que troca o caminho lê o valor anterior e grava o novo **na mesma transação com `SELECT … FOR UPDATE`** e retorna `{ <registro>, previous…Path }` (ver `DrizzleUserRepository.updateAvatarPath` e `DrizzlePostRepository.updateImagePath`). Ler o anterior em uma query separada deixaria arquivos órfãos com uploads simultâneos.
- Apagar um post também remove o arquivo do disco, depois da escrita no banco: `PostRepository.delete` devolve o `imagePath` da linha apagada via `RETURNING`, e `DeletePostUseCase` apaga o arquivo logando (sem propagar) uma falha do disco. O cascade de usuário → posts no Postgres não apaga arquivos; isso é aceito (órfãos), não tente resolver com trigger.

### Sharp (processamento)

- Presets fixos no adapter, nunca vindos do request:
  - Post: no máximo 720p, sem tamanho fixo — `resize(1280, 720, { fit: 'inside', withoutEnlargement: true })` (paisagem até 1280 de largura, retrato até 720 de altura, proporção mantida, nunca amplia).
  - Avatar: `resize(200, 200, { fit: 'cover' })` — sempre exatamente 200×200 (amplia imagens menores).
- Sempre `.rotate()` (aplica a orientação EXIF) e re-encode para **WebP** (`.webp({ quality: 80 })`). O re-encode descarta metadados (EXIF/GPS) — não chame `.withMetadata()`.
- Use `sharp(buffer, { limitInputPixels: ... })` (proteção contra "decompression bomb") e `failOn` padrão.

### Disco e caminhos

- Raiz em `env.UPLOAD_DIR` (padrão `uploads`), subpastas `posts/` e `avatars/`. Criar com `mkdir({ recursive: true })` no adapter.
- **Nome do arquivo sempre gerado no servidor, em UUID** (`randomUUID()` de `node:crypto` → `<uuid>.webp`), dentro do `DiskFileStorage.save`; nunca usar `originalname` (path traversal, colisão, XSS em nome). A escrita usa `flag: 'wx'` (não sobrescreve).
- `DiskFileStorage` valida em `save` e `delete` que o caminho resolvido continua dentro de `UPLOAD_DIR`.
- Banco guarda o caminho relativo com `/` (mesmo no Windows — use `path.posix.join` para o valor persistido).
- `app.ts` serve `UPLOAD_DIR` em `/uploads` (fora de `/api`) com `express.static` (`index: false`, `X-Content-Type-Options: nosniff`). Os mappers de DTO convertem o caminho em URL com `toUploadUrl` (`src/dtos/upload-url.ts`): `'/uploads/avatars/<uuid>.webp'` ou `null`. O caminho cru do banco não sai na API.

## E-mail (notificação de nova reply)

Implementado: `Mailer` + `NodemailerMailer` (`src/utils/`), `buildNewReplyEmail` + `escapeHtml` (`src/emails/`), `PostRepository.findWithAuthorContact`, `EmailJobRepository` + `BullMqEmailJobRepository` (`src/repositories/`) e a fila/worker em `src/queues/emails/`.

- Infra:
  - `docker-compose.yml` tem `mailpit` (dev) e `mailpit_test` (testes), imagem `axllent/mailpit` com tag fixa, healthcheck `mailpit readyz` (necessário para o `docker compose up --wait` do `db:up`) e `MP_SMTP_AUTH_ACCEPT_ANY`/`MP_SMTP_AUTH_ALLOW_INSECURE` para aceitar SMTP com ou sem credenciais. Sem volume: os e-mails são descartáveis.
  - `env.ts`: `SMTP_HOST` e `SMTP_PORT` (1..65535) obrigatórios; `SMTP_FROM` obrigatório, como `email` ou `Nome <email>`; `SMTP_USER`/`SMTP_PASS` opcionais (vazio = ausente), mas **em par**. O schema é exportado (`envSchema`) e coberto por `tests/unit/env.spec.ts`.
  - `MAILPIT_API_URL` existe só no `.env.test` e é usada só pelo helper de testes (a app nunca fala com a API do Mailpit, só com o SMTP).
- Interface `Mailer` (`src/utils/mailer.ts`): `send({ to, subject, text, html }): Promise<void>`. Adapter `NodemailerMailer` cria **um** transporter no ponto de composição a partir de `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` (+ `SMTP_USER`/`SMTP_PASS` opcionais). Nenhum outro arquivo importa `nodemailer`.
- `CreateReplyUseCase` recebe `EmailJobRepository` pelo construtor e **nunca** importa BullMQ nem `Mailer`. Fluxo:
  1. Garantir que o post é visível para quem responde (senão 404, sem reply e sem job). Persistir a reply.
  2. Buscar destinatário com `PostRepository.findWithAuthorContact` (`{ email, name }` do autor do post; o e-mail é usado só aqui e **nunca** sai nos DTOs).
  3. **Não criar job se o autor da reply for o próprio dono do post.**
  4. `createNewReplyEmailJob(payload)` dentro de `try/catch`: **falha da fila nunca falha a requisição** (a reply já foi criada → 201). O log leva só `postId`, `replyId` e o `code`/`name` do erro (`errorCode` de `src/errors/error-code.ts`), nunca `error.message`.
  - **Payload com os dados prontos**, não ids: `NewReplyEmailJob = { to, recipientName, replierName, postTitle, replyContent }`. O worker não vai ao banco.
- `BullMqEmailJobRepository.createNewReplyEmailJob` faz `queue.add('new-reply', payload)` com **prazo de 2 s** (rejeita com `ETIMEDOUT`): a conexão usa `maxRetriesPerRequest: null` (exigido pelo Worker), e com o Redis fora o `add` esperaria para sempre.
- Fila `emails` (`src/queues/emails/queue.ts`): `prefix: env.QUEUE_PREFIX`, `attempts: 3` com backoff exponencial de 5 s, `removeOnComplete` (24 h / 1000 jobs) e `removeOnFail` (7 dias) — os jobs carregam e-mail e texto de usuários.
- Worker (`startEmailWorker()` em `worker.ts`) roda **no mesmo processo da API**, iniciado em `server.ts` e fechado no shutdown (`worker.close()` → `emailsQueue.close()` → `pool.end()`). Ele compõe o `NodemailerMailer` e usa `createEmailProcessor(mailer)` (`processor.ts`), que monta o e-mail com `buildNewReplyEmail` e **relança** erros para o BullMQ tentar de novo. Listeners `failed`/`error` logam só id, nome, tentativa e código do erro.
- O transporter tem timeouts curtos (conexão/saudação 5 s, socket 10 s) no lugar dos ~2 min padrão do Nodemailer, para um SMTP fora do ar não prender um slot do worker.
- Conteúdo: assunto e corpo em inglês (como as mensagens da API), com título do post, nome de quem respondeu e trecho da reply. No `html`, **escapar** todo texto vindo do usuário (título, nome, conteúdo); manter também a versão `text`. Montar o e-mail numa função pura (ex.: `src/emails/new-reply.email.ts`) testável isoladamente.
- Não colocar tokens, hashes ou e-mails de terceiros no corpo nem nos logs.

## Checkout Stripe

Implementado: `CheckoutGateway` (`src/utils/checkout-gateway.ts`) + `StripeCheckoutGateway` (`src/utils/stripe-checkout-gateway.ts`) e `CreateCheckoutUseCase` (`src/use-cases/billing/create-checkout.use-case.ts`). Composição no `me.controller.ts`; rota `POST /me/checkout` com `ensureAuthenticated`.

Webhook: `WebhookVerifier` (`src/utils/webhook-verifier.ts`) + `StripeWebhookVerifier` (`src/utils/stripe-webhook-verifier.ts`) e `HandleStripeWebhookUseCase` (`src/use-cases/billing/handle-stripe-webhook.use-case.ts`). Composição no `webhook.controller.ts`; rota pública `POST /webhook/stripe`.

- `env.ts`: `STRIPE_SECRET_KEY`, `STRIP_PRICE_ID` (o nome sem o segundo E é o que está no `.env`) e `STRIPE_WEBHOOK_SECRET` obrigatórios, não vazios; `STRIPE_SUCCESS_URL` e `STRIPE_CANCEL_URL` são URLs. O schema é coberto por `tests/unit/env.spec.ts`. `.env.test` leva placeholders: a suíte não chama a API do Stripe.
- Interface `CheckoutGateway.create({ clientReferenceId, customerEmail })` → `{ url }`. Price e URLs de retorno ficam na config do adapter, como o remetente do SMTP. **Só `stripe-checkout-gateway.ts` e `stripe-webhook-verifier.ts` importam `stripe`.**
- `CreateCheckoutUseCase` recebe o gateway pelo construtor e **nunca** importa o SDK. Manda `String(userId)` e o e-mail já carregado pelo `ensureAuthenticated` (`UserRecord`). Não há query extra.
- O adapter chama `checkout.sessions.create` com `mode: 'payment'`, `line_items: [{ price, quantity: 1 }]`, `success_url`, `cancel_url`, `client_reference_id` e `customer_email`. Timeout do client: 10 s, sem retry (`maxNetworkRetries: 0`).
- URL ausente ou erro do SDK: log só com `type`/`code`/`statusCode` (nunca `error.message`, `raw` ou o e-mail) e `AppError('INTERNAL_ERROR', 'Internal server error')`. O `errorHandler` devolve 500 genérico; o objeto cru do SDK não pode chegar lá, porque pode carregar o e-mail do request.
- Webhook: `express.raw` em `app.ts` **antes** do `express.json()`, só em `/api/webhook/stripe` (`stripe-raw-body.ts` traduz erro do parser para `VALIDATION_ERROR`, senão o corpo iria ao log). O use case chama `verifyCompletedCheckout(rawBody, signature)` e, se o `client_reference_id` for um id de usuário (`^[1-9]\d*$` e ≤ int do Postgres), `UserRepository.markPremium`. O adapter usa `stripe.webhooks.constructEvent` com `STRIPE_WEBHOOK_SECRET`.
  - Evento `checkout.session.completed` com id de usuário existente → **200** (`OK`) e `users.premium = true`. Idempotente. O id e o estado premium não voltam na resposta.
  - Id numérico de usuário que não existe → **200** e ninguém é marcado (erro faria o Stripe reenviar).
  - Id vazio continua **400** no verifier (`Missing client reference`). Id que não é inteiro positivo de usuário (`01`, `0`, texto, acima do int) → **400** `Invalid client reference`, antes de gravar.
  - Sem header, assinatura inválida, corpo alterado, JSON inválido, outro tipo de evento ou sessão sem `client_reference_id` → **400** `VALIDATION_ERROR`.
  - Falha do `constructEvent`: log só com `code` (`errorCode`), nunca `error.message` nem o payload — a mensagem do SDK cita o sufixo do segredo e o erro carrega o corpo (e-mail).
- `premium` do usuário sai em cadastro, login, `GET /me` e `PUT /me/avatar` (nasce `false`). O checkout em si não muda: quem já é premium ainda recebe a URL.
- Fora deste fluxo: expirar ou revogar premium, recusar checkout de quem já é premium, mudar a marca de um post, prévia de post premium e proteger `GET /uploads`.

## Testes

- Vitest + Supertest, **contra Postgres real** (`db_test`, porta 6001, config em `.env.test`). Sem mocks de banco.
- `tests/global-setup.ts` aplica as migrations de `drizzle/` antes da suíte.
- `fileParallelism: false` — arquivos rodam em série porque compartilham o banco.
- Padrão dos specs de integração: `const app = createApp()`, `beforeEach(resetDatabase)` (TRUNCATE com `RESTART IDENTITY`), `afterAll(() => pool.end())`. Helpers em `tests/helpers/api.ts` (`registerUser`, `createPost`, `likePost`, `createReply`, `defaultUser`).
- **Uploads nos testes**: `.env.test` aponta `UPLOAD_DIR` para um diretório próprio (ex.: `tmp/uploads-test`), limpo no `beforeEach`. Helpers em `tests/helpers/uploads.ts` (`resetUploads`, `listUploads`, `makeImage`, `readUploadMetadata`): imagens de teste são geradas em memória com Sharp e enviadas com `.attach('image', buffer, 'photo.png')` do Supertest. **Nunca abra arquivo gravado com `sharp(caminho)` nos testes**: o cache do libvips mantém o arquivo aberto e, no Windows, o `rm` seguinte falha com `EBUSY` — leia para buffer (`readUploadMetadata`). Cubra: formato inválido (texto renomeado para `.png`) → 400, arquivo grande demais → 400, saída é WebP com as dimensões do preset, arquivo antigo removido na troca, arquivo removido ao apagar o post, nada sobra no disco quando o banco falha/post não existe.
- **E-mail nos testes**: contra o **Mailpit real** (`mailpit_test`, SMTP 1026, API HTTP 8026), sem mock do Nodemailer nos testes de integração. A caixa é limpa **uma vez por execução** (`clearMailbox()` no `tests/global-setup.ts`), para os e-mails da última execução ficarem visíveis na UI (http://localhost:8026); **não** chame `clearMailbox()` nos specs. O isolamento entre testes é por marca: `markMailbox()` no `beforeEach` guarda a mensagem mais recente, e `listMessages()`/`waitForMessage({ to })` só enxergam o que chegou depois dela. Helper `tests/helpers/mailpit.ts`: `waitForMessage({ to })` (polling curto, erro claro se nada chegar), `getMessage(id)` (`Text`/`HTML` completos) e `listMessages()` — para afirmar que **nada** foi enviado, espere um pouco e cheque `listMessages()` vazio. `tests/integration/mailpit.spec.ts` valida a infra (SMTP do `.env.test` respondendo e o helper). Cubra: e-mail chega ao dono do post, não é enviado em auto-reply, HTML escapado, e a reply ainda retorna 201 se a fila estiver fora (use um `EmailJobRepository` que falha injetado num teste unitário do use case).
- **Filas nos testes**: mesmo Redis de dev, com `QUEUE_PREFIX=bull-test` no `.env.test`, visíveis no `bullboard_test` (http://localhost:3001). É um painel separado porque um painel só não exibe duas filas `emails` em prefixos diferentes. O `global-setup` limpa a fila de teste no início da execução; `tests/setup.ts` (`setupFiles`) fecha a fila e a conexão Redis ao fim de cada arquivo. Só `tests/integration/replies/create.spec.ts` inicia o worker (`beforeAll`); no `beforeEach` ele chama `waitForEmailQueueIdle()` e `clearEmailQueue()` antes do `markMailbox()`, para um e-mail atrasado não vazar para o teste seguinte. Helpers em `tests/helpers/queue.ts` (`clearEmailQueue`, `emailQueueJobCount`, `waitForEmailQueueIdle`). Para afirmar que nada foi enfileirado, cheque `emailQueueJobCount()` igual a 0.
- **Checkout nos testes**: não chama o Stripe. O 401 de `POST /api/me/checkout` é integração (`tests/integration/me/checkout.spec.ts`). O mapeamento id/e-mail e os params da sessão (incluindo o log sem e-mail) são unitários, com um `CheckoutSessionCreator` injetado no adapter.
- **Webhook nos testes**: também não chama a API do Stripe. A integração (`tests/integration/webhook/stripe.spec.ts`) assina o corpo com `generateTestHeaderString` e o `STRIPE_WEBHOOK_SECRET` do `.env.test`. O corpo enviado tem de ser o mesmo byte a byte que foi assinado. O log sem e-mail/segredo fica no teste unitário do verifier.
- Testes descrevem comportamento em inglês. O projeto foi construído com **TDD**: ao adicionar/alterar comportamento, escreva ou atualize o teste de integração correspondente.
- Antes de concluir uma tarefa: `npm run typecheck` e `npm test` (com `npm run db:up` se os containers não estiverem rodando).

## Arquivos e contexto extra

- `.env` (gitignored) para dev; `.env.example` é o modelo; `.env.test` **é commitado** de propósito. Ao adicionar variáveis ao `env.ts`, atualize os três (o SMTP de dev aponta para `mailpit` 1025, o de teste para `mailpit_test` 1026; `QUEUE_PREFIX` é `bull` em dev e `bull-test` nos testes).
- `uploads/` e `tmp/` devem estar no `.gitignore`.
- `docs/` é **gitignored** e contém material de planejamento local: `project-prd.md` (requisitos), `braindump.md` (ideia original), `api.md` (especificação da API). Consulte se existir, mas não dependa dele.
- `dist/` é saída de build (gitignored).

## Git

- Branch principal: `main`. Commits no estilo Conventional Commits em inglês, com escopo: `feat(posts): ...`, `refactor(auth): ...`, `docs: ...`, `chore: ...`.
- Ao mudar arquitetura, endpoints ou comportamento visível, atualize também o `README.md` (e este arquivo, se as convenções mudarem).
