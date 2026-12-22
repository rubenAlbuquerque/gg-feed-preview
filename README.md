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
npm.cmd test                 # 17 testes com Drive e Access simulados
npx.cmd wrangler dev --local # compila os ecrãs React e abre em http://127.0.0.1:8787
```

Para mexer nos ecrãs com recarga automática, com o `wrangler dev` a correr noutra janela:
`npm.cmd run dev:ui` (abre em http://localhost:5173 e usa a API do 8787).

`npm.cmd run build` compila os ecrãs React (`web/`) para `dist/`. O `wrangler dev` e o `npm run deploy` fazem isto sozinhos.

`.dev.vars` (nunca partilhar) controla o modo local: `DEMO_MODE=1` mostra exemplos sem Drive.
Para ler o Drive real em local: `DEMO_MODE=0` e a chave da conta de serviço em `GOOGLE_SERVICE_ACCOUNT_JSON`.
O login local (`DEV_ALLOW_LOCAL=1`) e o modo demonstração só funcionam em `localhost`.

## Pôr privado na Cloudflare (passos do dono das contas)

A app **fecha por defeito**: sem Cloudflare Access configurado, responde "Acesso privado" a tudo.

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
   - `ALLOWED_EMAILS`: emails autorizados, separados por vírgulas (ex. do CEO e do dono).

### C. Cloudflare Access (login privado)
1. Worker → Settings → Domains & Routes → workers.dev → ativar **Cloudflare Access**.
   Na primeira vez, o Zero Trust pede um nome de equipa e um plano (Free chega).
2. Na aplicação do Access, regra **Allow** → Include → Emails: os mesmos de `ALLOWED_EMAILS`.
3. Copiar para `wrangler.toml` (não são segredos) e fazer push:
   - `ACCESS_TEAM_DOMAIN`: Zero Trust → Settings → team domain (`<equipa>.cloudflareaccess.com`).
   - `ACCESS_AUD`: Access → Applications → gg-feed-preview → *Application Audience (AUD) Tag*.

A app confirma, em cada pedido, a assinatura do Access, a aplicação (AUD) e o email.

### D. No telemóvel do CEO
1. Abrir o endereço do Worker → login do Access → feed.
2. Guardar no ecrã principal: iPhone, Safari → Partilhar → *Adicionar ao ecrã principal*; Android, Chrome → menu ⋮ → *Adicionar ao ecrã inicial*.

## Código
- `src/index.js`: rotas e regras (nota obrigatória, só Gosto/Não gosto/Anular).
- `src/auth.js`: verificação do login Cloudflare Access.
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
