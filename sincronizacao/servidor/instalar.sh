#!/bin/bash
# Goldmix Financeiro - instala a sincronização Volpe -> Supabase num servidor Linux (Debian/Ubuntu).
# Uso (como root):  bash instalar.sh
# Depois copie o arquivo .env para /opt/goldmix-sync/.env (o script avisa).
set -e
DIR=/opt/goldmix-sync
BASE=https://raw.githubusercontent.com/financeirogoldmixdistribuidora-a11y/goldmix-financeiro/main/sincronizacao

echo ">> Pacotes"
apt-get update -qq
apt-get install -y -qq python3 python3-venv curl ca-certificates tzdata >/dev/null

echo ">> Fuso horário (America/Sao_Paulo)"
ln -sf /usr/share/zoneinfo/America/Sao_Paulo /etc/localtime
echo America/Sao_Paulo > /etc/timezone

echo ">> Usuário de serviço e pasta"
id goldmix >/dev/null 2>&1 || useradd --system --home-dir "$DIR" --shell /usr/sbin/nologin goldmix
mkdir -p "$DIR/consultas"

echo ">> Baixando o script e as consultas do repositório"
curl -fsSL "$BASE/sincronizar.py" -o "$DIR/sincronizar.py"
curl -fsSL "$BASE/consultas/pagamentos_em_aberto.sql" -o "$DIR/consultas/pagamentos_em_aberto.sql"
curl -fsSL "$BASE/consultas/saldo_caixas_internos.sql" -o "$DIR/consultas/saldo_caixas_internos.sql"
curl -fsSL "$BASE/consultas/vendas_diarias.sql" -o "$DIR/consultas/vendas_diarias.sql"

echo ">> Ambiente Python"
[ -d "$DIR/venv" ] || python3 -m venv "$DIR/venv"
"$DIR/venv/bin/pip" install -q --upgrade pip
"$DIR/venv/bin/pip" install -q pymssql python-dotenv

echo ">> Agendamento: a cada 30 min, seg a sáb, 7h às 19h"
cat > /etc/cron.d/goldmix-sync <<CRON
SHELL=/bin/bash
*/30 7-18 * * 1-6 goldmix cd $DIR && venv/bin/python sincronizar.py >/dev/null 2>&1
0 19 * * 1-6 goldmix cd $DIR && venv/bin/python sincronizar.py >/dev/null 2>&1
CRON
chmod 644 /etc/cron.d/goldmix-sync

chown -R goldmix:goldmix "$DIR"
if [ -f "$DIR/.env" ]; then
  chmod 600 "$DIR/.env"
  echo ">> Teste agora:"
  sudo -u goldmix bash -c "cd $DIR && venv/bin/python sincronizar.py" || true
else
  echo
  echo "!! Falta o arquivo de credenciais. Copie o .env para $DIR/.env e rode:"
  echo "   chown goldmix:goldmix $DIR/.env && chmod 600 $DIR/.env"
  echo "   sudo -u goldmix bash -c 'cd $DIR && venv/bin/python sincronizar.py'"
fi
echo ">> Pronto. Histórico em $DIR/sincronizacao.log"
