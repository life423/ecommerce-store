# Azure deployment

REWILD is a portfolio storefront with fictional products and test payments only. The existing Azure services are reused; deployment never seeds, wipes, or replaces catalog data.

## Services and URLs

- Custom domain: `https://store.drewclark.io` (requires the Squarespace CNAME below and Azure domain validation).
- Azure storefront: `https://nice-smoke-0efad470f.8.azurestaticapps.net`.
- Subscription: `drewclark.io` (`dc3874fb-3678-492e-92f2-c0f47fafcf79`). Region: East US 2.
- `rg-rewild-store`: Static Web Apps Free `rewild-store` (storefront and API), Cosmos DB serverless Mongo account `rewild-demo-data` (database `rewild`, 106 demo products), Key Vault `kv-rewild-dc3874`.

The API runs as Static Web Apps managed functions on Node 22, on the storefront's own origin with no separate public address. `backend/src/functions.js` passes each request to the same Express app that `server.js` runs locally. Azure overwrites the `Authorization` header, so checkout uses `X-Checkout-Token`. React routes use the SPA fallback; missing API calls and assets do not become HTML. Vite's hashed assets cache for a year; product images cache for one day; HTML is revalidated. Browser security headers are in `frontend/public/staticwebapp.config.json`.

## Delivery

`.github/workflows/ci.yml` runs lint, frontend tests, real MongoDB integration tests, a production storefront build, and a production dependency audit on pushes and pull requests. MongoDB tests deliberately use Ubuntu 22.04 because of the documented MongoDB 8 / Linux 7 runner incompatibility. Revisit that runner before its retirement.

Only a successful **push to `main`** deploys. The production job:

1. Downloads the exact storefront artifact produced by the checks.
2. Assembles the API and its locked production dependencies with `scripts/build-functions.mjs`.
3. Publishes the checked storefront build and API together, preserving application settings and database contents.
4. Waits for the API to answer.
5. Runs `scripts/smoke-deployment.mjs` against Azure: connected database, five sort modes, homepage products, product routes, related products, image content, authoritative bag totals, test-only checkout configuration, and production staff protection.

Concurrent production releases are serialized without cancelling a release midway. Pull requests cannot publish or access the production deployment secret. The GitHub `production` environment allows only the `main` branch.

The only deployment secret in GitHub is `AZURE_STATIC_WEB_APPS_API_TOKEN`. It is a storefront deployment token, not a Stripe or database key.

To publish an application change, commit and push it to `main`. Follow the **Checks and deploy** workflow in GitHub Actions. A failed check stops deployment. A failed deployed smoke check marks the release failed and requires investigation; it does not silently reset data or roll back.

## Runtime configuration and boundaries

The Static Web App's application settings hold `NODE_ENV=production`, `STORE_URL=https://store.drewclark.io`, `STORE_ALTERNATE_ORIGIN`, `ENABLE_CATALOG_EDITOR=false`, `ENABLE_STAFF_ORDERS=true`, `TRUST_PROXY_HOPS=1`, and the secrets `MONGO_URI`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Managed functions cannot read Key Vault references, so the secret values are stored directly in those encrypted settings. Deployments do not change them. Trust is limited to the nearest managed ingress; it never trusts an arbitrary client-supplied forwarding chain. Re-evaluate proxy trust if the ingress topology changes.

`STORE_ALTERNATE_ORIGIN=https://nice-smoke-0efad470f.8.azurestaticapps.net` explicitly permits same-origin bag requests from the Azure fallback storefront as well as the custom domain. Other browser origins remain rejected. This is not a wildcard CORS policy and does not change Stripe's canonical return URL.

Catalog and order indexes are declared in the Mongoose schemas. Cosmos Mongo requires explicit sort indexes, including `{name: 1, _id: 1}`; do not remove these based solely on local MongoDB behavior. Index creation is additive. Startup does not run the demo seed.

The patched MongoDB driver requires a server version of at least 4.4; the hosted Cosmos account must expose Mongo API 7.0 rather than its original 4.2. Check `az cosmosdb show --name rewild-demo-data --resource-group rg-rewild-store --query apiProperties.serverVersion` after any protocol update. Azure CLI 2.90's `--server-version` update returned success without changing the version during setup; the documented ARM PATCH using `properties.apiProperties.serverVersion` applied the in-place upgrade. Preserve the account's firewall rules, backups, collections and indexes during such maintenance.

