#!/usr/bin/env bash
# Instala ou atualiza a aplicação Frota. Executar com: sudo bash instalar.sh
# Os dados (/var/lib/frota) e a configuração (/etc/frota.env) nunca são substituídos.
set -euo pipefail
erro() { echo "ERRO: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || erro "execute com sudo: sudo bash instalar.sh"
command -v systemctl >/dev/null || erro "este instalador precisa de systemd."
NODE=$(command -v node || true); [ -n "$NODE" ] || erro "Node.js não encontrado. Instale a versão 22.13 ou superior."
NODE=$(readlink -f "$NODE")
"$NODE" -e 'const[a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=13?0:1)' || erro "é preciso Node.js 22.13 ou superior; tem $("$NODE" -v)."
case "$NODE" in /root/*|/home/*) erro "o Node.js está em $NODE, uma pasta pessoal (nvm?). Instale-o para todo o sistema.";; esac
command -v npm >/dev/null || erro "npm não encontrado."
ORIGEM=$(cd "$(dirname "$0")" && pwd); DESTINO=/opt/frota
[ "$ORIGEM" != "$DESTINO" ] || erro "extraia o zip noutra pasta, não em $DESTINO."

id frota >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/frota --shell /usr/sbin/nologin frota
install -d -o frota -g frota -m 700 /var/lib/frota
NOVA=$(mktemp -d /opt/frota.XXXXXX); trap 'rm -rf "$NOVA"' EXIT
cp -r "$ORIGEM"/{server.js,package.json,package-lock.json,public} "$NOVA"/
(cd "$NOVA" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
chown -R root:root "$NOVA"; chmod -R u=rwX,go=rX "$NOVA"
[ -f /etc/frota.env ] || cp "$ORIGEM/frota.env.exemplo" /etc/frota.env
chown root:frota /etc/frota.env; chmod 640 /etc/frota.env

cat > /etc/systemd/system/frota.service <<U
[Unit]
Description=Controlo de frota
After=network-online.target
Wants=network-online.target
[Service]
User=frota
Group=frota
WorkingDirectory=$DESTINO
ExecStart=$NODE --disable-warning=ExperimentalWarning --env-file=/etc/frota.env $DESTINO/server.js
Restart=on-failure
RestartSec=3
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/frota
[Install]
WantedBy=multi-user.target
U
cat > /usr/local/bin/frota <<U
#!/bin/sh
# Uso: sudo frota repor <utilizador> | sudo frota testar-email
[ -n "\$1" ] || { echo "Uso: sudo frota repor <utilizador> | sudo frota testar-email"; exit 1; }
cd $DESTINO && exec runuser -u frota -- $NODE --disable-warning=ExperimentalWarning --env-file=/etc/frota.env $DESTINO/server.js "\$@"
U
chmod 755 /usr/local/bin/frota

systemctl stop frota 2>/dev/null || true
rm -rf "$DESTINO"; mv "$NOVA" "$DESTINO"
systemctl daemon-reload; systemctl enable --quiet frota; INICIO=$(date '+%Y-%m-%d %H:%M:%S'); systemctl start frota; sleep 3
systemctl is-active --quiet frota || { journalctl -u frota --since "$INICIO" --no-pager -o cat | tail -20; erro "a aplicação não arrancou; veja as mensagens acima."; }
journalctl -u frota --since "$INICIO" --no-pager -o cat | grep -A4 'Primeiro acesso' || true
echo "Instalado. Falta configurar o HTTPS (ver LEIA-ME.md, passo 3)."
