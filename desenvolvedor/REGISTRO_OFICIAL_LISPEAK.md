# Registro Oficial do Projeto — LiSpeak

> **Documento-base oficial de governança, histórico e decisões.**  
> **Responsável pela manutenção:** O cara das Anotações — PMO / Memória Oficial (reporta exclusivamente a **O Chefe**).  
> **Regra de ouro:** Registrar apenas fatos confirmados — sem inventar datas, métricas ou decisões.  
> **Carimbo obrigatório:** Toda mensagem de qualquer agente do time deve iniciar na primeira linha com `[DD/MM/AAAA — HH:MM]` (horário de Brasília, UTC-3).

---

## 1. Cabeçalho Executivo

| Campo | Informação Confirmada |
|---|---|
| **Produto** | **LiSpeak — Dublador Neural para YouTube** (extensão para Google Chrome, Microsoft Edge, Brave e Opera que traduz e dubla vídeos do YouTube em tempo real para PT-BR e ES, EN, FR, DE, IT usando Vozes Neurais Humanas HD) |
| **Versão Atual Confirmada** | **v2.2.0 Comercial — Billing Kiwify + SQLite + Paywall (`free`/`pro`/`founder`)** |
| **Cloud API Oficial (Render + Azure)** | `https://lispeak-api.onrender.com` (`azure-official` + SQLite `users`/`paid_emails`/`funnel_events` + Kiwify Webhook) |
| **Landing Page & Legal (Vercel)** | `https://lispeak-landing.vercel.app` (`/pricing`, `/login`, `/privacy.html`, `/terms.html`) |
| **Microsoft Edge Add-ons Store** | **Submetido (`In review` — v2.1.0)** • Store ID: `0RDCKC192PMT` • CRX ID: `heaonfehggkbpapgpeiffkinnemhcgdi` • Product ID: `b1e306d4-3e68-4c03-9dcd-f557a7d8f594` |
| **Pasta Oficial** | `D:\3_LISPEAK` |
| **Identidade Visual (Paleta Oficial)** | Preto Obsidiana (`#09090B`) e Dourado Metálico (`#D4AF37` / `#F5D061`) |
| **Planos Confirmados** | • **Starter (`free`):** 20 min/dia Neural HD (`18.000 chars/dia` no backend)<br>• **Pro Mensal (`pro`):** R$ 19,90/mês (recorrente Kiwify)<br>• **Membro Fundador Vitalício (`founder`):** R$ 97,00 pagamento único (Kiwify)<br>• **Ativação:** Liberação automática por e-mail (`paid_emails` + login na extensão/site) + compatibilidade retroativa com chave `LSPK-XXXX-XXXX-XXXX`, 7 dias de garantia |
| **Canais Previstos** | Chrome Web Store, Hotmart (com afiliados), Mercado Livre, Site próprio, WhatsApp, TikTok, Reels, Shorts e LinkedIn |

### Organograma Empresarial (7 Agentes), Cadeia de Comando e Regras de Governança

- **Cadeia de Comando:** Todas as decisões finais, aprovações (**APROVADA**), ajustes (**AJUSTE SOLICITADO**) e vetos (**VETADA**) passam exclusivamente pelo crivo imparcial de **O Chefe** (CEO / Chief of Staff).
- **Carimbo Obrigatório:** Toda mensagem emitida pelos agentes deve começar na primeira linha com data e hora atuais no fuso de Brasília (UTC-3), exatamente no formato `[DD/MM/AAAA — HH:MM]`.
- **Organograma Oficial (7 Agentes):**
  1. **O Chefe (CEO / Chief of Staff)** — Liderança executiva, crivo imparcial de propostas e decisão final.
  2. **Produto & Inovação** — Visão de produto, proposta de valor, evolução de funcionalidades e roadmap.
  3. **Engenharia & Arquitetura** — Arquitetura técnica, extensão, backend SaaS, servidor neural e estabilidade.
  4. **Design** — Identidade visual, UI/UX da extensão/landing e ativos visuais da marca.
  5. **Marketing & Vendas** — Posicionamento, canais de aquisição, funil, precificação e conversão.
  6. **QA & Auditoria** — Testes, validação ponta a ponta, conformidade e auditoria de entregas.
  7. **Anotações (O cara das Anotações — PMO / Memória Oficial)** — Manutenção da memória oficial compartilhada, governança documental, registro de decisões, ideias e backlog (reporta **exclusivamente** a O Chefe).

---

## 2. Histórico de Fases & Decisões Confirmadas

*Fatos extraídos e verificados exclusivamente em `D:\3_LISPEAK\CONTEXTO_PROJETO.md` (datas não constam no documento de origem).*

