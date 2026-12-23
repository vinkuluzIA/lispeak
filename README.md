# LiSpeak — Dublador Neural em Tempo Real para YouTube (v2.0)

Extensão profissional para **Google Chrome e Microsoft Edge** que traduz e dubla vídeos do YouTube em tempo real com **vozes neurais humanas**, **pré-buffer zero pausas** e **Audio Ducking contínuo**.

## Estrutura do Projeto

- `manifest.json`, `background.js`, `content.js`, `content.css`, `page-bridge.js`, `popup.*`, `icons/` — Extensão Chrome/Edge (Manifest V3).
- `backend/` — API SaaS comercial em Node.js 20+ (zero dependências) com **Azure AI Speech Neural oficial**, cache compartilhado de MP3, cota Grátis vs Pro, licenças `LSPK-...` e webhooks **Lemon Squeezy / Stripe**.
- `landing/` — Landing page comercial bilíngue (PT-BR / EN) + `privacy.html` e `terms.html` (obrigatórios para a Chrome Web Store).
- `server/` — Servidor local gratuito (`edge-tts`) para desenvolvimento e uso pessoal no Windows 11.
- `store_assets/` — Artes oficiais nos formatos exigidos pela Chrome Web Store (`440x280`, `1400x560`, `1280x800`).
- `build_store_zip.ps1` — Gera o pacote limpo `dist/lispeak-chrome-store.zip`.
- `docs/GUIA_LANCAMENTO_COMERCIAL.md` — Playbook completo de deploy (Azure + Render + Vercel + Pagamentos + Chrome Web Store).

## Como gerar o ZIP da Chrome Web Store

```powershell
powershell -ExecutionPolicy Bypass -File .\build_store_zip.ps1
```
