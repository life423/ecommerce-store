import assert from 'node:assert/strict'

const origin = process.argv[2]
assert.ok(origin && new URL(origin).protocol === 'https:', 'Pass the deployed HTTPS storefront origin.')

async function json(path, options) {
  const response = await fetch(`${origin}${path}`, { ...options, signal: AbortSignal.timeout(60_000) })
  assert.ok(response.ok, `${path}: HTTP ${response.status}`)
  assert.match(response.headers.get('content-type') ?? '', /application\/json/, `${path}: expected API JSON`)
  return response.json()
}

const home = await fetch(origin, { signal: AbortSignal.timeout(60_000) })
assert.equal(home.status, 200)
assert.match(await home.text(), /<div id="root"><\/div>/)
assert.deepEqual(await json('/api/ready'), { status: 'ready', database: 'connected' })
const catalog = await json('/api/catalog')
assert.equal(catalog.editorEnabled, false, 'The public product editor must stay disabled.')
assert.ok(catalog.categories.some(category => category.count > 0))
let product
for (const sort of ['featured', 'newest', 'price-asc', 'price-desc', 'name']) {
  const page = await json(`/api/products?sort=${sort}&inStock=true&limit=2`)
  assert.ok(page.items.length > 0 && page.pagination.total > 0, `${sort}: expected products`)
  product ??= page.items[0]
}
const homepage = await json('/api/homepage-product')
assert.ok(homepage.products.length > 0 && homepage.products.length <= 3)
await json(`/api/products/${product.slug}`)
await json(`/api/products/${product.slug}/related`)
const deepLink = await fetch(`${origin}/products/${product.slug}`, { signal: AbortSignal.timeout(60_000) })
assert.equal(deepLink.status, 200, 'Product deep links must survive a refresh.')
assert.match(await deepLink.text(), /<div id="root"><\/div>/)
const image = await fetch(`${origin}${product.images[0].url}`, { signal: AbortSignal.timeout(60_000) })
assert.equal(image.status, 200)
assert.match(image.headers.get('content-type') ?? '', /^image\//)
const quote = await json('/api/cart', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify({ items: [{ productId: product.id, quantity: 1 }] }),
})
assert.equal(quote.totalCents, product.priceCents, 'Bag prices must come from the API.')
const checkout = await json('/api/checkout/config')
assert.equal(checkout.testMode, true)
if (process.env.REQUIRE_TEST_CHECKOUT === 'true') assert.equal(checkout.enabled, true, 'Hosted test checkout must stay configured.')
const staff = await fetch(`${origin}/api/admin/session`, { signal: AbortSignal.timeout(60_000) })
assert.equal(staff.status, 401, 'Hosted staff access must require sign-in.')
assert.equal((await staff.json()).error.code, 'STAFF_REQUIRED')
const orders = await fetch(`${origin}/api/admin/orders`, { signal: AbortSignal.timeout(60_000) })
assert.equal(orders.status, 401, 'Order data must not be public.')
for (const path of ['/api/admin/products', '/api/admin/homepage-product']) {
  const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(60_000) })
  assert.equal(response.status, 404, 'Hosted catalog administration must remain disabled.')
}
console.log(`Deployment smoke checks passed: storefront, API/database, five catalog sorts, homepage, product links/images, bag, test-mode checkout configuration, staff protection (${origin}).`)
