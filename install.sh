#!/usr/bin/env bash
# Claude Workspace — установка одной командой (Ubuntu 22.04/24.04, Debian 12/13; amd64 или arm64):
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/IoannTzar61/ClaudeWorkspace/main/install.sh)
#
# Параметры:  --version vX.Y.Z   поставить эту версию (по умолчанию последнюю)
#             --branch main      поставить ветку, а не версию (для разработки)
#             --ip 203.0.113.10  публичный IPv4, если он не определился сам
#             --check            только проверить сервер, ничего не ставить
# Создано Scan&Fix · https://safrnd.ru
set -Eeuo pipefail
umask 022

REPO=${CW_REPO:-https://github.com/IoannTzar61/ClaudeWorkspace}
NODE_VERSION=24.22.3
LEGO_VERSION=5.8.0
RCLONE_VERSION=1.76.0
ROOT=/opt/claude-workspace
DATA=/var/lib/claude-workspace
ETC=/etc/claude-workspace
want_version=""; want_branch=""; public_ip=""; only_check=0

while [ $# -gt 0 ]; do
  case "$1" in
    --version) want_version=$2; shift ;;
    --branch) want_branch=$2; shift ;;
    --ip) public_ip=$2; shift ;;
    --repo) REPO=$2; shift ;;
    --check) only_check=1 ;;
    -h|--help) sed -n '2,12p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Неизвестный параметр: $1" >&2; exit 1 ;;
  esac
  shift
done

c_ok=$'\e[32m'; c_warn=$'\e[33m'; c_err=$'\e[31m'; c_b=$'\e[1m'; c_0=$'\e[0m'
[ -t 1 ] || { c_ok=; c_warn=; c_err=; c_b=; c_0=; }
step() { printf '\n%s==> %s%s\n' "$c_b" "$*" "$c_0"; }
warn() { printf '%s!  %s%s\n' "$c_warn" "$*" "$c_0"; }
die() { printf '%sОшибка: %s%s\n' "$c_err" "$*" "$c_0" >&2; exit 1; }
trap 'die "установка прервана на строке $LINENO. Исправьте причину и запустите команду снова."' ERR

# ---------- Проверки ----------
step "Проверяю сервер"
[ "$(id -u)" -eq 0 ] || die "запустите от root: sudo -i, затем команду установки."
[ -d /run/systemd/system ] || die "нужен systemd."
. /etc/os-release
case "$ID:${VERSION_ID:-}" in
  ubuntu:22.04|ubuntu:24.04|ubuntu:24.10|ubuntu:25.04|debian:12|debian:13) ;;
  *) warn "система $PRETTY_NAME не проверялась (нужны Ubuntu 22.04+/Debian 12+). Продолжаю на свой риск." ;;
esac
case "$(uname -m)" in
  x86_64) NARCH=x64; GARCH=amd64 ;;
  aarch64|arm64) NARCH=arm64; GARCH=arm64 ;;
  *) die "процессор $(uname -m) не поддерживается (нужен x86_64 или arm64)." ;;
esac
if [ -d "$ROOT/app/.output" ]; then
  die "Claude Workspace уже установлен. Обновление: Настройки → Обновления или cw-admin update."
fi
for port in 80 443; do
  if ss -ltnH "sport = :$port" 2>/dev/null | grep -q .; then
    die "порт $port занят ($(ss -ltnpH "sport = :$port" | sed -n 's/.*users:((\"\([^\"]*\)\".*/\1/p' | head -1)). Панели нужны свободные 80 и 443."
  fi
done
mem_mb=$(( $(awk '/MemTotal/{print $2}' /proc/meminfo) / 1024 ))
swap_mb=$(( $(awk '/SwapTotal/{print $2}' /proc/meminfo) / 1024 ))
free_gb=$(( $(df -Pk / | awk 'NR==2{print $4}') / 1024 / 1024 ))
[ "$free_gb" -ge 4 ] || die "на диске свободно ${free_gb} ГБ, нужно хотя бы 4 ГБ."
echo "Система: $PRETTY_NAME, $(uname -m), память ${mem_mb} МБ, своп ${swap_mb} МБ, свободно ${free_gb} ГБ."

