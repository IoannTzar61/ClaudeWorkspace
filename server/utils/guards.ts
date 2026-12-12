/**
 * Проверки безопасности без зависимостей (v0.9.4): вынесены из project-sdk.ts и project-approval.ts,
 * чтобы их можно было проверять автотестами (tests/*.test.ts, npm test) без Nuxt и SDK.
 * Любое изменение здесь — только вместе с тестами.
 */

// Команды, которые в режиме AUTO (осторожный) выполняются без подтверждения.
// Правило: для каждой команды — список разрешённых флагов. Флаг, который берёт значение,
// разрешён только в слитной форме (-n50, --lines=50): тогда он не может «съесть» следующее
// слово и подменить подкоманду (как в «systemctl -p status restart nginx»).
// Любое сомнение — спрашиваем пользователя.
const anyArgs = /^[^-]/
const flagRules: Record<string, RegExp> = {
  ls: /^-[aAlhtrSRd1FiGns]+$|^--(all|human-readable|color=never|full-time)$/,
  cat: /^-[nAbEsTv]+$/,
  head: /^-[nc]?\d+$|^-q$|^--(lines|bytes)=\d+$/,
  tail: /^-[nc]?\d+$|^-q$|^--(lines|bytes)=\+?\d+$/,
  // Без -r/-R: рекурсивный поиск может прочитать ключи и пароли в незнакомых папках.
  grep: /^-[iEFvcnlLhHowxsqmABCz0-9]+$|^--(color=never|include=[\w.,-]+|exclude=[\w.,-]+|max-count=\d+)$/,
  wc: /^-[lwcmL]+$/,
  df: /^-[hTiPlk]+$|^--(human-readable|output=[a-z,]+)$/,
  du: /^-[hsacxdk0-9]+$|^--(max-depth=\d+|summarize|human-readable)$/,
  free: /^-[hmgbtwl]+$|^--(human|mega|giga)$/,
  uptime: /^-[ps]+$/,
  uname: /^-[asnrvmpio]+$/,
  id: /^-[ugGnr]+$/,
  whoami: /^$/,
  pwd: /^$/,
  ps: /^-[auxefwlHjT]+$|^--(sort=[-+\w,%]+|forest)$|^-[ep]$/,
  stat: /^-[Lft]+$/,
  which: /^-a$/,
  lsblk: /^-[afmplnbdo]+$|^--output=[A-Z,-]+$/,
  cut: /^-[dfcb].*$|^-s$|^--(delimiter|fields)=.+$/,
  // -o, -T, --compress-program, --output и другие длинные флаги запрещены.
  sort: /^-[bdfghiMnrRsuVz]*([kt].+)?$/,
  // -K (убить), -D (дамп в файл), -F (фильтр из файла), -N (другое пространство) запрещены.
  ss: /^-[atulpnmoeiH46srxw0]+$/,
  systemctl: /^(--no-pager|--full|-l|--all|-a|--no-legend|--plain|-q|--quiet|--value|--failed|-n\d+|--lines=\d+|--(type|state|property)=[\w.,@:-]+)$/,
  // --cursor-file пишет файл, -f зависает, служебные операции (vacuum, rotate…) запрещены.
  journalctl: /^-[uUnpbrxeqkSgo].+$|^-[rxeqkab]+$|^--(no-pager|reverse|utc|no-hostname|catalog|quiet|dmesg|no-full|all|system|merge|list-boots|disk-usage)$|^--(unit|user-unit|lines|since|until|priority|grep|identifier|output|boot)=.+$/,
  nginx: /^-[tT]$/,
}
// Флаги, которые берут значение следующим словом. Это слово считается значением, а не подкомандой или путём.
const valueFlags: Record<string, Set<string>> = {
  head: new Set(['-n', '-c']),
  tail: new Set(['-n', '-c']),
  grep: new Set(['-e', '-m', '-A', '-B', '-C']),
  du: new Set(['-d']),
  ps: new Set(['-o', '-p', '-u', '-C']),
  lsblk: new Set(['-o']),
  cut: new Set(['-d', '-f', '-c', '-b']),
  sort: new Set(['-k', '-t']),
  systemctl: new Set(['-n', '-p', '-t', '--type', '--state', '--property', '--lines']),
  journalctl: new Set(['-u', '-n', '-p', '-b', '-o', '-g', '-S', '-U', '--unit', '--since', '--until', '--lines', '--priority', '--output', '--grep', '--identifier', '-t']),
}
const systemctlReadOnly = new Set([
  'status', 'is-active', 'is-enabled', 'is-failed', 'list-units', 'list-unit-files', 'list-timers', 'cat', 'show',
  'list-sockets', 'list-dependencies',
])
// Чтение этих путей всегда требует подтверждения: пароли, ключи, токены, база панели.
const secretPattern = /shadow|\.ssh|id_(rsa|dsa|ecdsa|ed25519)|\.pem\b|\.key\b|\.p12\b|app\.env|\/etc\/claude-workspace|\.sqlite|cli-account|credential|\.claude|sudoers|\.netrc|\.pgpass|environ|private|secret|token|password|\.htpasswd|letsencrypt|\/etc\/ssl|assistant-settings|rclone|claude-workspace\/cloud/i