### Arquitetura Comercial Completa — v2.0.0 (Validada, testada ponta a ponta e versionada em Git)
- **Extensão Chrome/Edge (`manifest.json`, `background.js`, `content.js`, `content.css`, `page-bridge.js`, `popup.*`, `icons/`):**
  - Manifest V3 com `page-bridge.js` em mundo `MAIN` no `document_start` para interceptar `/api/timedtext` (`fetch` e `XHR`) com token `pot` válido.
  - Modo dual automático: **Cloud SaaS API** (produção) + **Servidor Local Neural** (`127.0.0.1:5055` para dev/uso pessoal) + **Web Speech API** (fallback).
  - Interface escura em glassmorphism no popup com indicador 🟢 **Voz Neural HD ativa**, seletor de vozes, botão **Testar voz**, sliders (velocidade, ducking `0%–40%`, volume), barra de plano (`GRÁTIS` / `⭐ PRO` / `LOCAL HD`), botão Upgrade e gaveta de ativação de chave `LSPK-XXXX-XXXX-XXXX`.
  - Botão integrado ao player do YouTube + atalho **`Alt + D`**.
  - Ícones oficiais da marca LiSpeak gerados (`icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png`).
  - Migração automática de configurações `v1 → v2` e badge `ON` no Service Worker (`background.js`), com cache de tradução gratuita (`translate.googleapis.com`).
- **Diferenciais Técnicos Confirmados no Motor de Dublagem:**
  - **Vozes Neurais Humanas HD:** Antônio Neural, Francisca Neural, Thalita Multilíngue Neural (PT-BR) e vozes em ES, EN, FR, DE e IT.
  - **Pré-Buffer Zero Pausas:** pré-gera em paralelo os próximos 3 segmentos em MP3 neural, com preservação de tom (`preservesPitch`).
  - **Fila Fluida de Fala (`speechQueue`):** sem corte de palavras, aceleração suave sob acúmulo e *watchdog* contra travamento.
  - **Smart Sentence Merger:** fusão inteligente de trechos curtos do YouTube (até 210 caracteres / 850 ms de pausa).
  - **Audio Ducking Real e Contínuo:** reduz volume original para 6% por padrão (ajustável até 0% / Mudo), restaurando suavemente apenas em pausas reais (> 2,2 s) ou ao pausar/desligar.
  - **Vídeo 100% Limpo por Padrão:** janela flutuante de legenda (`showHud`) desligada por padrão (opcional no popup).
  - **Fallback Ao Vivo:** buffer de frases para lives sem `timedtext`.
- **Servidor Local Neural (`server/tts_server.py`):**
  - Python assíncrono (`aiohttp` + `edge-tts`) em `http://127.0.0.1:5055` com cache em memória.
  - Inicialização automática invisível no Windows 11 via atalho `LiSpeak Neural TTS.lnk` (`pythonw.exe`) + scripts de apoio `iniciar_voz_neural.bat` e `remover_inicializacao_windows.bat`.
- **Backend SaaS na Nuvem (`backend/`):**
  - `backend/server.mjs` (Node.js 20+, zero dependências externas) integrado ao **Azure AI Speech Neural oficial**, cache compartilhado de MP3, cota diária Grátis (`18.000 chars ≈ 20 min/dia`), licenças `LSPK-...` (até 5 dispositivos) e webhooks **Lemon Squeezy** e **Stripe**.
  - Arquivos de deploy prontos: `backend/render.yaml` e `backend/Dockerfile`.
- **Landing Page & Documentos Legais (`landing/`):**
  - `landing/index.html` e `landing/styles.css` (PT-BR / EN, Mensal / Anual, pronta para Vercel via `vercel.json`).
  - `landing/privacy.html` e `landing/terms.html` criados para conformidade com a Chrome Web Store.
- **Artes, Empacotamento e Guia de Lançamento:**
  - Artes da loja criadas: `store_assets/promo_small_440x280.png`, `marquee_1400x560.png`, `screenshot_hero_1280x800.png`.
  - Script de empacotamento `build_store_zip.ps1` → gera `dist/lispeak-chrome-store.zip`.
  - Guia comercial documentado em `docs/GUIA_LANCAMENTO_COMERCIAL.md`.

---

## 3. Registro Oficial de Ideias (Crivo de O Chefe)

