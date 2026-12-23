"""
LiSpeak — Servidor Local de Voz Neural Gratuita (Microsoft Edge-TTS)
Roda em http://127.0.0.1:5055 — 100% gratuito, sem chave de API, vozes neurais humanas.
"""

import asyncio
import base64
import hashlib
import os
from collections import OrderedDict
from aiohttp import web
import edge_tts

HOST = "127.0.0.1"
PORT = int(os.environ.get("VOXTUBE_TTS_PORT", "5055"))
MAX_CACHE_ITEMS = 400

NEURAL_VOICES = [
    {"id": "pt-BR-AntonioNeural", "label": "⭐ Antônio Neural (PT-BR • Masculina)", "lang": "pt"},
    {"id": "pt-BR-FranciscaNeural", "label": "⭐ Francisca Neural (PT-BR • Feminina)", "lang": "pt"},
    {"id": "pt-BR-ThalitaMultilingualNeural", "label": "⭐ Thalita Neural (PT-BR • Natural)", "lang": "pt"},
    {"id": "es-MX-DaliaNeural", "label": "⭐ Dalia Neural (ES • Feminina)", "lang": "es"},
    {"id": "es-MX-JorgeNeural", "label": "⭐ Jorge Neural (ES • Masculina)", "lang": "es"},
    {"id": "en-US-AndrewMultilingualNeural", "label": "⭐ Andrew Neural (EN • Masculina)", "lang": "en"},
    {"id": "en-US-EmmaMultilingualNeural", "label": "⭐ Emma Neural (EN • Feminina)", "lang": "en"},
    {"id": "fr-FR-DeniseNeural", "label": "⭐ Denise Neural (FR • Feminina)", "lang": "fr"},
    {"id": "de-DE-KatjaNeural", "label": "⭐ Katja Neural (DE • Feminina)", "lang": "de"},
    {"id": "it-IT-ElsaNeural", "label": "⭐ Elsa Neural (IT • Feminina)", "lang": "it"},
]

audio_cache: "OrderedDict[str, bytes]" = OrderedDict()
inflight: "dict[str, asyncio.Future]" = {}


def cors_headers():
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
    }


def format_rate(rate_float: float) -> str:
    # Converte multiplicador (ex: 1.15 -> "+15%", 0.90 -> "-10%")
    pct = int(round((max(0.6, min(2.0, rate_float)) - 1.0) * 100))
    return f"+{pct}%" if pct >= 0 else f"{pct}%"


async def synthesize_mp3(text: str, voice: str, rate_str: str) -> bytes:
    key_raw = f"{voice}|{rate_str}|{text}"
    key = hashlib.sha1(key_raw.encode("utf-8")).hexdigest()

    if key in audio_cache:
        audio_cache.move_to_end(key)
        return audio_cache[key]

    if key in inflight:
        return await inflight[key]

    loop = asyncio.get_running_loop()
    fut = loop.create_future()
    inflight[key] = fut

    try:
        data = b""
        last_exc = None
        for attempt in range(2):
            try:
                communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate_str)
                chunks = []
                async for chunk in communicate.stream():
                    if chunk.get("type") == "audio":
                        chunks.append(chunk["data"])
                data = b"".join(chunks)
                if data:
                    break
            except Exception as exc:
                last_exc = exc
                if attempt == 0:
                    await asyncio.sleep(0.25)
        if not data:
            raise last_exc or RuntimeError("Empty audio returned by edge-tts")

        audio_cache[key] = data
        if len(audio_cache) > MAX_CACHE_ITEMS:
            audio_cache.popitem(last=False)

        fut.set_result(data)
        return data
    except Exception as exc:
        if not fut.done():
            fut.set_exception(exc)
        raise
    finally:
        inflight.pop(key, None)


async def handle_options(_request: web.Request) -> web.Response:
    return web.Response(status=204, headers=cors_headers())


async def handle_health(_request: web.Request) -> web.Response:
    return web.json_response(
        {"ok": True, "engine": "edge-tts", "voices": NEURAL_VOICES, "cacheSize": len(audio_cache)},
        headers=cors_headers(),
    )


async def handle_tts(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "INVALID_JSON"}, status=400, headers=cors_headers())

    text = (body.get("text") or "").strip()
    if not text:
        return web.json_response({"ok": False, "error": "EMPTY_TEXT"}, status=400, headers=cors_headers())

    voice = (body.get("voice") or "pt-BR-AntonioNeural").strip()
    try:
        rate_val = float(body.get("rate", 1.0))
    except (TypeError, ValueError):
        rate_val = 1.0

    # Gera próximo à velocidade 1.0 (+ pequeno ajuste) para máxima naturalidade;
    # o ajuste fino de sincronia é feito no player HTML5 Audio.playbackRate.
    rate_str = format_rate(rate_val)

    try:
        mp3_bytes = await synthesize_mp3(text, voice, rate_str)
        b64 = base64.b64encode(mp3_bytes).decode("ascii")
        return web.json_response(
            {"ok": True, "mime": "audio/mpeg", "audioBase64": b64, "voice": voice},
            headers=cors_headers(),
        )
    except Exception as exc:
        return web.json_response(
            {"ok": False, "error": str(exc)},
            status=500,
            headers=cors_headers(),
        )


def create_app() -> web.Application:
    app = web.Application()
    app.router.add_route("OPTIONS", "/{tail:.*}", handle_options)
    app.router.add_get("/health", handle_health)
    app.router.add_post("/tts", handle_tts)
    return app


if __name__ == "__main__":
    print(f"[LiSpeak Neural TTS] Rodando em http://{HOST}:{PORT} (Ctrl+C para encerrar)")
    try:
        web.run_app(create_app(), host=HOST, port=PORT, print=None)
    except OSError:
        # Porta já em uso por outra instância do LiSpeak Neural TTS — encerra silenciosamente
        pass
