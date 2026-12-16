// Run during maintenance with checkout creation paused. No orders are removed.
export async function migrateCheckoutIndex(connection) {
  const orders = connection.db.collection('orders')
  const indexes = await orders.listIndexes().toArray()
  const legacy = indexes.filter(index => index.unique && Object.keys(index.key).length === 1
    && index.key.sessionId === 1 && !index.partialFilterExpression)
  for (const index of legacy) await orders.dropIndex(index.name)
  try {
    await orders.createIndex({ sessionId: 1 }, {
      name: 'stripe_session_unique', unique: true,
      partialFilterExpression: { sessionId: { $exists: true } },
    })
  } catch (error) {
    // Restore previous protection if this database cannot apply the new index.
    for (const index of legacy) await orders.createIndex(index.key, {
      name: index.name, unique: true, ...(index.sparse ? { sparse: true } : {}),
    })
    throw error
  }
}
