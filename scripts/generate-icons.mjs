/**
 * Генерация PNG-иконок для PWA без внешних зависимостей.
 * Запуск: node scripts/generate-icons.mjs
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public')
mkdirSync(outDir, { recursive: true })

/* ---------- минимальный PNG-энкодер ---------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([len, typeBuf, data, crc])
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* ---------- отрисовка ---------- */

const lerp = (a, b, t) => a + (b - a) * t

function background(x, y, w, h) {
  const t = (x + y) / (w + h)
  return [Math.round(lerp(79, 124, t)), Math.round(lerp(70, 58, t)), Math.round(lerp(229, 237, t)), 255]
}

function inTriangle(x, y, a, b, c) {
  const d = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])
  const e = (c[0] - b[0]) * (y - b[1]) - (c[1] - b[1]) * (x - b[0])
  const f = (a[0] - c[0]) * (y - c[1]) - (a[1] - c[1]) * (x - c[0])
  return (d >= 0 && e >= 0 && f >= 0) || (d <= 0 && e <= 0 && f <= 0)
}

function inRect(x, y, x0, y0, x1, y1) {
  return x >= x0 && x < x1 && y >= y0 && y < y1
}

/** Четырёхконечная звезда (астроида) с центром (cx, cy) и радиусом r */
function inStar(x, y, cx, cy, r) {
  const dx = Math.abs(x - cx) / r
  const dy = Math.abs(y - cy) / r
  if (dx > 1 || dy > 1) return false
  return Math.sqrt(dx) + Math.sqrt(dy) <= 1
}

/** rounded rect SDF -> покрытие пикселя */
function roundedCoverage(x, y, w, h, r) {
  const cx = w / 2
  const cy = h / 2
  const bx = w / 2 - r
  const by = h / 2 - r
  const dx = Math.abs(x - cx) - bx
  const dy = Math.abs(y - cy) - by
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  const inside = Math.min(Math.max(dx, dy), 0)
  const d = outside + inside - r
  return Math.max(0, Math.min(1, 0.5 - d))
}

function render(size, { maskable = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4)
  const scale = maskable ? 0.68 : 1 // safe zone для maskable
  const pad = (size * (1 - scale)) / 2
  const radius = maskable ? 0 : size * 0.22

  const sx = (v) => pad + v * scale
  const apex = [sx(256), sx(84)]
  const roofL = [sx(80), sx(252)]
  const roofR = [sx(432), sx(252)]
  const body = [sx(146), sx(240), sx(366), sx(406)]
  const door = [sx(224), sx(300), sx(288), sx(406)]
  // Звезда Astra: большая справа сверху и маленькая слева
  const star = [sx(384), sx(124), 44 * scale]
  const starSmall = [sx(112), sx(104), 20 * scale]

  const SS = 3 // суперсэмплинг
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sxx = 0; sxx < SS; sxx++) {
          const x = px + (sxx + 0.5) / SS
          const y = py + (sy + 0.5) / SS
          const cov = roundedCoverage(x, y, size, size, radius)
          if (cov <= 0) continue
          const bg = background(x, y, size, size)
          let color = bg
          if (inTriangle(x, y, apex, roofL, roofR) || inRect(x, y, ...body)) {
            color = [255, 255, 255, 255]
          }
          if (inRect(x, y, ...door)) color = [79, 70, 229, 255]
          if (inStar(x, y, ...star) || inStar(x, y, ...starSmall)) {
            color = [253, 230, 138, 255]
          }
          r += color[0] * cov
          g += color[1] * cov
          b += color[2] * cov
          a += 255 * cov
        }
      }
      const n = SS * SS
      const i = (py * size + px) * 4
      if (a > 0) {
        // PNG хранит непременализированные цвета: color = (Σ color*cov)/(Σ cov) = 255*Σcolor*cov/Σ(255*cov)
        rgba[i] = Math.round((r * 255) / a)
        rgba[i + 1] = Math.round((g * 255) / a)
        rgba[i + 2] = Math.round((b * 255) / a)
      }
      rgba[i + 3] = Math.round(a / n)
    }
  }
  return encodePng(size, size, rgba)
}

const files = [
  ['pwa-192x192.png', 192, {}],
  ['pwa-512x512.png', 512, {}],
  ['pwa-maskable-512x512.png', 512, { maskable: true }],
  ['apple-touch-icon.png', 180, {}],
]

for (const [name, size, opts] of files) {
  writeFileSync(resolve(outDir, name), render(size, opts))
  console.log('✔', name)
}