- **2026-12-23 — Execução das Frentes 1, 2 e 3 (v2.1.0) — Validado em QA:**
  - *Frente 1 (Segurança & Go-Live):* `backend/server.mjs` blindado com fail-closed em webhooks (`503 WEBHOOK_NOT_CONFIGURED` validado) e segredos de produção, anti-spoofing de cota (`clientId + ipHash`), endpoint `GET /v1/admin/backup` validado; `landing/privacy.html` atualizado com LGPD e subprocessadores; `build_store_zip.ps1` restringe `host_permissions` no pacote da loja.
  - *Frente 2 (Produto & UI Luxo):* Modo **Glossário Tech & Finanças** implementado em `background.js`; popup v2.1 em **2 abas (`Dublagem` / `Estúdio`)** sem scroll com ícones SVG metálicos e sliders de estúdio customizados; máscara automática `LSPK-XXXX-XXXX-XXXX`; `content.css` em grafite neutro + filete dourado; toast clicável ao zerar 20 min grátis.
  - *Frente 3 (Vitrine & Conversão):* `landing/index.html` sem emojis nativos + **Simulador Auditivo "Ouça em 1 Clique"** (`demo_en.mp3` vs `demo_pt.mp3`); **4 screenshots `1280×800`** da Chrome Web Store em `store_assets/cws_01..04`; **3 Playlists de Cursos Impossíveis em PT-BR** em `D:\#Company V8\ANUNCIOS\PLAYLISTS_CURSOS_IMPOSSIVEIS_PTBR.md`.

- **2026-12-23 — Arquitetura de Pagamentos, Liberação Automática e Paywall (v2.2.0 — Padrão Vinkuluz LibrAI) — Validada 12/12 em QA:**
  - *Banco SQLite Idempotente (`backend/db.mjs` via `node:sqlite`):* tabelas `users` (`plan`, `plan_updated_at`), `paid_emails` (`email PRIMARY KEY`, `plan`, `updated_at`) e `funnel_events` (`purchase_confirmed` server-side).
  - *Autenticação & Liberação Automática (`backend/server.mjs`):* `/api/auth/register`, `/api/auth/login`, `/api/auth/me` com consulta automática em `paid_emails` e `isOwnerEmail(email)` via `OWNER_EMAILS`.
  - *Checkout & Webhook Universal Kiwify:* `GET/POST /api/billing/checkout` (Modo Sandbox/Owner vs URL Kiwify com `?email=` e `&ref=`) e `POST /api/billing/webhook` (validação `?secret=` ou `x-webhook-secret`, extração tolerante de e-mail, detecção `founder`/`pro`, revogação para `free` em reembolso/chargeback/cancelamento, persistência em 2 passos `paid_emails` + `users`).
  - *Landing & Paywall:* `/pricing` (`landing/pricing.html`), `/login` (`landing/login.html`) e `ProGate` (`landing/pro-gate.js`) com preview borrado, comparação matemática e degustação controlada (`trialKey`, `freeLimit`, `periodDays`).
  - *Extensão v2.2.0:* login por e-mail/senha na gaveta do popup (`popup.html`, `popup.js`, `background.js`), badge `FUNDADOR`/`PRO`, mantendo compatibilidade retroativa com chaves `LSPK-XXXX`.
  - *Validação E2E:* 12/12 asserções aprovadas (`401` secret inválido, `200` Kiwify `founder`/`pro`, auto-unlock via `paid_emails` no cadastro, checkout com `?email=` e `&ref=`, reembolso -> `free`, `OWNER_EMAILS` Sandbox, e telemetria `purchase_confirmed`).

- **2026-12-23 — Pacote de Mídia Modelo 2 ("Split-Wave Cinema" • Elon Musk + UI v2.1):** gerados a partir de `Gravando 2026-12-23 161617.mp4` e distribuídos em `D:\3_LISPEAK\Marketing` e `D:\#Company V8\ANUNCIOS`: 8 novas artes (`1080×1350`, `1080×1920`, `1280×720`, `1200×1200`, `1200×628`) + 3 novos vídeos editados (`MODELO2_ELON_ANTES_DEPOIS_9x16.mp4`, `MODELO2_ESTUDIO_GLOSSARIO_9x16.mp4`, `MODELO2_ELON_YOUTUBE_SITE_1920x1080.mp4`).

