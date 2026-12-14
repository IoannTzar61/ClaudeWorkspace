import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AssistantApiError, classifyApiFailure, poisonsSession, redactDetail } from '../server/utils/api-errors.ts'

/* п. 5.1–5.2: ошибка API должна распознаваться, а «отравленная» сессия — сбрасываться. */

test('картинки и размер запроса распознаются и сбрасывают сессию', () => {
  const cases: Array<[string | undefined, string, string]> = [
    ['invalid_request', 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.41.content.0.image.source.base64.data: At least one of the image dimensions exceed max allowed size for many-image requests: 2000 pixels"}}', 'images'],
    ['invalid_request', 'API Error: 400 too many images in request, max 100', 'images'],
    ['unknown', 'API Error: 413 {"type":"error","error":{"type":"request_too_large","message":"Request exceeds the maximum allowed number of bytes."}}', 'too_large'],
    ['invalid_request', 'API Error: 400 prompt is too long: 215000 tokens > 200000 maximum', 'context'],
    [undefined, 'success Prompt is too long', 'context'],
  ]
  for (const [code, text, kind] of cases) {
    const got = classifyApiFailure(code, text)
    assert.equal(got, kind, text)
    assert.equal(poisonsSession(got), true, text)
  }
})

test('остальные ошибки распознаются и сессию не трогают', () => {
  const cases: Array<[string | undefined, string, string]> = [
    ['authentication_failed', 'API Error: 401 invalid x-api-key', 'auth'],
    [undefined, 'API Error: 401 {"error":{"type":"authentication_error"}}', 'auth'],
    ['billing_error', 'Your credit balance is too low', 'billing'],
    [undefined, 'API Error: 429 rate_limit_error', 'rate_limit'],
    [undefined, 'API Error: 529 Overloaded', 'overloaded'],
    ['model_not_found', 'model: deepseek-x not found', 'model'],
    [undefined, 'API Error: 500 Internal server error', 'server'],
    [undefined, 'error_max_turns', 'max_turns'],
    ['invalid_request', 'API Error: 400 bad thing', 'invalid'],
    [undefined, 'error_during_execution', 'unknown'],
  ]
  for (const [code, text, kind] of cases) {
    const got = classifyApiFailure(code, text)
    assert.equal(got, kind, text)
    assert.equal(poisonsSession(got), false, text)
  }
})

test('в журнал не попадают ключи', () => {
  const line = redactDetail('key sk-' + 'ant-api03-ABCDEFGHIJKLMNOP failed\nAuthorization: Bearer abcdefghijklmnop "x-api-key":"secret12345"')
  assert.ok(!line.includes('ABCDEFGHIJ'))
  assert.ok(!line.includes('abcdefghijklmnop'))
  assert.ok(!line.includes('secret12345'))
  assert.ok(!line.includes('\n'))
  assert.ok(redactDetail('x'.repeat(2000)).length <= 500)
})

test('сообщение ошибки понятное, без «проверьте подключение»', () => {
  const error = new AssistantApiError('images', 'detail')
  assert.match(error.message, /картин/)
  assert.doesNotMatch(error.message, /подключение/)
})
