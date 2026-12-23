# Grand Gallery Lisboa: pré-visualização privada do feed

App para telemóvel que mostra as peças das 3 pastas do Drive da marca como um feed vertical, só para o CEO.
Não publica, não partilha, não agenda e não comenta. Não liga ao Instagram.

- **3 tabs**, pela ordem: *A melhorar* | *Rascunhos* | *Conteudo final*. Cada tab mostra as peças dessa pasta.
- Cada peça tem **2 botões** com o nome das outras duas pastas. Um toque move a subpasta inteira da peça para essa pasta (move, não copia). Igual em todas as tabs.
- Mover para *A melhorar* só move: não pede nota nem grava ficheiros.
- **Anular** (10 s): devolve a peça à pasta de onde saiu.
- *Conteudo final* não é publicação.
- O feed relê o Drive a cada 15 s, ao voltar à app e no botão ↻. Sem cache.

**Visual.** O post fica igual ao do Instagram (fundo neutro, letra do sistema). A marca entra só na moldura da app:
nome em Gloock, anel do avatar, botão *Conteudo final* e aviso de Anular, com Jet Black `#0B0907`, Biscuit Tan `#F6E1B8`
e Garnet Red `#8E1B2E` (só destaque). Por baixo de cada post há uma faixa de revisão (pasta, tipo, 18+, avisos e os 2 botões),
que não faz parte do Instagram. Claro e escuro seguem o telemóvel. Botões com pelo menos 44 px, ícones SVG e menos animação
quando o telemóvel pede.

## Como pôr peças no Drive

Uma subpasta por peça, dentro de **Rascunhos** (ou de outra das 3 pastas):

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
- Só as subpastas são peças. Ficheiros soltos nas 3 pastas (calendário, textos .md, imagens soltas) não aparecem nem se movem.

## Correr neste computador

PowerShell:

```
cd gg-feed-preview
$env:Path = "..\tools\node;" + $env:Path
npm.cmd install              # só da primeira vez
npm.cmd test                 # 23 testes com Drive e login Google simulados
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
- `src/index.js`: rotas e regras (ler as 3 pastas, mover uma peça entre elas).
- `src/auth.js`: login Google (OpenID Connect com PKCE) e sessão assinada.
- `src/drive.js`: leitura e movimento no Drive (só nas 3 pastas).
- `src/demo.js`: exemplos para modo local.
- `web/src/`: ecrãs do telemóvel em React 19 (Vite).
  - `App.jsx`: 3 tabs (uma por pasta), atualização a cada 15 s, mover e Anular.
  - `components/PieceCard.jsx`: cartão da peça (carrossel, reel, legenda, 2 botões de mover).
  - `components/Toast.jsx`: aviso com Anular (10 s).
  - `components/Viewer.jsx`: ecrã inteiro.
  - `components/Icons.jsx`: ícones SVG.
  - `api.js`: chamadas à API.
  - `styles.css`: aspeto (cores da marca, claro e escuro).
- `web/public/`: ícone, manifest, robots.txt e letras Gloock e Inter (`fonts/`, licença OFL; servidas pela própria app).
- `dist/`: ecrãs compilados (gerado, não editar).
- `test/worker.test.js`: testes.
