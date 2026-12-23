# Playbook do Agente de Vendas — LiSpeak Premium

Guia prático para abordar clientes, fechar vendas no 1-a-1 (WhatsApp / Instagram / LinkedIn) e escalar no orgânico.

---

## 1. Posicionamento e Tabela de Oferta

- **Plano Grátis (Isca):** 20 min/dia de Voz Neural HD + voz do navegador ilimitada.
- **LiSpeak Pro Mensal:** **R\$ 19,90/mês** (ou **US\$ 4,90/mês** fora do Brasil).
- **LiSpeak Pro Anual (Mais Lucrativo):** **R\$ 129,90/ano** (equivale a R\$ 10,82/mês — 45% de desconto).
- **Oferta Fundador (Caixa Rápido — primeiros 30 clientes):** **R\$ 97/ano** no Pix.

---

## 2. Script de Abordagem Direta (WhatsApp / DM)

> **Mensagem 1 (Curta, sem parecer spam):**
> *"Oi [Nome]! Tudo bem? Vi que você acompanha bastante conteúdo de [tecnologia / IA / finanças / inglês]. Criei uma extensão para Chrome/Edge chamada **LiSpeak** que dubla qualquer vídeo em inglês do YouTube em tempo real com voz humana (igual à dublagem oficial do YouTube, sem voz robótica). Posso te mandar o PDF de apresentação + acesso de teste gratuito de 20 min/dia?"*

> **Mensagem 2 (Quando responder sim):**
> Envie o arquivo `cliente/01_Apresentacao_e_Tutorial_LiSpeak.pdf` + um vídeo de 15 segundos da sua tela apertando `Alt + D` em um vídeo em inglês.

---

## 3. Quebra das 4 Objeções Mais Comuns

1. **"Mas o YouTube já tem dublagem automática!"**
   - *Resposta:* "Só em menos de 5% dos canais grandes! A maioria das aulas de programação, podcasts, palestras de IA e canais gringos nichados não tem dublagem. O LiSpeak dubla **100% deles**."
2. **"Essas extensões têm voz de robô chata."**
   - *Resposta:* "Por isso criamos o LiSpeak com **Voz Neural HD** (Antônio, Francisca e Thalita) + sincronia real `1.00x` e Audio Ducking automático. Testa 2 minutos grátis e você vai ouvir a diferença."
3. **"Atrapalha o vídeo com janela na frente?"**
   - *Resposta:* "Não! O vídeo fica **100% limpo** por padrão. Só um botão discreto na barra do player e o atalho `Alt + D`."
4. **"É seguro pagar?"**
   - *Resposta:* "Sim, você tem **7 dias de garantia incondicional** e pode cancelar quando quiser sem burocracia."

---

## 4. Fluxo de Entrega ao Cliente (Profissional)

1. Cliente fecha no Pix ou Checkout → você gera a chave no seu backend (`POST /v1/admin/licenses`) ou recebe automático pelo webhook.
2. Envia a pasta **`cliente/`** (ou o ZIP + PDF `01_Apresentacao_e_Tutorial_LiSpeak.pdf`) junto com a chave `LSPK-XXXX-XXXX-XXXX`.
3. Em 2 minutos o cliente está assistindo YouTube dublado e vira promotor da sua marca!
