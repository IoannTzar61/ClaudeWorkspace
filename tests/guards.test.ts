import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserUrlProblem, isReadOnlyCommand, sandboxRefusal, touchesSecrets } from '../server/utils/guards.ts'

/* Режим AUTO: какие команды выполняются без подтверждения. Ошибка «пропустить лишнее» здесь — дыра. */

test('AUTO: простые команды чтения проходят без подтверждения', () => {
  for (const command of [
    'ls -la /var/www',
    'df -h',
    'free -h',
    'uptime',
    'whoami',
    'systemctl status nginx --no-pager',
    'systemctl --no-pager status nginx',
    'systemctl is-active claude-workspace',
    'journalctl -u nginx -n 100 --no-pager',
    'journalctl --unit=nginx --since=today --no-pager',
    'tail -n 50 /var/log/nginx/error.log',
    'head -20 /etc/os-release',
    'ss -tlnp',
    'ps -ef',
    'grep -n server_name /etc/nginx/sites-enabled/default',
    'cat /etc/hostname | wc -l',
    'nginx -t',
  ]) assert.equal(isReadOnlyCommand(command), true, command)
})

test('AUTO: изменения, цепочки и подстановки требуют подтверждения', () => {
  for (const command of [
    'rm -rf /tmp/x',
    'systemctl restart nginx',
    'systemctl -p status restart nginx',
    'systemctl stop claude-workspace',
    'ls; rm -rf /',
    'ls && reboot',
    'ls > /etc/passwd',
    'cat $(echo /etc/hostname)',
    'cat `id`',
    "cat '/etc/hostname'",
    'ls *',
    'ls ~',
    'cat /etc/hostname | sh',
    'cat /etc/hostname | tee /tmp/x',
    'grep -r password /',
    'grep -R x /etc',
    'tail -f /var/log/syslog',
    'tail -Fn5 /var/log/syslog',
    'journalctl -f',
    'journalctl --vacuum-size=1M',
    'journalctl --rotate',
    'journalctl --cursor-file=/tmp/c',
    'sort -o /etc/passwd /tmp/x',
    'sort --output=/etc/passwd /tmp/x',
    'ss -K dst 1.2.3.4',
    // BSD-форма без дефиса спрашивает всегда: в «ps auxe» буква e выводит окружение процессов.
    'ps aux',
    'ps auxe',
    'ps e',
    'nginx',
    'nginx -s stop',
    'whoami x',
    'ls -- -rf',
    'head -n',
    'find / -delete',
    'sudo ls',
    'env',
    '',
    'ls\nrm -rf /',
    'ls ' + 'a'.repeat(600),
  ]) assert.equal(isReadOnlyCommand(command), false, JSON.stringify(command))
})

test('AUTO: пути к паролям и ключам всегда спрашивают', () => {
  for (const command of [
    'cat /etc/shadow',
    'cat /root/.ssh/id_ed25519',
    'cat /etc/claude-workspace/app.env',
    'ls /etc/claude-workspace',
    'cat /var/lib/claude-workspace/workspace.sqlite',
    'cat /etc/letsencrypt/live/x/privkey.pem',
    'cat /root/.config/rclone/rclone.conf',
    'cat /proc/1/environ',
    'cat /root/.claude/.credentials.json',
  ]) {
    assert.equal(touchesSecrets(command), true, command)
    assert.equal(isReadOnlyCommand(command), false, command)
  }
  assert.equal(touchesSecrets('ls /var/www'), false)
})

/* Инструмент Browser: адреса самого сервера и локальных сетей закрыты (вторая линия к iptables). */

test('Browser: обычные сайты открываются', () => {
  for (const url of [
    'https://safrnd.ru/',
    'http://example.com/path?q=1#top',
    'https://8.8.8.8/',
    'https://172.15.0.1/',
    'https://172.32.0.1/',
    'https://100.63.0.1/',
    'https://[2a00:1450:4010:c0e::8a]/',
  ]) assert.equal(browserUrlProblem(url), null, url)
})

test('Browser: локальные адреса, частные сети и обходные записи закрыты', () => {
  for (const url of [
    'http://localhost:3000/',
    'http://app.localhost/',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://0.0.0.0:8080/',
    'http://0x7f000001/',
    'http://2130706433/',
    'http://017700000001/',
    'http://10.0.0.5/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/',
    'http://100.64.0.1/',
    'http://[::1]/',
    'http://[::]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'file:///etc/passwd',
    'chrome://settings',
    'javascript:alert(1)',
    'data:text/html,hi',
    'ftp://example.com/',
    'https://user:pass@example.com/',
    'не адрес',
  ]) assert.notEqual(browserUrlProblem(url), null, url)
})

/* «Обычный чат»: ядро и загрузчик не трогаем из защищённого юнита. */

test('Обычный чат: команды для ядра отклоняются', () => {
  for (const command of [
    'apt-get dist-upgrade -y',
    'apt full-upgrade',
    'apt-get install linux-image-generic',
    'apt install -y linux-headers-6.8.0-60',
    'update-grub',
    'grub-install /dev/sda',
    'update-initramfs -u',
    'modprobe br_netfilter',
    'rmmod x',
    'sysctl -w net.ipv4.ip_forward=1',
    'kexec -l /boot/vmlinuz',
  ]) assert.ok(sandboxRefusal(command), command)
})

test('Обычный чат: обычная работа с пакетами и системой не блокируется', () => {
  for (const command of [
    'apt-get update',
    'apt-get upgrade -y',
    'apt-get install -y nginx fail2ban',
    'sysctl net.ipv4.ip_forward',
    'systemctl restart nginx',
    'ls /boot',
  ]) assert.equal(sandboxRefusal(command), undefined, command)
})
