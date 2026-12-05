# Общие настройки и функции скриптов Claude Workspace. Подключается через source.
# shellcheck shell=bash

CW_ROOT=${CW_ROOT:-/opt/claude-workspace}
CW_DATA=${CW_DATA:-/var/lib/claude-workspace}
CW_ETC=${CW_ETC:-/etc/claude-workspace}
CW_ACME=${CW_ACME:-/var/lib/claude-workspace-acme}
CW_LOGS=${CW_LOGS:-/var/log/claude-workspace}
CW_NODE="$CW_ROOT/runtime/node/bin"
CW_NGINX="$CW_ROOT/nginx"
CW_DEFAULT_REPO=https://github.com/IoannTzar61/ClaudeWorkspace
export PATH="$CW_NODE:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

# install.env: CW_REPO, CW_HOST, CW_IP. Пишет установщик, обновляет cw-domain.
if [ -r "$CW_ETC/install.env" ]; then
  # shellcheck disable=SC1091
  . "$CW_ETC/install.env"
fi
CW_REPO=${CW_REPO:-$CW_DEFAULT_REPO}

cw_die() { echo "Ошибка: $*" >&2; exit 1; }
cw_need_root() { [ "$(id -u)" -eq 0 ] || cw_die "запустите от root (sudo)."; }

cw_json_escape() {
  local s=${1//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/ }; s=${s//$'\r'/ }; s=${s//$'\t'/ }
  printf '%s' "$s"
}

# Состояние операции для панели: cw_op <вид> <running|ok|error> <сообщение>
cw_op() {
  local tmp
  [ -d "$CW_DATA" ] || return 0
  tmp=$(mktemp "$CW_DATA/.instance-op.XXXXXX")
  printf '{"kind":"%s","state":"%s","message":"%s","at":"%s"}\n' \
    "$1" "$2" "$(cw_json_escape "$3")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$CW_DATA/instance-op.json"
}

# Не обрываем ответы Claude: ждём окончания идущих, не дольше CW_WAIT секунд (2 часа).
cw_wait_runs() {
  local runs="$CW_DATA/active-runs" waited=0 limit=${CW_WAIT:-7200}
  while [ "$(cat "$runs" 2>/dev/null || echo 0)" -gt 0 ] 2>/dev/null && [ "$waited" -lt "$limit" ]; do
    [ "$waited" -eq 0 ] && echo "Идут ответы Claude: жду их окончания перед перезапуском…"
    sleep 5
    waited=$((waited + 5))
  done
  return 0
}

# Панель запущена и отвечает локально.
cw_healthy() {
  local i
  for i in $(seq 1 40); do
    if systemctl is-active --quiet claude-workspace \
      && curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:3000/api/auth/session; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# Одна операция обслуживания за раз (обновление, домен, черновик).
cw_lock() {
  exec 9>"/run/claude-workspace-maintenance.lock"
  flock -n 9 || cw_die "уже идёт другая операция обслуживания."
}

# Заменить или добавить KEY=VALUE в env-файле, права 600.
cw_set_env() {
  local file=$1 key=$2 value=$3 tmp
  tmp=$(mktemp "$(dirname "$file")/.env-next.XXXXXX")
  { if [ -f "$file" ]; then grep -v "^${key}=" "$file" || true; fi; printf '%s=%s\n' "$key" "$value"; } >"$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

cw_public_ip() {
  local ip url
  for url in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    ip=$(curl -4 -fsS --max-time 6 "$url" 2>/dev/null | tr -d '[:space:]') || true
    if [[ "$ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then printf '%s' "$ip"; return 0; fi
  done
  return 1
}

cw_is_ip() { [[ "$1" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; }
