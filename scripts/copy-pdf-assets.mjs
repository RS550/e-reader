// pdf.js needs these at run time for some PDFs (Asian text, non-embedded fonts, scanned JBIG2/JPEG2000 pages).
// They are copied next to the app so nothing is ever downloaded.
import { cpSync } from 'node:fs'

for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `src/renderer/public/pdfjs/${dir}`, { recursive: true })
}
