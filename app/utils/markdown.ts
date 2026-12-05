// Минимальный безопасный рендерер Markdown без внешних зависимостей.
// Весь исходный текст сначала экранируется, поэтому HTML из ответа Claude
// никогда не попадает в страницу как разметка. Ссылки разрешены только http(s).

const escapeMap: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, char => escapeMap[char]!)
}

function inline(text: string): string {
  // Нечётные элементы — содержимое `inline code`, его не форматируем.
  return text.split(/(`[^`\n]+`)/g).map((part, index) => {
    if (index % 2 === 1) return '<code>' + escapeHtml(part.slice(1, -1)) + '</code>'
    // Адреса прячем под метки до форматирования: «__», «*» и «~~» внутри URL не должны его ломать.
    const links: string[] = []
    const hold = (html: string) => '\u0000' + (links.push(html) - 1) + '\u0000'
    const anchor = (url: string, label: string) =>
      '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
    let html = escapeHtml(part.replace(/\u0000/g, ''))
    html = html.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_, label: string, url: string) => hold('\u0001' + url + '\u0001' + label))
    // Голые адреса; точку, запятую и скобку в конце считаем знаком препинания.
    html = html.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"&]/g, url => hold(anchor(url, url)))
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    html = html.replace(/(^|[^\w])__([^_\n]+)__(?!\w)/g, '$1<strong>$2</strong>')
    html = html.replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, '$1<em>$2</em>')
    html = html.replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    // Подпись ссылки форматируется как обычный текст, адрес — нет.
    return html.replace(/\u0000(\d+)\u0000/g, (_, index: string) => {
      const saved = links[Number(index)] ?? ''
      if (!saved.startsWith('\u0001')) return saved
      const [, url = '', label = ''] = saved.split('\u0001')
      return anchor(url, label.replace(/\u0000(\d+)\u0000/g, (__, inner: string) => links[Number(inner)] ?? ''))
    })
  }).join('')
}

const fenceRe = /^\s*(```|~~~)\s*([\w+#.-]{0,24})\s*$/
const headingRe = /^(#{1,6})\s+(.*)$/
const hrRe = /^\s*([-*_])(\s*\1){2,}\s*$/
const quoteRe = /^\s*>\s?(.*)$/
const listRe = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/
const tableSepRe = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

function splitRow(row: string): string[] {
  return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

function isTableStart(lines: string[], i: number): boolean {
  return lines[i]!.includes('|') && i + 1 < lines.length && tableSepRe.test(lines[i + 1]!)
}

function isBlockStart(lines: string[], i: number): boolean {
  const line = lines[i]!
  return fenceRe.test(line) || headingRe.test(line) || hrRe.test(line) || quoteRe.test(line)
    || listRe.test(line) || isTableStart(lines, i)
}

function renderBlocks(lines: string[], depth: number): string {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) { i++; continue }

    const fence = fenceRe.exec(line)
    if (fence) {
      const marker = fence[1]!
      const lang = fence[2] ?? ''
      const body: string[] = []
      i++
      // Незакрытый блок (идёт поток) продолжается до конца текста.
      while (i < lines.length && lines[i]!.trim() !== marker) body.push(lines[i++]!)
      i++
      // Нажатие на «Копировать» обрабатывает app.vue (onThreadClick).
      out.push('<div class="md-code">' + (lang ? '<span class="md-lang">' + escapeHtml(lang) + '</span>' : '')
        + '<button type="button" class="md-copy">Копировать</button>'
        + '<pre><code>' + escapeHtml(body.join('\n')) + '</code></pre></div>')
      continue
    }

    const heading = headingRe.exec(line)
    if (heading) {
      const level = Math.min(heading[1]!.length + 2, 6)
      out.push('<h' + level + '>' + inline(heading[2]!) + '</h' + level + '>')
      i++
      continue
    }

    if (hrRe.test(line)) { out.push('<hr>'); i++; continue }

    if (quoteRe.test(line)) {
      const body: string[] = []
      while (i < lines.length && quoteRe.test(lines[i]!)) body.push(quoteRe.exec(lines[i++]!)![1]!)
      out.push('<blockquote>' + (depth < 4 ? renderBlocks(body, depth + 1) : inline(body.join(' '))) + '</blockquote>')
      continue
    }

    if (isTableStart(lines, i)) {
      const head = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) rows.push(splitRow(lines[i++]!))
      out.push('<div class="md-table"><table><thead><tr>' + head.map(cell => '<th>' + inline(cell) + '</th>').join('')
        + '</tr></thead><tbody>' + rows.map(row => '<tr>' + head.map((_, c) => '<td>' + inline(row[c] ?? '') + '</td>').join('') + '</tr>').join('')
        + '</tbody></table></div>')
      continue
    }

    const item = listRe.exec(line)
    if (item) {
      const ordered = /\d/.test(item[2]!)
      const tag = ordered ? 'ol' : 'ul'
      const start = ordered ? Number.parseInt(item[2]!, 10) : 1
      const items: string[] = []
      while (i < lines.length) {
        const match = listRe.exec(lines[i]!)
        if (match) {
          if (/\d/.test(match[2]!) !== ordered && match[1]!.length === 0) break
          const indent = Math.min(Math.floor(match[1]!.length / 2), 4)
          items.push('<li' + (indent ? ' class="md-indent-' + indent + '"' : '') + '>' + inline(match[3]!))
          i++
        } else if (lines[i]!.trim() && /^\s{2,}/.test(lines[i]!) && items.length) {
          items[items.length - 1] += '<br>' + inline(lines[i]!.trim())
          i++
        } else break
      }
      out.push('<' + tag + (start > 1 ? ' start="' + start + '"' : '') + '>' + items.map(li => li + '</li>').join('') + '</' + tag + '>')
      continue
    }

    const para: string[] = []
    while (i < lines.length && lines[i]!.trim() && (para.length === 0 || !isBlockStart(lines, i))) para.push(lines[i++]!)
    out.push('<p>' + para.map(inline).join('<br>') + '</p>')
  }
  return out.join('')
}

export function renderMarkdown(text: string): string {
  return renderBlocks(text.replace(/\r\n?/g, '\n').split('\n'), 0)
}
