import { readConfig } from './config.js'
import { startRuntime } from './runtime.js'

let config, runtime
try {
  config = readConfig()
  runtime = await startRuntime(config)
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const server = runtime.app.listen(config.port, config.host, () => {
  console.log(`Store API listening on http://${config.host}:${config.port}`)
})

server.on('error', async (error) => {
  console.error(`API failed to listen: ${error.code ?? 'unknown error'}`)
  await runtime.stop()
  process.exit(1)
})

let shuttingDown = false
function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`${signal}: shutting down`)
  const deadline = setTimeout(() => process.exit(1), 10_000)
  deadline.unref()
  server.close(async () => {
    try {
      await runtime.stop()
      clearTimeout(deadline)
      process.exit(0)
    } catch {
      console.error('Database disconnect failed')
      process.exit(1)
    }
  })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
