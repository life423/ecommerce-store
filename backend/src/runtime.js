import mongoose from 'mongoose'
import Stripe from 'stripe'
import { createApp } from './app.js'
import { createHomepageModel } from './catalog/homepage.js'
import { createProductModel } from './catalog/product.js'
import { createOrderModel } from './commerce/order.js'
import { createCommerce } from './commerce/service.js'
import { createStaffModels } from './staff/accounts.js'

const recoveryInterval = 30_000

/** Everything the API needs apart from its listener, shared by the Node server and Azure Functions. */
export async function startRuntime(config) {
  mongoose.set('bufferCommands', false)
  if (config.mongoUri) {
    try {
      await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 })
      console.log('MongoDB connected')
    } catch {
      // Never log connection URIs: they can include credentials.
      await mongoose.disconnect()
      throw new Error('MongoDB connection failed. Check MONGO_URI and database availability.')
    }
  } else {
    console.log('MONGO_URI is unset; database features are disabled.')
  }

  const Product = createProductModel()
  const HomepageSelection = createHomepageModel()
  const Order = createOrderModel()
  const staffModels = config.nodeEnv !== 'production' || config.staffOrdersEnabled ? createStaffModels() : {}
  if (config.mongoUri) await Promise.all([Product, HomepageSelection, Order, ...Object.values(staffModels)].map(model => model.init()))
  const stripe = config.stripeSecretKey ? new Stripe(config.stripeSecretKey, { timeout: 10_000, maxNetworkRetries: 2 }) : null
  const commerce = createCommerce({ Product, Order, stripe, storeUrl: config.storeUrl, webhookSecret: config.webhookSecret })
  console.log(commerce.enabled ? 'Stripe test checkout enabled' : 'Stripe test checkout awaiting server configuration')
  const app = createApp({
    productModel: Product,
    homepageModel: HomepageSelection,
    orderModel: Order,
    staffModels,
    staffOrdersEnabled: config.staffOrdersEnabled,
    nodeEnv: config.nodeEnv,
    trustProxyHops: config.trustProxyHops,
    commerce, storeUrl: config.storeUrl,
    alternateStoreOrigin: config.alternateStoreOrigin,
    editorEnabled: config.editorEnabled,
    databaseStatus: () => !config.mongoUri
      ? 'disabled'
      : mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  })

  let recovering = false
  async function recoverCheckouts() {
    if (recovering || mongoose.connection.readyState !== 1) return
    recovering = true
    try { await commerce.recover() } catch { console.error('Checkout recovery will retry') }
    finally { recovering = false }
  }
  const recoveryTimer = setInterval(() => void recoverCheckouts(), recoveryInterval)
  recoveryTimer.unref()
  void recoverCheckouts()

  return {
    app,
    async stop() {
      clearInterval(recoveryTimer)
      await mongoose.disconnect()
    },
  }
}
