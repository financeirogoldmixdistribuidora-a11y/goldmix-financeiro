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
curl -fsSL "$BASE/boletos.py" -o "$DIR/boletos.py"
curl -fsSL "$BASE/cobranca_email.py" -o "$DIR/cobranca_email.py"
curl -fsSL "$BASE/consultas/pagamentos_em_aberto.sql" -o "$DIR/consultas/pagamentos_em_aberto.sql"
curl -fsSL "$BASE/consultas/saldo_caixas_internos.sql" -o "$DIR/consultas/saldo_caixas_internos.sql"
curl -fsSL "$BASE/consultas/vendas_diarias.sql" -o "$DIR/consultas/vendas_diarias.sql"
curl -fsSL "$BASE/consultas/titulos_pagos.sql" -o "$DIR/consultas/titulos_pagos.sql"
curl -fsSL "$BASE/consultas/vendas_dre.sql" -o "$DIR/consultas/vendas_dre.sql"
curl -fsSL "$BASE/consultas/lab_pedidos.sql" -o "$DIR/consultas/lab_pedidos.sql"
curl -fsSL "$BASE/consultas/lab_itens.sql" -o "$DIR/consultas/lab_itens.sql"
curl -fsSL "$BASE/consultas/fila_fiscal.sql" -o "$DIR/consultas/fila_fiscal.sql"
curl -fsSL "$BASE/consultas/clientes_percentual.sql" -o "$DIR/consultas/clientes_percentual.sql"
curl -fsSL "$BASE/consultas/fiscal_apuracao.sql" -o "$DIR/consultas/fiscal_apuracao.sql"
for q in receber_titulos receber_clientes receber_parcob receber_vouchers atividades_volpe atividades_usuarios conc_volpe conc_saldo_ini; do curl -fsSL "$BASE/consultas/$q.sql" -o "$DIR/consultas/$q.sql"; done

echo ">> Ambiente Python"
[ -d "$DIR/venv" ] || python3 -m venv "$DIR/venv"
"$DIR/venv/bin/pip" install -q --upgrade pip
"$DIR/venv/bin/pip" install -q pymssql python-dotenv pypdf cryptography

echo ">> Serviço contínuo: verifica a cada 30 s (seg a sáb, 7h às 19h) e só grava o que mudou"
rm -f /etc/cron.d/goldmix-sync   # substituído pelo serviço
cat > /etc/systemd/system/goldmix-sync.service <<UNIT
[Unit]
Description=Goldmix Financeiro - sincronização Volpe -> Supabase (contínua)
After=network-online.target
Wants=network-online.target

[Service]
User=goldmix
WorkingDirectory=$DIR
ExecStart=$DIR/venv/bin/python $DIR/sincronizar.py --continuo
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable goldmix-sync.service >/dev/null 2>&1

chown -R goldmix:goldmix "$DIR"
if [ -f "$DIR/.env" ]; then
  chmod 600 "$DIR/.env"
  echo ">> Teste agora (sincronização completa):"
  sudo -u goldmix bash -c "cd $DIR && venv/bin/python sincronizar.py" || true
  systemctl restart goldmix-sync.service
  echo ">> Serviço contínuo: $(systemctl is-active goldmix-sync.service)"
else
  echo
  echo "!! Falta o arquivo de credenciais. Copie o .env para $DIR/.env e rode:"
  echo "   chown goldmix:goldmix $DIR/.env && chmod 600 $DIR/.env"
  echo "   sudo -u goldmix bash -c 'cd $DIR && venv/bin/python sincronizar.py'"
  echo "   systemctl restart goldmix-sync.service"
fi
echo ">> Pronto. Histórico em $DIR/sincronizacao.log"
