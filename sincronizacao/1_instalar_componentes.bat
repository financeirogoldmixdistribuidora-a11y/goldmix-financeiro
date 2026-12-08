@echo off
title Goldmix - instalar componentes
echo Instalando os componentes do Python usados pela sincronizacao...
python -m pip install --upgrade pip
python -m pip install pymssql python-dotenv
echo.
echo Testando a sincronizacao agora...
cd /d "%~dp0"
python sincronizar.py
echo.
echo Se apareceu "titulos_pagar ... linhas" e "caixas_internos ... linhas", deu certo.
pause
