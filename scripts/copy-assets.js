/**
 * Copies the runtime files of the text-recognition and PDF libraries into
 * public/, so the app serves them itself: scans are never sent anywhere, and
 * they keep working offline once cached. Versions follow package-lock.json.
 */
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')
const packageDir = (name) => dirname(require.resolve(`${name}/package.json`))
const packageVersion = (name) =>
  JSON.parse(readFileSync(join(packageDir(name), 'package.json'), 'utf8')).version

/** An empty public/<name>/<version>/. The version keeps cached files from
 * different releases apart; vite.config.ts tells the app which one to use. */
function freshDir(name, version) {
  rmSync(join(publicDir, name), { recursive: true, force: true })
  const dir = join(publicDir, name, version)
  mkdirSync(dir, { recursive: true })
  return dir
}

// Keep in step with OcrLanguage in src/lib/settings.ts.
const LANGUAGES = ['eng', 'spa', 'fra', 'deu', 'ita', 'por']
// Tesseract.js picks the fastest of these the browser supports.
const CORES = [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
]
const PDF_DIRS = ['cmaps', 'iccs', 'standard_fonts', 'wasm']

const tesseractDir = freshDir('tesseract', packageVersion('tesseract.js'))
mkdirSync(join(tesseractDir, 'lang'))
copyFileSync(
  join(packageDir('tesseract.js'), 'dist', 'worker.min.js'),
  join(tesseractDir, 'worker.min.js'),
)
for (const core of CORES) {
  copyFileSync(join(packageDir('tesseract.js-core'), core), join(tesseractDir, core))
}
for (const language of LANGUAGES) {
  const file = `${language}.traineddata.gz`
  copyFileSync(
    join(packageDir(`@tesseract.js-data/${language}`), '4.0.0_best_int', file),
    join(tesseractDir, 'lang', file),
  )
}

const pdfjsDir = freshDir('pdfjs', packageVersion('pdfjs-dist'))
for (const dir of PDF_DIRS) {
  cpSync(join(packageDir('pdfjs-dist'), dir), join(pdfjsDir, dir), { recursive: true })
}

console.log('Copied text recognition and PDF files to public/.')