The live read-only staff workspace is at `https://store.drewclark.io/studio/orders`, enabled explicitly with `ENABLE_STAFF_ORDERS=true` and an HTTPS `STORE_URL`. Only sign-in, session, sign-out, and order reads are allowed; anonymous session/order requests return 401. Product and homepage administration remain local-only and return 404 even to signed-in staff. The server never enables catalog editing in production.

Staff accounts are stored in the hosted database, independently of local sessions. The existing owner account was provisioned using its existing salted password hash; no plaintext password or local sessions were copied. Use the existing staff username/password. Sessions are secure, HTTP-only, same-site cookies, expire after eight hours, and are checked against an active account on every request. Sign-in is rate limited. Rate limits use process memory, so each running instance counts separately; managed functions cannot be capped at one instance. Never expose credentials in GitHub, logs, or frontend variables.

Public browsing and order reads use Azure's separate catalog/database. Local studio changes are not automatically copied there. Do not copy local orders into the hosted database; hosted orders already reflect the real test checkout/webhook flow.

Hosted Stripe checkout is **test-only**. GitHub contains no Stripe key or signing secret; Key Vault `kv-rewild-dc3874` keeps the original copies. The signing secret belongs to the HTTPS endpoint at `https://store.drewclark.io/api/stripe/webhook`, independently of the local CLI listener.

The API sleeps when idle, and the first request after a quiet spell waits for a cold start. The 30-second reconciliation loop runs only while the API is awake; startup, Stripe webhooks and shopper requests wake it, and it then catches up from stored orders. Cosmos uses a partial unique session index, allowing multiple unfinished orders without a session ID while preserving uniqueness for bound sessions. See [CHECKOUT.md](CHECKOUT.md) for maintenance and verification.

The GitHub production variable `REQUIRE_TEST_CHECKOUT=true` makes deployment smoke checks fail if configured hosted test checkout is accidentally disabled. Set it after the initial credential wiring is complete. Deployments verify configuration without submitting payments.

## Domain and HTTPS

In Squarespace's DNS settings for `drewclark.io`, add:

| Type | Host | Value |
| --- | --- | --- |
| CNAME | `store` | `nice-smoke-0efad470f.8.azurestaticapps.net` |

Preserve root-domain, email, and other applications' DNS records. Once public DNS resolves the CNAME, bind the hostname:

```sh
az staticwebapp hostname set --name rewild-store --resource-group rg-rewild-store --hostname store.drewclark.io --validation-method cname-delegation
az staticwebapp hostname list --name rewild-store --resource-group rg-rewild-store --output table
node scripts/smoke-deployment.mjs https://store.drewclark.io
```

Azure issues and renews the domain's TLS certificate. Verify HTTPS and application behavior before calling the custom domain live. The pipeline uses the Azure hostname for deployment checks so a DNS propagation delay cannot prevent a release; verify the custom domain separately after DNS changes.

## Costs, rollback, and removal

Static Web Apps Free costs nothing and includes the API, two custom domains, 250 MB per environment and 100 GB of bandwidth a month, with no uptime guarantee. Cosmos serverless requests/storage and Key Vault operations remain usage-billed. This is an estimate, not an invoice or a spending cap.

To roll back code, prefer a normal `git revert` of the faulty commit and push to `main`; checks then publish a matching frontend/API pair.

To decommission, first disable the production workflow and remove its GitHub environment secret. Remove the `store` DNS record and domain binding. Review resource inventory and data backups before deleting the dedicated `rg-rewild-store` group (it contains the demo database). Resource deletion is deliberately manual and destructive; no deployment script deletes resources or application data.

References: [managed functions](https://learn.microsoft.com/en-us/azure/static-web-apps/apis-functions), [custom domains and managed TLS](https://learn.microsoft.com/en-us/azure/static-web-apps/custom-domain-external), [Cosmos Mongo indexing](https://learn.microsoft.com/en-us/azure/cosmos-db/mongodb/mongodb-indexing), [Static Web Apps pricing](https://azure.microsoft.com/en-us/pricing/details/app-service/static/).
