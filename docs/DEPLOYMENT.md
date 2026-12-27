# Azure deployment

REWILD is a portfolio storefront with fictional products and test payments only. The existing Azure services are reused; deployment never seeds, wipes, or replaces catalog data.

## Services and URLs

- Custom domain: `https://store.drewclark.io` (requires the Squarespace CNAME below and Azure domain validation).
- Azure storefront: `https://nice-smoke-0efad470f.8.azurestaticapps.net`.
- Subscription: `drewclark.io` (`dc3874fb-3678-492e-92f2-c0f47fafcf79`). Region: East US 2.
- `rg-rewild-store`: Static Web Apps Standard `rewild-store`, Basic registry `rewildstoreacr`, Cosmos DB serverless Mongo account `rewild-demo-data` (database `rewild`, 106 demo products), Key Vault `kv-rewild-dc3874`, pull identity `rewild-api-pull`, runtime identity `rewild-runtime`, deployment identity `rewild-github-deploy`.
- `portfolio-apps`: Container App `rewild-api` in the existing shared Container Apps environment. **This resource group also contains other applications; never delete it to remove REWILD.**

Static Web Apps proxies `/api/*` to the linked Container App. The API's built-in linked authentication rejects requests that bypass the storefront. React routes use the SPA fallback; missing API calls and assets do not become HTML. Vite's hashed assets cache for a year; product images cache for one day; HTML is revalidated. Browser security headers are in `frontend/public/staticwebapp.config.json`.

## Delivery

`.github/workflows/ci.yml` runs lint, frontend tests, real MongoDB integration tests, a production storefront build, and a production dependency audit on pushes and pull requests. MongoDB tests deliberately use Ubuntu 22.04 because of the documented MongoDB 8 / Linux 7 runner incompatibility. Revisit that runner before its retirement.

Only a successful **push to `main`** deploys. The production job:

1. Downloads the exact storefront artifact produced by the checks.
2. Logs in with GitHub OIDC and a short-lived Azure token.
3. Builds the non-root `production` Docker target, containing API source and production dependencies only, and pushes an immutable commit-SHA image tag.
4. Updates the API revision, preserving Azure secrets and database contents, and waits for Azure's ready revision to match the deployed commit. An older healthy revision cannot mask a failed API rollout.
5. Publishes the checked storefront build, including its images.
6. Runs `scripts/smoke-deployment.mjs` against Azure: connected database, five sort modes, homepage products, product routes, related products, image content, authoritative bag totals, test-only checkout configuration, and production staff protection.

Concurrent production releases are serialized without cancelling a release midway. Pull requests cannot publish or access the production deployment secret. The GitHub `production` environment allows only the `main` branch.

Environment variables in GitHub: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`. Its only deployment secret is `AZURE_STATIC_WEB_APPS_API_TOKEN`. It is a storefront deployment token, not a Stripe or database key. Azure's deployment identity can push only to `rewildstoreacr` and update only `rewild-api`; it has no subscription-wide Contributor role or direct database key permission. The API uses a separate managed identity for registry pulls.

To publish an application change, commit and push it to `main`. Follow the **Checks and deploy** workflow in GitHub Actions. A failed check stops deployment. A failed deployed smoke check marks the release failed and requires investigation; it does not silently reset data or roll back independently versioned frontend/API components.

## Runtime configuration and boundaries

Azure retains `MONGO_URI` as a Container Apps secret reference. CI sets `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3000`, `STORE_URL=https://store.drewclark.io`, `ENABLE_CATALOG_EDITOR=false`, and `TRUST_PROXY_HOPS=1`. Trust is limited to the nearest managed ingress; it never trusts an arbitrary client-supplied forwarding chain. Re-evaluate proxy trust if the ingress topology changes.

`STORE_ALTERNATE_ORIGIN=https://nice-smoke-0efad470f.8.azurestaticapps.net` explicitly permits same-origin bag requests from the Azure fallback storefront as well as the custom domain. Other browser origins remain rejected. This is not a wildcard CORS policy and does not change Stripe's canonical return URL.

Catalog and order indexes are declared in the Mongoose schemas. Cosmos Mongo requires explicit sort indexes, including `{name: 1, _id: 1}`; do not remove these based solely on local MongoDB behavior. Index creation is additive. Startup does not run the demo seed.

