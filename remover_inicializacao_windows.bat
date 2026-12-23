@echo off
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\LiSpeak Neural TTS.lnk"
if exist "%LNK%" (
  del "%LNK%"
  echo Inicializacao automatica do LiSpeak removida com sucesso.
) else (
  echo O atalho de inicializacao automatica nao foi encontrado.
)
pause
