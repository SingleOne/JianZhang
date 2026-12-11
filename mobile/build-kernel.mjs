import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('.', import.meta.url))
const outfile = process.argv[2]
if (!outfile) throw new Error('Provide the output path for the iOS kernel bundle')

await build({
  absWorkingDir: root,
  entryPoints: ['Kernel/portfolio.ts'],
  outfile,
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: 'es2022',
  banner: {
    js: `
// JavaScriptCore does not supply the web structuredClone API.
// The shared modules use it for JSON-compatible defaults and settings.
globalThis.structuredClone ??= (value) => JSON.parse(JSON.stringify(value));
`
  }
})