The patched MongoDB driver requires a server version of at least 4.4; the hosted Cosmos account must expose Mongo API 7.0 rather than its original 4.2. Check `az cosmosdb show --name rewild-demo-data --resource-group rg-rewild-store --query apiProperties.serverVersion` after any protocol update. Azure CLI 2.90's `--server-version` update returned success without changing the version during setup; the documented ARM PATCH using `properties.apiProperties.serverVersion` applied the in-place upgrade. Preserve the account's firewall rules, backups, collections and indexes during such maintenance.

The live read-only staff workspace is at `https://store.drewclark.io/studio/orders`, enabled explicitly with `ENABLE_STAFF_ORDERS=true` and an HTTPS `STORE_URL`. Only sign-in, session, sign-out, and order reads are allowed; anonymous session/order requests return 401. Product and homepage administration remain local-only and return 404 even to signed-in staff. The server never enables catalog editing in production.

Staff accounts are stored in the hosted database, independently of local sessions. The existing owner account was provisioned using its existing salted password hash; no plaintext password or local sessions were copied. Use the existing staff username/password. Sessions are secure, HTTP-only, same-site cookies, expire after eight hours, and are checked against an active account on every request. Sign-in is rate limited. Keep the API at one maximum replica while rate limiting uses process memory. Never expose credentials in GitHub, logs, or frontend variables.

Public browsing and order reads use Azure's separate catalog/database. Local studio changes are not automatically copied there. Do not copy local orders into the hosted database; hosted orders already reflect the real test checkout/webhook flow.

Hosted Stripe checkout is **test-only**. `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` reference Container Apps secrets `stripe-test-key` and `stripe-test-webhook`. Both resolve from Key Vault through `rewild-runtime`, which has Key Vault Secrets User access only to the dedicated vault. GitHub contains no Stripe key or signing secret. The signing secret belongs to the HTTPS endpoint at `https://store.drewclark.io/api/stripe/webhook`, independently of the local CLI listener.

The API scales to zero when idle and to one replica at most. The first request after a quiet spell waits for a cold start. The 30-second reconciliation loop runs only while the API is awake; startup, Stripe webhooks and shopper requests wake it, and it then catches up from stored orders. New releases preserve those settings and the secret references. Cosmos uses a partial unique session index, allowing multiple unfinished orders without a session ID while preserving uniqueness for bound sessions. See [CHECKOUT.md](CHECKOUT.md) for maintenance and verification.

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

Azure's retail pricing lookup on 2026-12-16 listed Static Web Apps Standard at **$9/month** and Basic Container Registry at **$0.1666/day** (about $5.07/month). These resources already existed. Expect roughly **$14/month fixed**, plus Cosmos serverless requests/storage, Key Vault operations, Container Apps consumption, logs, and bandwidth overages. Container Apps is 0.5 vCPU / 1 GiB with zero minimum and one maximum replica, so it has no compute charge while asleep. This is an estimate, not an invoice or a spending cap. Check actual subscription billing and shared environment consumption.

To roll back code, prefer a normal `git revert` of the faulty commit and push to `main`; checks then publish a matching frontend/API pair. Previous API image tags are commit SHAs and can also be selected explicitly with `az containerapp update --name rewild-api --resource-group portfolio-apps --image rewildstoreacr.azurecr.io/rewild-api:<known-good-sha>`. That emergency command changes only the API, not the frontend, secrets, or data.

To decommission, first disable the production workflow and remove its GitHub environment secret and OIDC trust. Remove the `store` DNS record and domain binding. Review resource inventory and data backups before deleting the dedicated `rg-rewild-store` group (it contains the demo database). Remove only `rewild-api` from the shared `portfolio-apps` group; preserve the shared environment and all other apps. Resource deletion is deliberately manual and destructive; no deployment script deletes resources or application data.

References: [Container Apps backend linking](https://learn.microsoft.com/en-us/azure/static-web-apps/apis-container-apps), [custom domains and managed TLS](https://learn.microsoft.com/en-us/azure/static-web-apps/custom-domain-external), [GitHub OIDC](https://learn.microsoft.com/en-us/azure/developer/github/connect-from-azure-openid-connect), [Cosmos Mongo indexing](https://learn.microsoft.com/en-us/azure/cosmos-db/mongodb/mongodb-indexing), [Static Web Apps pricing](https://azure.microsoft.com/en-us/pricing/details/app-service/static/).
