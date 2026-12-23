#!/usr/bin/env bash
# REGVIAT NAO AVR: instala ou atualiza tudo numa LXC Debian 12/13 ou Ubuntu 22.04/24.04.
# Executar como root DENTRO da LXC (não no servidor Proxmox):
#
#   apt-get update && apt-get install -y curl && curl -fsSL https://raw.githubusercontent.com/naoavr/controlo-viaturas/main/instalar-lxc.sh | bash
#
# Opções (acrescentar a seguir a "bash", assim: | bash -s -- --dominio frota.exemplo.pt):
#   --dominio NOME   domínio da aplicação
#   --email EMAIL    com --dominio, pede um certificado Let's Encrypt (aceita os termos do serviço)
#   --proxy IP       IP do proxy que está à frente desta LXC, para reconhecer o IP real dos visitantes.
#                    Indique-o sempre que houver um proxy (127.0.0.1 se for o cloudflared nesta mesma LXC)
#
# Instala: Node.js 24, nginx, openssl, a aplicação e, só com --email, o certbot.
# Repetir o comando atualiza a aplicação. Os dados (/var/lib/frota) e o /etc/frota.env são mantidos;
# a configuração do nginx só é refeita se for indicada alguma opção.
set -euo pipefail

REPO=naoavr/controlo-viaturas
RAMO=main
NODE_VERSAO=24
SITE=/etc/nginx/sites-available/frota
CERT=/etc/ssl/frota
DOMINIO='' EMAIL='' PROXY_IP=''

erro() { echo "ERRO: $*" >&2; exit 1; }
passo() { echo; echo "==> $*"; }

ler_opcoes() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --dominio|--email|--proxy) [ -n "${2:-}" ] || erro "falta o valor de $1." ;;
      *) erro "opção desconhecida: $1" ;;
    esac
    case "$1" in
      --dominio) DOMINIO=${2,,} ;;
      --email) EMAIL=$2 ;;
      --proxy) PROXY_IP=$2 ;;
    esac
    shift 2
  done
  [[ -z "$DOMINIO" || "$DOMINIO" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || erro "domínio inválido: $DOMINIO"
  [[ -z "$EMAIL" || "$EMAIL" =~ ^[^[:space:]@]+@[^[:space:]@]+$ ]] || erro "email inválido: $EMAIL"
  [[ -z "$PROXY_IP" || "$PROXY_IP" =~ ^[0-9a-fA-F.:/]+$ ]] || erro "IP inválido: $PROXY_IP"
  [ -z "$EMAIL" ] || [ -n "$DOMINIO" ] || erro "--email precisa de --dominio."
}

verificar_sistema() {
  [ "$(id -u)" = 0 ] || erro "execute como root."
  ! command -v pveversion >/dev/null || erro "este é o servidor Proxmox. Execute o comando dentro da LXC."
  [ -d /run/systemd/system ] || erro "é preciso systemd em execução."
  # shellcheck disable=SC1091
  . /etc/os-release
  case "${ID:-}" in debian|ubuntu) ;; *) erro "só são suportados Debian e Ubuntu; este sistema é ${ID:-desconhecido}." ;; esac
  case "$(dpkg --print-architecture)" in amd64|arm64) ;; *) erro "arquitetura não suportada: $(dpkg --print-architecture)" ;; esac
}

apt_instalar() { apt-get install -y -qq --no-install-recommends "$@" </dev/null >/dev/null; }

