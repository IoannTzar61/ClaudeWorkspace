import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/*
 * Совместимый сервис (0.9.5): адрес API, способ передачи ключа, модели m:<id>.
 * Адрес уходит в окружение Claude с доступом к серверу, поэтому внутренние адреса должны отклоняться.
 * Настройки пишутся только во временную папку.
 */
const root = mkdtempSync(join(tmpdir(), 'cw-test-provider-'))
process.env.WORKSPACE_DB_PATH = join(root, 'workspace.sqlite')
delete process.env.WORKSPACE_ASSISTANT_MODE
delete process.env.ANTHROPIC_API_KEY
const settings = await import('../server/utils/connection-settings.ts')
const models = await import('../server/utils/provider-models.ts')
after(() => rmSync(root, { recursive: true, force: true }))

const key = 'sk-' + 'a1'.repeat(32)

test('Адрес: /v1 и / на конце убираются', () => {
  assert.equal(settings.normalizeBaseUrl('https://tokenlavka.com/v1'), 'https://tokenlavka.com')
  assert.equal(settings.normalizeBaseUrl('https://tokenlavka.com/'), 'https://tokenlavka.com')
  assert.equal(settings.normalizeBaseUrl(' https://api.example.com/anthropic/v1/ '), 'https://api.example.com/anthropic')
  assert.equal(settings.normalizeBaseUrl('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080')
})

test('Адрес: http, логин в адресе, параметры и внутренние сети отклоняются', () => {
  for (const bad of [
    'http://example.com', 'ftp://example.com', 'https://user:pass@example.com', 'https://example.com/?x=1',
    'https://10.0.0.5', 'https://192.168.1.1', 'https://169.254.169.254', 'https://172.20.0.1', 'https://[fd00::1]',
    'https://server.local', 'https://intranet', '', 'не адрес',
  ]) {
    assert.throws(() => settings.normalizeBaseUrl(bad), undefined, bad)
  }
})

test('Внутренние адреса распознаются, публичные — нет', () => {
  for (const ip of ['10.1.2.3', '127.0.0.1', '172.16.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd12::1', '::ffff:10.0.0.1']) {
    assert.equal(settings.isPrivateAddress(ip), true, ip)
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '2a00:1450::1']) {
    assert.equal(settings.isPrivateAddress(ip), false, ip)
  }
})

test('Сервис: лишние поля, неизвестный способ ключа и плохие имена моделей отклоняются', () => {
  assert.throws(() => settings.parseProvider({ baseUrl: 'https://a.example.com', extra: 1 }))
  assert.throws(() => settings.parseProvider({ baseUrl: 'https://a.example.com', auth: 'cookie' }))
  assert.throws(() => settings.parseProvider({ baseUrl: 'https://a.example.com', model: 'bad model' }))
  assert.throws(() => settings.parseProvider({ baseUrl: 'https://a.example.com', model: '$(id)' }))
  assert.equal(settings.parseProvider(null), undefined)
  assert.equal(settings.parseProvider({ baseUrl: '' }), undefined)
  assert.deepEqual(settings.parseProvider({ baseUrl: 'https://a.example.com/v1', auth: 'bearer', model: ' claude-sonnet-5 ', haikuModel: '', compat: false }),
    { baseUrl: 'https://a.example.com', auth: 'bearer', model: 'claude-sonnet-5' })
})

test('Сохранение: ключ с точкой, сервис, файл 0600; без provider сервис остаётся', () => {
  settings.saveConnectionSettings({
    mode: 'claude', apiKey: key + '.x',
    provider: { baseUrl: 'https://tokenlavka.com/v1', auth: 'bearer', model: 'claude-opus-4-8', haikuModel: 'claude-sonnet-5' },
  })
  const path = join(root, 'assistant-settings.json')
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.match(readFileSync(path, 'utf8'), /tokenlavka\.com"/)
  let saved = settings.getConnectionSettings()
  assert.equal(saved.apiKey, key + '.x')
  assert.equal(saved.provider?.baseUrl, 'https://tokenlavka.com')
  settings.saveConnectionSettings({ mode: 'claude' })
  saved = settings.getConnectionSettings()
  assert.equal(saved.provider?.model, 'claude-opus-4-8')
  settings.saveConnectionSettings({ mode: 'claude', provider: null })
  assert.equal(settings.getConnectionSettings().provider, undefined)
  assert.throws(() => settings.saveConnectionSettings({ mode: 'claude', apiKey: 'с пробелом и кириллицей 1234567' }))
})

test('Модели сервиса: формат m:<id>', () => {
  assert.equal(models.isProviderModelChoice('m:claude-opus-4-8'), true)
  assert.equal(models.isProviderModelChoice('m:openai/gpt-6.1'), true)
  assert.equal(models.isProviderModelChoice('opus'), false)
  assert.equal(models.isProviderModelChoice('m:'), false)
  assert.equal(models.isProviderModelChoice('m:a b'), false)
  assert.equal(models.isProviderModelChoice('m:' + 'x'.repeat(200)), false)
})
