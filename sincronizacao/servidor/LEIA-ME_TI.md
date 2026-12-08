# Sincronização Volpe → Sistema Financeiro (para o TI)

**O que é:** um serviço Python que, a cada 30 segundos (seg a sáb, 7h–19h), lê do SQL Server do Volpe
(login `volplab_read`, **só leitura**) os títulos a pagar em aberto, o saldo dos caixas internos, as vendas por dia e os títulos já pagos, e envia
para o banco do sistema financeiro no Supabase (nuvem, região São Paulo). Não grava nada no Volpe.

## Requisitos da máquina (VM ou container LXC no Proxmox)
- Debian 12 ou Ubuntu 22.04/24.04, 1 vCPU, 512 MB de RAM, 4 GB de disco.
- Rede: acesso ao SQL Server do Volpe (porta 1433) e saída HTTPS (443) para:
  `*.supabase.co`, `raw.githubusercontent.com`, `pypi.org`, `files.pythonhosted.org`.

## Instalação
1. Copie o arquivo `instalar.sh` para a máquina e rode como root: `bash instalar.sh`
2. Copie o arquivo de credenciais **`.env.servidor`** (a Liliane entrega pessoalmente — não enviar por e-mail/chat)
   para `/opt/goldmix-sync/.env`.
   - Se o servidor acessa o SQL Server pela rede interna, troque `DB_HOST` pelo IP interno.
3. `chown goldmix:goldmix /opt/goldmix-sync/.env && chmod 600 /opt/goldmix-sync/.env`
4. Teste: `sudo -u goldmix bash -c 'cd /opt/goldmix-sync && venv/bin/python sincronizar.py'`
   Resultado esperado: `titulos_pagar NNNN linhas` e `caixas_internos 4 linhas`.

## Acompanhamento
- Histórico local: `/opt/goldmix-sync/sincronizacao.log`
- No sistema: menu **Administração → Atualizações do Volpe** (mostra ok/erro de cada execução).
- Serviço: `systemctl status goldmix-sync` · reiniciar: `systemctl restart goldmix-sync` · log ao vivo: `journalctl -u goldmix-sync -f`
- Só grava no Supabase quando algo muda; a cada 30 min recarrega o histórico de vendas.

## Segurança
- O `.env` contém a senha de leitura do SQL Server e a chave de serviço do Supabase: deixe só com o usuário `goldmix` (chmod 600).
- Para atualizar o script no futuro, basta rodar `instalar.sh` de novo (não apaga o `.env`).
