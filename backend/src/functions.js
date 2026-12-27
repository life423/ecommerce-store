import { once } from 'node:events'
import { request as httpRequest } from 'node:http'
import { app as functions } from '@azure/functions'
import { readConfig } from './config.js'
import { startRuntime } from './runtime.js'

// Express runs unchanged on a private loopback port, so Azure Functions and the
// Node server behave the same, including the raw bytes Stripe signatures need.
async function listen() {
  const runtime = await startRuntime(readConfig())
  const server = runtime.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

let starting
function apiPort() {
  starting ??= listen().catch(error => {
    starting = undefined // Let the next request try again.
    throw error
  })
  return starting
}

const connectionHeaders = ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'host', 'expect', 'upgrade']

// Azure's front end can append a port to each forwarded address; rate limits need the bare IP.
export function withoutPort(address) {
  const value = address.trim()
  return /^\[(.+)\](?::\d+)?$/.exec(value)?.[1] ?? /^([\d.]+):\d+$/.exec(value)?.[1] ?? value
}

export async function forward(port, request) {
  const headers = Object.fromEntries([...request.headers].filter(([name]) => !connectionHeaders.includes(name)))
  if (headers['x-forwarded-for']) headers['x-forwarded-for'] = headers['x-forwarded-for'].split(',').map(withoutPort).join(', ')
  const body = Buffer.from(await request.arrayBuffer())
  if (body.length) headers['content-length'] = String(body.length)
  const { pathname, search } = new URL(request.url)

  const outgoing = httpRequest({ host: '127.0.0.1', port, method: request.method, path: pathname + search, headers })
  outgoing.end(body)
  const [incoming] = await once(outgoing, 'response')
  const chunks = await incoming.toArray()
  const responseHeaders = new Headers()
  for (const [name, values] of Object.entries(incoming.headersDistinct)) {
    if (!connectionHeaders.includes(name)) for (const value of values) responseHeaders.append(name, value)
  }
  return { status: incoming.statusCode, headers: responseHeaders, body: chunks.length ? Buffer.concat(chunks) : undefined }
}

export async function handler(request, context) {
  let port
  try {
    port = await apiPort()
  } catch (error) {
    context.error(error.message)
    return { status: 503, headers: { 'Cache-Control': 'no-store' }, jsonBody: { error: { code: 'API_UNAVAILABLE', message: 'The store is waking up. Please try again.' } } }
  }
  return forward(port, request)
}

functions.http('api', {
  route: '{*path}',
  methods: ['GET', 'HEAD', 'POST', 'PUT'],
  authLevel: 'anonymous',
  handler,
})
