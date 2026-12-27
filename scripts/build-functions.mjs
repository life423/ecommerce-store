// Assembles a self-contained Azure Functions app in build/api with locked production dependencies.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const output = 'build/api'
const install = mkdtempSync(join(tmpdir(), 'rewild-api-'))
try {
  for (const file of ['package.json', 'package-lock.json', 'frontend/package.json', 'backend/package.json']) cpSync(file, join(install, file))
  execFileSync('npm', ['ci', '--omit=dev', '--workspace=backend', '--include-workspace-root=false', '--no-audit', '--no-fund'], { cwd: install, stdio: 'inherit' })
  rmSync(output, { recursive: true, force: true })
  mkdirSync(output, { recursive: true })
  for (const file of ['host.json', 'package.json', 'src']) cpSync(join('backend', file), join(output, file), { recursive: true })
  // The workspace link points outside the package, so it must not be copied.
  rmSync(join(install, 'node_modules/backend'), { recursive: true, force: true })
  cpSync(join(install, 'node_modules'), join(output, 'node_modules'), { recursive: true })
} finally {
  rmSync(install, { recursive: true, force: true })
}
console.log(`Functions app ready in ${output}`)
