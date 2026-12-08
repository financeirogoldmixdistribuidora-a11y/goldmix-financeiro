@echo off
title Goldmix - criar tarefa agendada
set "PYW="
for /f "delims=" %%i in ('where pythonw 2^>nul') do if not defined PYW set "PYW=%%i"
if not defined PYW (
  echo Nao encontrei o Python. Instale o Python primeiro e marque "Add python.exe to PATH".
  pause
  exit /b 1
)
schtasks /Create /F /TN "Goldmix - Sincronizar Volpe" /TR "\"%PYW%\" \"%~dp0sincronizar.py\"" /SC WEEKLY /D MON,TUE,WED,THU,FRI,SAT /ST 07:00 /RI 30 /DU 12:00
if errorlevel 1 (
  echo.
  echo Nao foi possivel criar a tarefa. Me mande um print desta janela.
) else (
  echo.
  echo Tarefa criada: roda a cada 30 minutos, de segunda a sabado, das 7h as 19h.
)
pause