node_serve() {
  local n; n=$(command -v node) && command -v npm >/dev/null || return 1
  case "$(readlink -f "$n")" in /root/*|/home/*) return 1 ;; esac
  "$n" -e 'const[a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=13?0:1)'
}

instalar_dependencias() {
  export DEBIAN_FRONTEND=noninteractive
  passo "A instalar as dependências do sistema"
  apt-get update -qq </dev/null
  apt_instalar ca-certificates curl gnupg openssl tar gzip nginx tzdata

  if node_serve; then
    echo "Node.js $(node -v) já instalado."
  else
    passo "A instalar o Node.js $NODE_VERSAO"
    install -d -m 755 /etc/apt/keyrings
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
    chmod 644 /etc/apt/keyrings/nodesource.gpg
    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_VERSAO.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
    apt-get update -qq </dev/null
    apt_instalar nodejs
    hash -r
    node_serve || erro "o Node.js instalado não serve ($(node -v 2>/dev/null || echo ausente))."
    echo "Node.js $(node -v) instalado."
  fi
}

# Uma LXC sem "nesting" pode não permitir o isolamento pedido pelo serviço, e ele não arrancaria.
ajustar_isolamento() {
  local d=/etc/systemd/system/frota.service.d
  if systemd-run --quiet --wait --collect -p PrivateTmp=true -p ProtectHome=true -p ProtectSystem=strict /bin/true </dev/null 2>/dev/null; then
    rm -f "$d/lxc.conf"
  else
    echo "AVISO: esta LXC não permite o isolamento do systemd (nesting desligado); o serviço fica sem essa proteção extra."
    install -d "$d"
    printf '[Service]\nPrivateTmp=false\nProtectHome=false\nProtectSystem=false\nReadWritePaths=\n' >"$d/lxc.conf"
  fi
}

instalar_aplicacao() {
  passo "A descarregar e instalar a aplicação"
  TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$RAMO" | tar -xz -C "$TMP" --strip-components=1
  [ -f "$TMP/instalar.sh" ] || erro "a transferência do GitHub não trouxe a aplicação."
  ajustar_isolamento
  bash "$TMP/instalar.sh" </dev/null | { grep -v '^Instalado\. Falta' || true; }
}

ler_env() { sed -n "s/^$1=//p" /etc/frota.env | tail -1 | tr -d "\"' \r"; }

configurar_nginx() {
  if [ -f "$SITE" ] && [ -z "$DOMINIO$PROXY_IP" ]; then
    echo "Configuração do nginx mantida."
    return
  fi
  passo "A configurar o nginx com HTTPS"
  local porta v6='' v6s='' real=''
  porta=$(ler_env PORTA); porta=${porta:-3000}
  if [ -s /proc/net/if_inet6 ]; then v6='listen [::]:80 default_server;' v6s='listen [::]:443 ssl default_server;'; fi
  if [ -n "$PROXY_IP" ]; then real="set_real_ip_from $PROXY_IP; real_ip_header X-Forwarded-For;"; fi

  install -d -m 700 "$CERT"
  if [ ! -f "$CERT/cert.pem" ] || [ -n "$DOMINIO" ]; then
    local san="IP:$IP"; [ -z "$DOMINIO" ] || san="DNS:$DOMINIO,$san"
    openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=${DOMINIO:-$IP}" -addext "subjectAltName=$san" \
      -keyout "$CERT/chave.pem" -out "$CERT/cert.pem" 2>/dev/null
    chmod 600 "$CERT/chave.pem"
  fi
  local cert="$CERT/cert.pem" chave="$CERT/chave.pem" le="/etc/letsencrypt/live/$DOMINIO"
  if [ -n "$DOMINIO" ] && [ -f "$le/fullchain.pem" ]; then cert="$le/fullchain.pem" chave="$le/privkey.pem"; fi

  cat >"$SITE" <<N
# Criado por instalar-lxc.sh
server {
    listen 80 default_server;
    listen 443 ssl default_server;
    $v6
    $v6s
    server_name ${DOMINIO:-_};
    ssl_certificate $cert;
    ssl_certificate_key $chave;
    $real

    # Na porta 80 só passa o que já chegou por HTTPS a um proxy à frente desta LXC
    set \$inseguro "\$scheme:\$http_x_forwarded_proto";
    location / {
        if (\$inseguro !~ "^https:|:https\$") { return 301 https://\$host\$request_uri; }
        proxy_pass http://127.0.0.1:$porta;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
    }
}
N
  rm -f /etc/nginx/sites-enabled/default
  ln -sf "$SITE" /etc/nginx/sites-enabled/frota
  nginx -t 2>/dev/null || { nginx -t || true; erro "a configuração do nginx tem erros."; }
  systemctl enable --quiet nginx
  systemctl restart nginx

  # Endereço usado nos emails: só muda se foi indicado um domínio ou se ainda é o de exemplo
  if [ -n "$DOMINIO" ] || [ "$(ler_env URL_APP)" = https://frota.exemplo.pt ]; then
    sed -i "s|^URL_APP=.*|URL_APP=https://${DOMINIO:-$IP}|" /etc/frota.env
    systemctl restart frota
  fi
}

pedir_certificado() {
  [ -n "$EMAIL" ] || return 0
  passo "A pedir o certificado Let's Encrypt para $DOMINIO"
  apt_instalar certbot python3-certbot-nginx
  if certbot --nginx -n --agree-tos --no-redirect --keep-until-expiring -m "$EMAIL" -d "$DOMINIO" </dev/null; then
    CERTIFICADO=1
  else
    echo "AVISO: o certificado não foi emitido. Confirme que $DOMINIO aponta para aqui e que a porta 80 está acessível da internet, e repita o comando."
  fi
}

verificar_resultado() {
  for _ in {1..10}; do
    [ "$(curl -ksS --noproxy '*' -m 5 https://127.0.0.1/saude 2>/dev/null)" != ok ] || return 0
    sleep 1
  done
  erro "a aplicação não responde por HTTPS. Veja: journalctl -u frota -n 50"
}

main() {
  ler_opcoes "$@"
  verificar_sistema
  CERTIFICADO=0
  instalar_dependencias
  IP=$(hostname -I | awk '{print $1}'); IP=${IP:-127.0.0.1}
  instalar_aplicacao
  configurar_nginx
  pedir_certificado
  verificar_resultado

  echo
  echo "=== Concluído ==="
  echo "Endereço: $(ler_env URL_APP)"
  if [ "$CERTIFICADO" = 0 ] && ! grep -q /etc/letsencrypt/ "$SITE"; then
    echo "O certificado é autoassinado: o browser mostra um aviso."
  fi
  if ! grep -q set_real_ip_from "$SITE"; then
    echo "IMPORTANTE: se houver outro proxy ou um túnel Cloudflare à frente desta LXC, repita o comando com --proxy IP."
    echo "Sem isso todos os visitantes parecem ter o mesmo IP, e as tentativas de um estranho podem bloquear novas entradas."
  fi
  echo "Configuração (email, etc.): nano /etc/frota.env && systemctl restart frota"
  echo "Palavra-passe perdida:      frota repor gestor"
}

main "$@"