export function touchesSecrets(text: string): boolean {
  return secretPattern.test(text)
}

export function isReadOnlyCommand(command: string): boolean {
  // Без кавычек, шаблонов и подстановок: ими можно спрятать флаг или путь от проверки.
  if (command.length > 500 || /[;&<>$`\\(){}\n\r'"*?[\]~!#]/.test(command)) return false
  if (touchesSecrets(command)) return false
  const segments = command.split('|')
  return segments.every((segment) => {
    const words = segment.trim().split(/[ \t]+/).filter(Boolean)
    const [name, ...args] = words
    const rule = name ? flagRules[name] : undefined
    if (!name || !rule) return false
    if (name === 'whoami' || name === 'pwd') return args.length === 0
    if (args.includes('--')) return false
    // Всё, что начинается с «-», должно быть в списке разрешённых флагов этой команды.
    const positional: string[] = []
    for (let index = 0; index < args.length; index++) {
      const arg = args[index]!
      if (valueFlags[name]?.has(arg)) {
        if (index + 1 >= args.length) return false
        index++
        continue
      }
      if (anyArgs.test(arg)) positional.push(arg)
      else if (!rule.test(arg)) return false
    }
    switch (name) {
      case 'systemctl': {
        const sub = positional[0]
        return Boolean(sub && systemctlReadOnly.has(sub))
      }
      case 'journalctl':
        return !args.some(arg => /^-[a-z]*f|follow|vacuum|rotate|flush|sync|relinquish|setup-keys|update-catalog|cursor-file/i.test(arg))
      case 'tail':
        return !args.some(arg => /^-[a-z]*[fF]|follow/.test(arg))
      case 'nginx':
        return args.length > 0
      // BSD-форма без дефиса («ps auxe») прошла бы как позиционный аргумент, а «e» выводит окружение процессов.
      case 'ps':
        return positional.length === 0
      default:
        return true
    }
  })
}

/** Адрес для Browser.open: только http(s) и не адреса самого сервера и локальных сетей (вторая линия к сетевой изоляции). */
export function browserUrlProblem(raw: string): string | null {
  let url: URL
  try { url = new URL(raw) } catch { return 'неверный адрес' }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'нужен адрес http:// или https://'
  if (url.username || url.password) return 'адрес с логином и паролем не открываю'
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal') return 'локальные адреса закрыты'
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'адреса сервера и локальных сетей закрыты'
  } else if (/^\d+$/.test(host) || /^0x/i.test(host)) {
    return 'числовые адреса в такой записи не открываю'
  } else if (host.includes(':')) {
    if (host === '::' || host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || host.startsWith('::ffff:')) {
      return 'адреса сервера и локальных сетей закрыты'
    }
  }
  return null
}

/** Пакеты ядра в изолированном юните не поставить (/boot и модули только для чтения), dpkg останется недонастроенным. */
const kernelPackagePattern = /\b(dist-upgrade|full-upgrade)\b|\blinux-(image|headers|modules|generic|virtual|kvm|aws|azure|gcp|oem|lowlatency)|\b(grub-install|update-grub|update-initramfs|modprobe|insmod|rmmod|kexec|sysctl\s+-w)\b/

export function sandboxRefusal(command: string): string | undefined {
  if (kernelPackagePattern.test(command)) {
    return 'В «Обычном чате» ядро защищено: обновление ядра, загрузчика, модулей и параметров ядра (dist-upgrade, '
      + 'full-upgrade, пакеты linux-*, grub, initramfs, modprobe, sysctl -w) здесь недоступно. Для обычного обновления '
      + 'пакетов используй apt-get upgrade (оно не ставит новые ядра). Ядро обновляют в режиме «Сервер» (/mode server).'
  }
  return undefined
}
