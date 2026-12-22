# Grand Gallery Lisboa: pré-visualização privada do feed

App para telemóvel que mostra os **rascunhos** do Drive da marca como um feed vertical, só para o CEO.
Não publica, não partilha, não agenda e não comenta. Não liga ao Instagram.

- **Gosto**: move a subpasta da peça de *Rascunhos* para *Conteudo final* (move, não copia). Conteudo final não é publicação.
- **Não gosto**: pede uma nota curta (até 140 caracteres), grava `nota.txt` dentro da peça e move-a para *A melhorar*.
- **Anular** (10 s): devolve a peça a *Rascunhos* e manda a `nota.txt` para o lixo do Drive.
- O feed relê o Drive a cada 15 s, ao voltar à app e no botão ↻. Sem cache.

## Como pôr peças no Drive

Uma subpasta por peça, dentro de **Rascunhos**:

```
Rascunhos/
  Carrossel abertura/
    01.jpg  02.jpg  03.mp4 ...   (ordem pelo nome)
    legenda.txt                  (ou um Google Doc)
  Reel bastidores/
    reel.mp4
    legenda.txt
```

- 1 vídeo sozinho: **Reel**. Várias imagens ou vídeos: **Carrossel**. 1 imagem: **Imagem**.
- Imagens: JPG, PNG ou WEBP. Vídeo: MP4 (H.264) toca em iPhone e Android; MOV pode não tocar em Android.
- A app mostra o texto tal como está. Não escreve nem completa sala, preço, lotação, licença, DJ ou data.
- Um ficheiro solto em Rascunhos também aparece, sem legenda.

## Correr neste computador

PowerShell:

```
cd gg-feed-preview
$env:Path = "..\tools\node;" + $env:Path
npm.cmd install              # só da primeira vez
npm.cmd test                 # 21 testes com Drive e login Google simulados
npx.cmd wrangler dev --local # compila os ecrãs React e abre em http://127.0.0.1:8787
```

Para mexer nos ecrãs com recarga automática, com o `wrangler dev` a correr noutra janela:
`npm.cmd run dev:ui` (abre em http://localhost:5173 e usa a API do 8787).

`npm.cmd run build` compila os ecrãs React (`web/`) para `dist/`. O `wrangler dev` e o `npm run deploy` fazem isto sozinhos.

`.dev.vars` (nunca partilhar) controla o modo local: `DEMO_MODE=1` mostra exemplos sem Drive.
Para ler o Drive real em local: `DEMO_MODE=0` e a chave da conta de serviço em `GOOGLE_SERVICE_ACCOUNT_JSON`.
O login local (`DEV_ALLOW_LOCAL=1`) e o modo demonstração só funcionam em `localhost`.

## Pôr privado na Cloudflare (passos do dono das contas)

A app **fecha por defeito**: sem login Google configurado, responde "Acesso privado" a tudo.
Não usa o Cloudflare Access (Zero Trust), por isso não pede cartão nem método de pagamento.

O repositório é **público**: chaves e emails nunca vão para o código, só para *Secrets* no painel.

### A. Google (acesso ao Drive)
1. Num projeto Google Cloud da marca, ativar a **Google Drive API**.
2. Criar uma **conta de serviço** e uma chave JSON. (Algumas organizações Google Workspace bloqueiam chaves por política; nesse caso o administrador tem de abrir uma exceção.)
3. Partilhar as 3 pastas (Rascunhos, Conteudo final, A melhorar) com o email da conta de serviço, como **Editor**. Se estiverem num Drive partilhado, dar **Gestor de conteúdo**.

### B. Cloudflare (alojamento)
1. Workers & Pages → **Create** → **Import a repository** → este repositório.
   Nome do Worker: `gg-feed-preview`. Deploy command: `npx wrangler deploy` (a compilação dos ecrãs já está no `wrangler.toml`).
2. Fica em `https://gg-feed-preview.<subdominio>.workers.dev` e responde "Acesso privado" até ao passo C.
3. Worker → Settings → **Variables and Secrets** → **Add**, tipo **Secret**:
   - `GOOGLE_SERVICE_ACCOUNT_JSON`: a chave JSON inteira.
   - `ALLOWED_EMAILS`: contas Google autorizadas, separadas por vírgulas (ex. do CEO e do dono).

### C. Login Google (gratuito, sem cartão)
No mesmo projeto Google Cloud do passo A:
1. **Google Auth Platform** (ou APIs & Services → OAuth consent screen) → **Get started**:
   nome da app (ex. `GG Feed Preview`), email de suporte, público **External**, email de contacto.
2. **Audience** → **Test users** → **Add users**: os mesmos emails de `ALLOWED_EMAILS`.
   (Deixar a app em *Testing*: só estes utilizadores conseguem sequer chegar ao login.)
3. **Clients** → **Create client** → tipo **Web application** →
   **Authorized redirect URIs**: `https://gg-feed-preview.<subdominio>.workers.dev/auth/callback`
   (para testar em local, acrescentar também `http://localhost:8787/auth/callback`).
4. Copiar o **Client ID** e o **Client secret** logo ao criar (o segredo pode só aparecer uma vez).
5. Cloudflare → Worker → Settings → **Variables and Secrets** → **Add**, tipo **Secret**:
   - `GOOGLE_OAUTH_CLIENT_ID`
   - `GOOGLE_OAUTH_CLIENT_SECRET`

Não é preciso novo push: os *Secrets* valem logo.

A app confirma, no login, a assinatura do Google, a app (client ID), o `nonce`, o email verificado e a lista `ALLOWED_EMAILS`.
Depois guarda uma sessão assinada de 30 dias. Tirar um email de `ALLOWED_EMAILS` corta o acesso de imediato.
Para sair: abrir `/auth/logout`.

### D. No telemóvel do CEO
1. Abrir o endereço do Worker → **Entrar com Google** → escolher a conta autorizada → feed.
2. Guardar no ecrã principal: iPhone, Safari → Partilhar → *Adicionar ao ecrã principal*; Android, Chrome → menu ⋮ → *Adicionar ao ecrã inicial*.

## Código
- `src/index.js`: rotas e regras (nota obrigatória, só Gosto/Não gosto/Anular).
- `src/auth.js`: login Google (OpenID Connect com PKCE) e sessão assinada.
- `src/drive.js`: leitura e movimento no Drive (só nas 3 pastas).
- `src/demo.js`: exemplos para modo local.
- `web/src/`: ecrãs do telemóvel em React 19 (Vite).
  - `App.jsx`: feed, separadores, atualização a cada 15 s, Gosto/Não gosto/Anular.
  - `components/PieceCard.jsx`: cartão da peça (carrossel, reel, legenda, botões).
  - `components/NoteSheet.jsx`: janela da nota do Não gosto.
  - `components/Toast.jsx`: aviso com Anular (10 s).
  - `components/Viewer.jsx`: ecrã inteiro.
  - `components/HistoryList.jsx`: separador Decididas.
  - `api.js`: chamadas à API e histórico local.
  - `styles.css`: aspeto.
- `web/public/`: ícone, manifest e robots.txt.
- `dist/`: ecrãs compilados (gerado, não editar).
- `test/worker.test.js`: testes.