### ✅ APROVADAS
| Data | Origem | Ideia | Motivo/Veredito |
|---|---|---|---|
| 2026-12-23 | Marketing | Série "Antes vs. Alt + D" em 15s (TikTok, Reels, Shorts, LinkedIn) | Viabilidade imediata, foco na prova real auditiva; aguarda publicação pelo dono. |
| 2026-12-23 | Marketing | Curadoria "Cavalo de Troia" em 5 comunidades (Devs/IA/Finanças) | Custo zero e alta aderência ao público-alvo; aguarda aprovação do dono para postar. |
| 2026-12-23 | Design | Alerta Diário #1: Formato visual "Split-Wave Cinema" | Cria assinatura visual de marca luxuosa viável no pipeline Python/FFmpeg. |
| 2026-12-23 | Design | Melhoria UI #1: Trocar emojis nativos por SVGs metálicos no popup | Baixo esforço, elimina visual de MVP. |
| 2026-12-23 | Design | Melhoria UI #2: Arquitetura em 2 abas (Dublagem / Estúdio) + sliders dourados customizados no popup | Elimina rolagem excessiva e destaca CTA. |
| 2026-12-23 | Design | Melhoria UI #3: Alinhar cinzas azulados do HUD/Toast em `content.css` para grafite neutro + filete dourado | Coesão visual total. |
| 2026-12-23 | Produto (CPO) | Alerta Diário #1: Modo Glossário Tech & Finanças ("Anti-Tradução Literal") | Forte diferencial competitivo real para Devs/IA/Finanças; baixa complexidade (pré-processador em `background.js`), gera retenção e motivo real para Pro. |
| 2026-12-23 | Engenharia (CTO) + QA | Blindagem Go-Live Backend (`server.mjs`): fail-closed em webhooks/segredos, persistência fora de disco efêmero e `host_permissions` restritos no build da loja | Bloqueadores críticos reais de segurança, perda de licenças e aprovação na Chrome Web Store. |
| 2026-12-23 | Design | Melhoria #1: Kit de 4 screenshots reais 1280×800 na Chrome Web Store + refino metálico das capas | Aumenta conversão na vitrine oficial da loja; viável imediatamente. |
| 2026-12-23 | Design | Melhoria #2: Remover emojis nativos da Landing Page + Simulador Auditivo "Ouça em 1 Clique" (EN vs PT-BR real) | Eleva padrão visual de luxo e entrega prova auditiva imediata no topo do site. |
| 2026-12-23 | Design | Melhoria #3: Unificação de marca + máscara formatada `LSPK-XXXX` na ativação Pro | Baixo esforço, melhora percepção premium no momento de ativação do cliente pagante. |
| 2026-12-23 | Marketing (CMO) | Alerta Diário #2: "Playlists de Cursos Impossíveis em PT-BR" (Devs/IA, Finanças, Estudos) | Custo zero, usa aulas de 1h+ que acionam naturalmente o limite de 20 min/dia e impulsionam conversão Free → Pro. |
| 2026-12-23 | Marketing (CMO) | Kit Afiliados Hotmart (40–50%) + Anúncio Mercado Livre + Funil Clipe 15s WhatsApp | Canais de receita imediata com custo fixo zero; aguarda go-live do backend e aprovação do dono para publicar. |

### 🔧 EM AJUSTE
| Data | Origem | Ideia | Motivo/Veredito |
|---|---|---|---|
| 2026-12-23 | Marketing | Alerta Diário #1: "Cliffhanger Neural" no player ao zerar 20 min | Aprovada apenas a parte do toast clicável de upgrade no player; VETADA/postergada a parte de referral (+20 min por indicação) por complexidade prematura de anti-fraude antes das primeiras vendas. |
| 2026-12-23 | Marketing | Lote Fundador (30 vagas / R$ 97 no Pix na landing) | Oferta boa para caixa rápido, mas condicionada ao go-live do backend na nuvem e da landing page antes de exibir urgência. |
| 2026-12-23 | Design | Alerta Diário #2: Vitrine "Voice Signature Cards" (cards colecionáveis de estúdio para Antônio/Francisca/Thalita) | Boa estética, mas secundária frente aos bloqueadores de Go-Live e aos 4 screenshots da CWS; executar somente após o kit da loja e a landing estarem no ar. |
| 2026-12-23 | Produto (CPO) | Aviso preventivo de cota aos 75% (~15 min) + checkout guiado em 1 clique | Aprovada a direção, mas precisa aguardar a URL oficial do backend e o link final de checkout estarem ativos. |

### ❌ VETADAS
| Data | Origem | Ideia | Motivo/Veredito |
|---|---|---|---|
| — | — | — | — |

---

## 4. Backlog Priorizado

*Itens abaixo levantados a partir da seção "Ideias de Evolução Futura" de `CONTEXTO_PROJETO.md`, aguardando definição de prioridade formal por O Chefe.*

| Prioridade | Item | Descrição | Status |
|---|---|---|---|
| A definir | Suporte a vídeos sem legenda | Captura de áudio da aba + Whisper local para transcrição ao vivo | Em análise / Futuro |
| A definir | Empacotamento / Instalador Windows 11 | Instalador para facilitar compartilhamento em outros PCs Windows 11 | Em análise / Futuro |

*(Nota: o item "Ícone personalizado do LiSpeak" listado como evolução futura no `CONTEXTO_PROJETO.md` já consta entregue na v2.0.0 com `icons/icon16.png`, `icon48.png` e `icon128.png`; manter fora do backlog pendente salvo nova diretriz de O Chefe.)*
