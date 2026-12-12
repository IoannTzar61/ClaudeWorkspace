# Neko + Chromium с портом отладки для агента (CDP, только 127.0.0.1) и отдельным профилем.
# Политики Neko заменяются нашими: те же правила плюс разрешённая отладка, всплывающие окна и блокировка localhost.
ARG NEKO_IMAGE=ghcr.io/m1k1o/neko/chromium:3@sha256:270face8b8111e639744fb7bcdbbf0deed227900bb89d58b2f8adfc12af8c41e
FROM ${NEKO_IMAGE}
USER root
# Если в новой версии Neko строка запуска изменится, сборка упадёт здесь, а не в рабочем браузере.
RUN set -eu; f=/etc/neko/supervisord/chromium.conf; \
    test -f "$f"; \
    grep -q -- '--no-sandbox' "$f"; \
    grep -q -- '--user-data-dir=/home/neko/.config/chromium' "$f"; \
    sed -i -e 's#--no-sandbox#--no-sandbox --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222#' \
           -e 's#--user-data-dir=/home/neko/.config/chromium#--user-data-dir=/home/neko/cw-profile#' "$f"; \
    grep -q -- '--remote-debugging-port=9222' "$f"; \
    grep -q -- '--user-data-dir=/home/neko/cw-profile' "$f"; \
    install -d -o neko -g neko /home/neko/cw-profile
COPY policies.json /etc/chromium/policies/managed/policies.json
# Мост CDP для панели (v0.9.4): unix-сокет в /run/cw-cdp (папка с сервера, 0700 root), порт 9222 не публикуется.
COPY cw-cdp-bridge.py /usr/local/bin/cw-cdp-bridge.py
RUN set -eu; chmod 755 /usr/local/bin/cw-cdp-bridge.py; install -d -m 700 /run/cw-cdp; \
    printf '%s\n' '[program:cw-cdp-bridge]' 'command=/usr/bin/python3 /usr/local/bin/cw-cdp-bridge.py' \
      'autorestart=true' 'priority=900' 'user=root' 'stdout_logfile=/var/log/neko/cw-cdp-bridge.log' \
      'stdout_logfile_maxbytes=1MB' 'stdout_logfile_backups=1' 'redirect_stderr=true' \
      > /etc/neko/supervisord/cw-cdp-bridge.conf
# Neko обслуживает всё под /browser (NEKO_SERVER_PATH_PREFIX), поэтому штатная проверка /health давала 404 и «unhealthy».
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=4 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${NEKO_SERVER_BIND##*:}/browser/health" || exit 1
