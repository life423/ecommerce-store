import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import mongoose from 'mongoose'
import { migrateCheckoutIndex } from '../src/commerce/indexes.js'

test('checkout index migration preserves pending orders and unique Stripe session bindings', { skip: !process.env.TEST_MONGO_URI }, async t => {
  const connection = await mongoose.createConnection(process.env.TEST_MONGO_URI, {
    dbName: `rewild_order_index_test_${randomUUID().replaceAll('-', '')}`,
  }).asPromise()
  t.after(async () => { await connection.dropDatabase(); await connection.close() })
  const orders = connection.db.collection('orders')
  await orders.createIndex({ sessionId: 1 }, { unique: true, sparse: true })
  await orders.insertOne({ _id: 'existing-pending', state: 'creating' })
  await migrateCheckoutIndex(connection)
  await migrateCheckoutIndex(connection)
  await orders.insertMany([{ _id: 'another-pending', state: 'creating' }, { _id: 'failed-without-session', state: 'failed' }])
  await orders.updateOne({ _id: 'existing-pending' }, { $set: { sessionId: 'cs_test_unique' } })
  await assert.rejects(orders.updateOne({ _id: 'another-pending' }, { $set: { sessionId: 'cs_test_unique' } }), { code: 11000 })
  assert.equal(await orders.countDocuments({}), 3)
  assert.equal((await orders.findOne({ _id: 'failed-without-session' })).state, 'failed')
})
