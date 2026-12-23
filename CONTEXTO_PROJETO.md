# Contexto e Andamento do Projeto — LiSpeak (`D:\3_LISPEAK`)

> **Documento de continuidade:** mantenha este arquivo atualizado para retomar o projeto rapidamente em qualquer nova conversa no Antigravity.

## 1. Objetivo do Projeto
Criar uma extensão própria (**LiSpeak**) para **Google Chrome e Microsoft Edge (Windows 11)** que dubla vídeos do **YouTube** para **Português do Brasil** (e outros idiomas), de forma 100% gratuita, sem limites e com qualidade de dublagem natural equivalente à dublagem oficial do YouTube.

- **Pasta oficial:** `D:\3_LISPEAK`
- **Nome da extensão:** `LiSpeak — Dublador Neural para YouTube` (**v2.0.0 Comercial**)

## 2. Arquitetura Comercial Completa (v2.0.0)
Todos os arquivos abaixo estão em `D:\3_LISPEAK` validados, testados ponta a ponta e versionados em Git:

- **Extensão Chrome/Edge (`manifest.json`, `background.js`, `content.js`, `page-bridge.js`, `popup.*`, `icons/`):**
  - Modo dual automático: **Cloud SaaS API** (produção) + **Servidor Local Neural** (`127.0.0.1:5055` para dev/uso pessoal) + **Web Speech API** (fallback).
  - Barra de plano (`GRÁTIS` com cota diária / `⭐ PRO` ilimitado / `LOCAL HD`), botão Upgrade e gaveta de ativação de chave `LSPK-XXXX-XXXX-XXXX`.
  - Novos ícones oficiais da marca LiSpeak (`16px`, `48px`, `128px`).
- **Backend SaaS na Nuvem (`backend/`):**
  - `backend/server.mjs` (Node.js 20+, zero dependências externas) com **Azure AI Speech Neural oficial**, cache compartilhado de MP3, cota diária Grátis (`18.000 chars ≈ 20 min/dia`), licenças `LSPK-...` (até 5 dispositivos) e webhooks **Lemon Squeezy** e **Stripe**.
  - Pronto para deploy 1-clique via `backend/render.yaml` e `backend/Dockerfile`.
- **Landing Page + Legal (`landing/`):**
  - `landing/index.html` + `landing/styles.css` (PT-BR / EN, Mensal / Anual, pronta para Vercel via `vercel.json`).
  - `landing/privacy.html` e `landing/terms.html` (obrigatórias para aprovação na Chrome Web Store).
- **Artes e Empacotamento da Chrome Web Store:**
  - `store_assets/promo_small_440x280.png`, `marquee_1400x560.png`, `screenshot_hero_1280x800.png`.
  - `build_store_zip.ps1` → gera `dist/lispeak-chrome-store.zip`.
  - `docs/GUIA_LANCAMENTO_COMERCIAL.md` → passo a passo completo de deploy, pagamentos e roteiros de vídeos orgânicos.

## 3. Detalhes Técnicos do Motor de Dublagem

- **`manifest.json`** — Manifest V3 com `page-bridge.js` em mundo `MAIN` no `document_start`, `content.js` + `content.css` em `ISOLATED`, `background.js`, `popup.html`, permissões para YouTube, Google Translate e servidor neural local (`http://127.0.0.1/*`).
- **`page-bridge.js`** — Intercepta requisições `/api/timedtext` do próprio player do YouTube (`fetch` e `XHR`) no `document_start`, capturando a faixa completa de legendas já com o token `pot` válido (com disparo automático do player caso o fetch direto venha vazio).
- **`server/tts_server.py`** — Servidor local assíncrono em Python (`aiohttp` + `edge-tts`) rodando em `http://127.0.0.1:5055`, com cache em memória e vozes neurais humanas gratuitas da Microsoft (**Antônio Neural**, **Francisca Neural**, **Thalita Multilíngue Neural** e vozes em ES/EN/FR/DE/IT).
- **Inicialização automática no Windows 11:**
  - Atalho invisível `LiSpeak Neural TTS.lnk` em `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup` executando `pythonw.exe "D:\3_LISPEAK\server\tts_server.py"` (sem janela de console).
  - Scripts manuais de apoio: `iniciar_voz_neural.bat` e `remover_inicializacao_windows.bat`.
- **`background.js`** — Service Worker com cache de tradução gratuita (`translate.googleapis.com`), health-check (`/health`) e síntese neural (`/tts`), migração automática de configurações v1→v2 e badge `ON`.
- **`content.js` e `content.css`** — Motor principal contendo:
  1. **Motor Neural HD com Pré-Buffer (Zero Pausas):** pré-gera em paralelo os próximos 3 segmentos em MP3 neural, tocando a próxima frase em 0 ms com preservação de tom (`preservesPitch`), com fallback automático para Web Speech API.
  2. **Fila Fluida de Fala (`speechQueue`):** nunca corta palavras no meio; acelera suavemente se houver fila acumulada e possui *watchdog* contra travamento do navegador.
  3. **Smart Sentence Merger:** une trechos curtos do YouTube (até 210 caracteres / 850 ms de pausa) para entonação contínua.
  4. **Audio Ducking Real e Contínuo:** baixa o volume original para **6%** por padrão (ajustável até **0% / Mudo**), mantendo abaixado entre frases consecutivas e restaurando suavemente apenas em pausas reais (> 2,2 s) ou ao pausar/desligar.
  5. **Vídeo 100% Limpo por Padrão:** janela flutuante de legenda (`showHud`) desligada por padrão (opcional no popup).
  6. **Fallback Ao Vivo com Buffer de Frases:** para lives sem `timedtext`, acumula palavras em frases antes de enfileirar na voz.
  7. **Botão integrado no player do YouTube** + atalho **`Alt + D`**.
- **`popup.html`, `popup.css`, `popup.js`** — Painel escuro em glassmorphism com indicador 🟢 **Voz Neural HD ativa**, seletor de vozes neurais e do navegador, botão **Testar voz**, sliders (velocidade, ducking `0%–40%`, volume) e toggles.
- **`icons/`** — `icon16.png`, `icon48.png`, `icon128.png`.

## 3. Ideias de Evolução Futura (Opcional)
- **Suporte a vídeos sem legenda nenhuma** (captura de áudio da aba + Whisper local para transcrição ao vivo).
- **Ícone personalizado do LiSpeak** (identidade visual própria).
- **Empacotamento/instalador** para compartilhar facilmente em outros PCs Windows 11.
