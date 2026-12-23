# Guia de Lançamento Comercial — LiSpeak v2.0

Tudo o que você precisa para colocar o **LiSpeak** no ar, aprovar na **Chrome Web Store** e começar a faturar com **custo inicial praticamente zero (apenas US\$ 5 únicos da taxa da loja do Google)**.

---

## Etapa 1 — Criar a chave oficial do Azure AI Speech (500.000 caracteres/mês GRÁTIS)
1. Acesse [portal.azure.com](https://portal.azure.com) e crie uma conta gratuita.
2. Busque por **Speech Services** → **Create**.
3. Escolha:
   - **Region:** `Brazil South` (`brazilsouth`) — menor latência para o Brasil.
   - **Pricing tier:** **Free F0** (500.000 caracteres/mês de Voz Neural **100% grátis**).
4. Após criar, abra **Keys and Endpoint** e copie **KEY 1** (`AZURE_SPEECH_KEY`).

---

## Etapa 2 — Subir o Backend na Nuvem de graça (Render.com)
O arquivo `backend/render.yaml` já está pronto!
1. Suba a pasta `D:\3_LISPEAK` para um repositório privado no **GitHub**.
2. Crie uma conta gratuita em [render.com](https://render.com) → **New +** → **Web Service** → conecte seu repositório.
3. Configure:
   - **Root Directory:** `backend`
   - **Start Command:** `node server.mjs`
   - **Environment Variables:**
     - `AZURE_SPEECH_KEY` = sua chave do Azure
     - `AZURE_SPEECH_REGION` = `brazilsouth`
     - `JWT_SECRET` = gere uma senha longa aleatória
     - `ADMIN_SECRET` = senha para você gerar chaves Pro manualmente quando quiser
     - `FREE_DAILY_CHARS` = `18000` (~20 min/dia grátis)
4. Copie a URL gerada (ex.: `https://lispeak-api.onrender.com`) e teste abrindo `https://lispeak-api.onrender.com/health`.

---

## Etapa 3 — Publicar a Landing Page + Política de Privacidade (Grátis)
1. Crie conta grátis na **Vercel** ou **Cloudflare Pages**.
2. Suba a pasta `landing/` (você terá `https://seu-site.vercel.app`, `/privacy.html` e `/terms.html`).
3. Atualize os links dos botões "Instalar" e "Assinar Pro" em `landing/index.html` assim que tiver a URL da loja e do checkout.

---

## Etapa 4 — Configurar Pagamentos (Brasil + Dólar)
Escolha **um** dos dois caminhos abaixo (ou ambos!):

### Opção A — Mais simples para vender Global (USD) + Brasil: **Lemon Squeezy**
- Eles cuidam de impostos globais e pagam direto na sua conta bancária no Brasil.
- Crie dois produtos: **LiSpeak Pro Mensal (US\$ 4.90)** e **LiSpeak Pro Anual (US\$ 34.90)**.
- Em *Settings → Webhooks*, aponte para `https://lispeak-api.onrender.com/v1/webhooks/lemonsqueezy` e salve o segredo em `LEMONSQUEEZY_WEBHOOK_SECRET`.

### Opção B — Foco Brasil (Pix + Cartão): **Stripe** ou **Kiwify / Mercado Pago**
- No Stripe, crie o Payment Link de **R\$ 19,90/mês** e aponte o webhook para `https://lispeak-api.onrender.com/v1/webhooks/stripe` (`STRIPE_WEBHOOK_SECRET`).
- Você também pode gerar chaves manualmente a qualquer momento via `POST /v1/admin/licenses` (com header `X-Admin-Secret`) para vendas no Pix direto!

---

## Etapa 5 — Empacotar e Publicar na Chrome Web Store (US\$ 5 únicos)
1. Em `background.js`, preencha a linha 4 com a URL do seu backend:
   ```js
   const DEFAULT_CLOUD_API_URL = 'https://lispeak-api.onrender.com';
   ```
2. Execute no PowerShell:
   ```powershell
   powershell -ExecutionPolicy Bypass -File D:\3_LISPEAK\build_store_zip.ps1
   ```
3. Acesse o [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole), pague a taxa única de US\$ 5 e envie `dist/lispeak-chrome-store.zip`.

### Textos prontos para a ficha da Chrome Web Store
- **Título:** `LiSpeak — Dublador Neural para YouTube`
- **Resumo curto:** `Duble qualquer vídeo do YouTube para Português com voz neural humana, sem pausas e com audio ducking automático.`
- **Justificativa de permissões (cole na aba Privacidade da loja):**
  - `storage`: salva preferências do usuário (idioma, voz, velocidade, nível de ducking) e estado de licença.
  - `activeTab`: verifica se a aba ativa é um vídeo do YouTube quando o usuário abre o popup.
  - `host_permissions (youtube.com, translate.googleapis.com, API LiSpeak)`: extrai legendas do vídeo aberto apenas quando ativado pelo usuário, traduz o texto e solicita a síntese de voz neural.
- **URL da Política de Privacidade:** `https://seu-site.vercel.app/privacy.html`

---

## Etapa 6 — Roteiro de 3 Vídeos Curtos (TikTok / Reels / Shorts) para Vender no Orgânico
1. **Vídeo 1 — O "Antes vs Depois" (15–25s):**
   - Gancho: *"95% dos vídeos gringos no YouTube não têm dublagem — olha o que eu criei pra resolver isso."*
   - Mostra um vídeo famoso em inglês (IA, podcast ou aula), aperta **`Alt + D`** e deixa 10 segundos da voz do **Antônio Neural** falando perfeitamente com o áudio original baixinho no fundo.
   - CTA: *"Link grátis na bio — testa em qualquer vídeo!"*
2. **Vídeo 2 — Dor de quem estuda/programa (25s):**
   - Gancho: *"Pare de sofrer tentando ler legenda em inglês enquanto acompanha o código na tela."*
   - Mostra o vídeo limpo (sem janela bloqueando o código!) dublando um tutorial gringo de programação.
3. **Vídeo 3 — Comparação de voz robótica vs LiSpeak Neural (20s):**
   - Mostra 4s de uma extensão robótica comum vs 10s da voz neural fluida do LiSpeak.
