import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { forward, withoutPort } from '../src/functions.js'

test('Azure Functions requests reach the API unchanged', async t => {
  const server = createServer(async (req, res) => {
    const body = Buffer.concat(await req.toArray())
    res.setHeader('Set-Cookie', ['first=1; HttpOnly', 'second=2; Secure'])
    res.writeHead(req.url.startsWith('/api/missing') ? 404 : 200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, hash: createHash('sha256').update(body).digest('hex') }))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const send = (path, options) => forward(server.address().port, new Request(`https://store.example${path}`, options))

  await t.test('keeps exact body bytes, signature, and query', async () => {
    const raw = Buffer.from('{ "café":  "✓",\r\n "n": 1.0 }')
    const response = await send('/api/stripe/webhook?a=1%202', { method: 'POST', body: raw, headers: { 'Stripe-Signature': 't=1,v1=abc' } })
    const seen = JSON.parse(response.body)
    assert.equal(seen.method, 'POST')
    assert.equal(seen.url, '/api/stripe/webhook?a=1%202')
    assert.equal(seen.headers['stripe-signature'], 't=1,v1=abc')
    assert.equal(seen.hash, createHash('sha256').update(raw).digest('hex'))
  })
  await t.test('keeps status and every cookie', async () => {
    const response = await send('/api/missing')
    assert.equal(response.status, 404)
    assert.deepEqual(response.headers.getSetCookie(), ['first=1; HttpOnly', 'second=2; Secure'])
  })
  await t.test('answers HEAD without a body', async () => {
    assert.equal((await send('/api/health', { method: 'HEAD' })).body, undefined)
  })
  await t.test('passes bare client addresses to rate limits', async () => {
    const response = await send('/api/health', { headers: { 'X-Forwarded-For': '203.0.113.7:51234, [2001:db8::1]:443' } })
    assert.equal(JSON.parse(response.body).headers['x-forwarded-for'], '203.0.113.7, 2001:db8::1')
    assert.equal(withoutPort('2001:db8::1'), '2001:db8::1')
  })
})