if [ -z "$public_ip" ]; then
  for url in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    public_ip=$(curl -4 -fsS --max-time 6 "$url" 2>/dev/null | tr -d '[:space:]') || true
    [[ "$public_ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] && break
    public_ip=""
  done
fi
[[ "$public_ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "не удалось узнать публичный IPv4. Укажите его: --ip 203.0.113.10"
echo "Публичный адрес: $public_ip"
if [ "$only_check" -eq 1 ]; then printf '%sСервер подходит.%s\n' "$c_ok" "$c_0"; exit 0; fi

# ---------- Пакеты и программы ----------
if [ $((mem_mb + swap_mb)) -lt 2000 ] && [ ! -f /swapfile-claude-workspace ]; then
  step "Памяти мало для сборки — добавляю файл подкачки 2 ГБ"
  fallocate -l 2G /swapfile-claude-workspace || dd if=/dev/zero of=/swapfile-claude-workspace bs=1M count=2048
  chmod 600 /swapfile-claude-workspace
  mkswap -q /swapfile-claude-workspace
  swapon /swapfile-claude-workspace
  grep -q swapfile-claude-workspace /etc/fstab || echo '/swapfile-claude-workspace none swap sw 0 0' >>/etc/fstab
fi

step "Ставлю системные пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends curl ca-certificates git openssl tar xz-utils unzip rsync \
  util-linux bsdutils iproute2 >/dev/null

TMP=$(mktemp -d /tmp/cw-install.XXXXXX)
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

fetch() { curl -fsSL --retry 3 --connect-timeout 15 -o "$2" "$1"; }
verify() { # file sums-file name
  local want
  want=$(awk -v n="$3" '$2==n || $2=="*"n {print $1}' "$2" | head -1)
  [ -n "$want" ] || die "нет контрольной суммы для $3."
  echo "$want  $1" | sha256sum -c --quiet - || die "контрольная сумма $3 не совпала — файл повреждён или подменён."
}

mkdir -p "$ROOT/runtime" "$ROOT/nginx/bin" "$ROOT/nginx/acme-webroot" "$ROOT/bin" "$ROOT/rclone" "$ROOT/backups"
install -d -m 700 "$ETC" "$DATA"

step "Node.js $NODE_VERSION"
n="node-v$NODE_VERSION-linux-$NARCH.tar.xz"
fetch "https://nodejs.org/dist/v$NODE_VERSION/$n" "$TMP/$n"
fetch "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" "$TMP/node.sums"
verify "$TMP/$n" "$TMP/node.sums" "$n"
tar -C "$ROOT/runtime" -xJf "$TMP/$n"
ln -sfn "$ROOT/runtime/node-v$NODE_VERSION-linux-$NARCH" "$ROOT/runtime/node"
export PATH="$ROOT/runtime/node/bin:$PATH"

step "Nginx (отдельная копия в $ROOT/nginx, системный не трогается)"
(cd "$TMP" && apt-get download -qq nginx nginx-common >/dev/null 2>&1) || die "не удалось скачать пакет nginx."
for deb in "$TMP"/nginx*.deb; do dpkg-deb -x "$deb" "$TMP/nginx-x"; done
if [ ! -x "$TMP/nginx-x/usr/sbin/nginx" ]; then
  (cd "$TMP" && apt-get download -qq nginx-core >/dev/null 2>&1 && dpkg-deb -x "$TMP"/nginx-core*.deb "$TMP/nginx-x") || true
fi
[ -x "$TMP/nginx-x/usr/sbin/nginx" ] || die "в пакете nginx нет программы nginx."
install -m 755 "$TMP/nginx-x/usr/sbin/nginx" "$ROOT/nginx/bin/nginx"
install -m 644 "$TMP/nginx-x/etc/nginx/mime.types" "$ROOT/nginx/mime.types"
"$ROOT/nginx/bin/nginx" -v

step "lego $LEGO_VERSION (сертификаты Let's Encrypt)"
n="lego_v${LEGO_VERSION}_linux_$GARCH.tar.gz"
fetch "https://github.com/go-acme/lego/releases/download/v$LEGO_VERSION/$n" "$TMP/$n"
fetch "https://github.com/go-acme/lego/releases/download/v$LEGO_VERSION/lego_${LEGO_VERSION}_checksums.txt" "$TMP/lego.sums"
verify "$TMP/$n" "$TMP/lego.sums" "$n"
tar -C "$TMP" -xzf "$TMP/$n" lego
install -m 755 "$TMP/lego" "$ROOT/nginx/bin/lego"

step "rclone $RCLONE_VERSION (облачные диски)"
n="rclone-v$RCLONE_VERSION-linux-$GARCH.zip"
fetch "https://downloads.rclone.org/v$RCLONE_VERSION/$n" "$TMP/$n"
fetch "https://downloads.rclone.org/v$RCLONE_VERSION/SHA256SUMS" "$TMP/rclone.sums"
verify "$TMP/$n" "$TMP/rclone.sums" "$n"
unzip -q -j "$TMP/$n" "*/rclone" -d "$TMP/rclone-x"
install -m 755 "$TMP/rclone-x/rclone" "$ROOT/rclone/rclone"

# ---------- Панель ----------
step "Скачиваю Claude Workspace"
export GIT_TERMINAL_PROMPT=0
if [ -z "$want_branch" ] && [ -z "$want_version" ]; then
  want_version=$(git ls-remote --tags --refs "$REPO.git" | awk -F/ '{print $3}' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)
  [ -n "$want_version" ] || want_branch=main
fi
ref=${want_version:-$want_branch}
git clone -q --depth 1 --branch "$ref" "$REPO.git" "$TMP/src"
rev=$(git -C "$TMP/src" rev-parse HEAD)
echo "Версия: $ref ($(printf '%s' "$rev" | cut -c1-12))"
mkdir -p "$ROOT/app" "$ROOT/project-base"
for target in "$ROOT/app" "$ROOT/project-base"; do
  tar -C "$TMP/src" --exclude=.git -cf - . | tar -C "$target" -xf -
done
printf '%s\n' "${want_version:-$want_branch}" >"$ROOT/app/VERSION"
printf '%s\n' "$rev" >"$ROOT/app/REVISION"
chmod -R u=rwX,go=rX "$ROOT/project-base"

step "Ставлю зависимости и собираю (2–5 минут)"
(cd "$ROOT/app" && npm ci --no-audit --no-fund --loglevel=error && npm run build >/dev/null)
[ -f "$ROOT/app/.output/server/index.mjs" ] || die "сборка не создала .output."

# ---------- Настройки ----------
step "Настройки и службы"
umask 077
cat >"$ETC/install.env" <<CONF
CW_REPO=$REPO
CW_HOST=$public_ip
CW_IP=$public_ip
CONF
cat >"$ETC/app.env" <<CONF
WORKSPACE_ORIGIN=https://$public_ip
WORKSPACE_ASSISTANT_MODE=subscription
WORKSPACE_DB_PATH=$DATA/workspace.sqlite
WORKSPACE_AGENT_DIR=$DATA/agent
CONF
chmod 600 "$ETC/install.env" "$ETC/app.env"
# IP, с которого идёт установка, fail2ban не заблокирует (список: $ETC/trusted-ips, правка: cw-admin trust).
installer_ip=${SSH_CLIENT:-$(who -m 2>/dev/null | sed -n 's/.*(\(.*\)).*/\1/p')}
installer_ip=${installer_ip%% *}
if [[ "$installer_ip" =~ ^[0-9A-Fa-f:.]+$ ]] && ! awk -v ip="$installer_ip" '$1==ip{f=1} END{exit !f}' "$ETC/trusted-ips" 2>/dev/null; then
  printf '%s # установка %s\n' "$installer_ip" "$(date +%F)" >>"$ETC/trusted-ips"
fi
umask 022

U=/etc/systemd/system
install -m 644 "$ROOT/app/deploy/systemd/claude-workspace.service" "$U/"
install -d "$U/claude-workspace.service.d" "$U/claude-workspace-nginx.service.d"
install -m 644 "$ROOT/app/deploy/systemd/claude-workspace.service.d/root.conf" "$U/claude-workspace.service.d/"
install -m 644 "$ROOT/app/deploy/systemd/claude-workspace-nginx.service" "$U/"
install -m 644 "$ROOT/app/deploy/systemd/claude-workspace-acme-renew.timer" "$U/"
install -m 644 "$ROOT/app/deploy/nginx/proxy.conf" "$ROOT/nginx/proxy.conf"
# Скрипты обслуживания, шаблоны, таймер проверки обновлений, команда cw-admin.
bash "$ROOT/app/deploy/bin/cw-update" --install-support "$ROOT/app"
ln -sfn "$ROOT/bin/apply-draft" "$ROOT/apply-draft"
systemctl daemon-reload
systemctl enable -q claude-workspace claude-workspace-nginx
systemctl restart claude-workspace
for i in $(seq 1 40); do curl -fsS -o /dev/null --max-time 3 http://127.0.0.1:3000/api/auth/session && break; sleep 1; done
curl -fsS -o /dev/null --max-time 3 http://127.0.0.1:3000/api/auth/session || die "панель не запустилась: journalctl -u claude-workspace -n 50"

if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q 'Status: active'; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  echo "Брандмауэр ufw: открыл порты 80 и 443."
fi

step "HTTPS для $public_ip"
"$ROOT/bin/cw-domain" --install

link=$("$ROOT/bin/cw-admin" setup-link)
trap - ERR
printf '\n%s Claude Workspace установлен. %s\n\n' "$c_ok$c_b" "$c_0"
printf 'Откройте ссылку и придумайте пароль администратора (логин admin):\n\n  %s%s%s\n\n' "$c_b" "$link" "$c_0"
cat <<TEXT
Ссылка одноразовая: не пересылайте её никому, после создания пароля она перестанет работать.
Потеряли ссылку — выполните на сервере:  cw-admin setup-link

После входа:
  1. Настройки → Подключение — войдите в свой аккаунт Claude (подписка) или введите ключ API.
  2. Настройки → Обновления — укажите домен, если он есть (A-запись домена должна указывать на $public_ip).

Полезные команды:  cw-admin status | cw-admin update | cw-admin reset-password | cw-admin logs
TEXT
