@echo off
title LiSpeak - Servidor de Voz Neural
cd /d "%~dp0"
echo Iniciando Servidor de Voz Neural LiSpeak em http://127.0.0.1:5055 ...
python server\tts_server.py
pause
