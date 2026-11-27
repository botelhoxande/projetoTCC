@echo off
REM Abre o Pedalboard Digital no navegador (Windows)
cd /d "%~dp0"
where python >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8765
  python -m http.server 8765
  goto :eof
)
where py >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8765
  py -m http.server 8765
  goto :eof
)
where npx >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8765
  npx --yes http-server -p 8765 -c-1
  goto :eof
)
echo Nao encontrei Python nem Node.js. Instale o Python em https://www.python.org/downloads/
pause
