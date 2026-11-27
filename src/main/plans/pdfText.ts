/** Page text of a PDF in the study folder, extracted in main with pdfjs-dist (legacy build, no worker thread, no network). */
import { readFile } from 'node:fs/promises'
import { resolveExistingInUni } from '../umberto/paths'

interface TextItem {
  str?: string
}
interface PdfDoc {
  numPages: number
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: TextItem[] }> }>
  destroy(): Promise<void>
}
interface PdfLib {
  getDocument(src: { data: Uint8Array; useSystemFonts?: boolean; isEvalSupported?: boolean; verbosity?: number }): { promise: Promise<PdfDoc> }
}

export async function readPdfText(dataRoot: string, pdfPath: string, pages: number[]): Promise<{ count: number; texts: Map<number, string> }> {
  const abs = await resolveExistingInUni(dataRoot, pdfPath)
  const bytes = await readFile(abs)
  const lib = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfLib
  const doc = await lib.getDocument({ data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise
  try {
    const texts = new Map<number, string>()
    for (const n of pages) {
      if (n < 1 || n > doc.numPages) continue
      const content = await (await doc.getPage(n)).getTextContent()
      texts.set(n, content.items.map((i) => i.str ?? '').join(' '))
    }
    return { count: doc.numPages, texts }
  } finally {
    await doc.destroy()
  }
}
