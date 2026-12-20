import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import wasm from 'zxing-wasm/reader/zxing_reader.wasm?url'

prepareZXingModule({ overrides: { locateFile: () => wasm } })

export async function maskTicketCodes(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  const codes = await readBarcodes(ctx.getImageData(0, 0, width, height))
  ctx.fillStyle = '#222'
  for (const { position } of codes) {
    const points = [position.topLeft, position.topRight, position.bottomLeft, position.bottomRight]
    const xs = points.map(p => p.x)
    const ys = points.map(p => p.y)
    const left = Math.min(...xs)
    const top = Math.min(...ys)
    ctx.fillRect(left - 6, top - 6, Math.max(...xs) - left + 12, Math.max(...ys) - top + 12)
  }
}
