import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import mongoose from 'mongoose'
import { createApp } from '../src/app.js'
import { createOrderModel } from '../src/commerce/order.js'
import { createStaffModels, hashStaffPassword } from '../src/staff/accounts.js'

test('hosted read-only staff orders with MongoDB', { skip: !process.env.TEST_MONGO_URI }, async t => {
  const connection = await mongoose.createConnection(process.env.TEST_MONGO_URI, { dbName: `rewild_staff_test_${randomUUID().replaceAll('-', '')}` }).asPromise()
  t.after(async () => { await connection.dropDatabase(); await connection.close() })
  const staffModels = createStaffModels(connection)
  const { Staff, StaffSession } = staffModels
  const Order = createOrderModel(connection)
  await Promise.all([Staff, StaffSession, Order].map(model => model.init()))
  const credentials = { username: 'test-owner', password: 'disposable-test-password' }
  const account = await Staff.create({ username: credentials.username, passwordHash: await hashStaffPassword(credentials.password) })
  const id = randomUUID()
  const paidAt = new Date()
  await Order.create({ _id: id, attemptId: randomUUID(), requestHash: 'private-request', tokenHash: 'private-hash', returnToken: 'private-token', sessionId: 'cs_test_private', checkoutUrl: 'https://checkout.stripe.com/private',
    state: 'paid', paidAt, totalCents: 1900, items: [{ productId: new mongoose.Types.ObjectId(), name: 'Ash Hand Trowel', slug: 'ash-hand-trowel', quantity: 1, unitPriceCents: 1900 }] })
  async function start(staffOrdersEnabled) {
    const server = createApp({ nodeEnv: 'production', staffOrdersEnabled, storeUrl: 'https://store.example.com', staffModels, orderModel: Order, databaseStatus: () => 'connected' }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise(resolve => server.close(resolve)))
    return `http://127.0.0.1:${server.address().port}/api/admin`
  }
  const disabled = await start(false)
  assert.equal((await fetch(`${disabled}/orders`)).status, 404)
  const base = await start(true)
  const headers = { Origin: 'https://store.example.com', 'Content-Type': 'application/json' }
  const send = async (path, method = 'GET', body, extra = {}) => {
    const response = await fetch(`${base}${path}`, { method, headers: { ...headers, ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, data: await response.json(), headers: response.headers }
  }
  async function signIn() {
    const response = await send('/sign-in', 'POST', credentials)
    assert.equal(response.status, 200)
    headers.Cookie = response.headers.get('set-cookie').split(';')[0]
    return response
  }
  await t.test('requires active credentials and secure uncached sessions on the canonical origin', async () => {
    assert.equal((await send('/orders')).status, 401)
    assert.equal((await send('/session')).status, 401)
    assert.equal((await send('/sign-in', 'POST', credentials, { Origin: 'https://attacker.example' })).status, 403)
    assert.equal((await send('/sign-in', 'POST', { ...credentials, password: 'wrong' })).status, 401)
    const response = await signIn()
    assert.match(response.headers.get('set-cookie'), /Secure/)
    assert.match(response.headers.get('set-cookie'), /HttpOnly/)
    assert.match(response.headers.get('set-cookie'), /SameSite=Strict/)
    assert.equal(response.data.staff.catalogAccess, false)
    assert.equal((await send('/session')).data.staff.catalogAccess, false)
  })
  await t.test('shows the stored paid status, timestamp and immutable price without checkout credentials', async () => {
    const response = await send('/orders?state=paid')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.data.total, 1)
    assert.deepEqual(response.data.items[0], { id, reference: `RW-${id.slice(0, 8).toUpperCase()}`, state: 'paid', paidAt: paidAt.toISOString(), createdAt: response.data.items[0].createdAt, currency: 'usd', totalCents: 1900, items: [{ name: 'Ash Hand Trowel', quantity: 1, unitPriceCents: 1900 }] })
    assert.doesNotMatch(JSON.stringify(response.data), /private|tokenHash|sessionId|checkoutUrl|passwordHash/)
    assert.equal((await send('/orders?state=open')).data.total, 0)
    assert.equal((await send('/orders?state=unknown')).status, 400)
  })
  await t.test('blocks catalog access and every order mutation even after sign-in', async () => {
    for (const path of ['/products', '/products/123', '/homepage-product', '/orders/123']) {
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await send(path, method, method === 'GET' ? undefined : {})).status, 404)
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await send('/orders', method, {})).status, 404)
    assert.equal((await Order.findById(id)).state, 'paid')
  })
  await t.test('rejects expired, revoked and disabled sessions without relying on TTL cleanup', async () => {
    await StaffSession.updateMany({}, { expiresAt: new Date(Date.now() - 1000) })
    assert.equal((await send('/orders')).status, 401)
    await signIn()
    assert.equal((await send('/sign-out', 'POST')).status, 200)
    assert.equal((await send('/orders')).status, 401)
    await signIn()
    await Staff.updateOne({ _id: account._id }, { active: false })
    assert.equal((await send('/orders')).status, 401)
  })
})
