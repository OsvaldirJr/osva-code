#!/usr/bin/env node
/**
 * Gera todos os ícones e splash screens oficiais do OsvaCode Mobile a partir
 * da geometria e paleta oficiais do `build/icon.svg` ("Elo Aberto OC").
 *
 * Usa `pngjs` (em mobile/node_modules) com supersampling 4x para bordas suaves
 * e `cwebp` (se disponível) para atualizar os recursos WebP nativos do Android.
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { PNG } = require('pngjs')

const ROOT = path.resolve(__dirname, '..')
const ASSETS_DIR = path.join(ROOT, 'assets')
const ANDROID_RES = path.join(ROOT, 'android/app/src/main/res')

// ---------------------------------------------------------------------------
// Utilitários de cor e matemática 2D
// ---------------------------------------------------------------------------

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function mix(a, b, t) {
  return a + (b - a) * t
}

function lerpColor(c1, c2, t) {
  const k = clamp01(t)
  return [mix(c1[0], c2[0], k), mix(c1[1], c2[1], k), mix(c1[2], c2[2], k), mix(c1[3], c2[3], k)]
}

/** Mistura src (straight RGBA 0..255) sobre dst (straight RGBA 0..255). */
function blendPixel(dst, src) {
  const sa = (src[3] / 255)
  if (sa <= 0) return dst
  const da = (dst[3] / 255)
  const outA = sa + da * (1 - sa)
  if (outA <= 1e-6) return [0, 0, 0, 0]
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA * 255
  ]
}

function distSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const wx = px - ax
  const wy = py - ay
  const len2 = vx * vx + vy * vy
  const t = len2 > 0 ? clamp01((wx * vx + wy * vy) / len2) : 0
  const dx = px - (ax + t * vx)
  const dy = py - (ay + t * vy)
  return Math.hypot(dx, dy)
}

function linearGradientT(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return 0
  return clamp01(((px - x1) * dx + (py - y1) * dy) / len2)
}

/** SDF aproximado de um retângulo com cantos arredondados (negativo dentro). */
function sdRoundedRect(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r)
  const qy = Math.abs(py - cy) - (halfH - r)
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r
}

/**
 * Avalia se o ponto (px, py) está dentro ou próximo da centelha de 4 pontas:
 * M 478 438 Q 478 512 552 512 Q 478 512 478 586 Q 478 512 404 512 Q 478 512 478 438 Z
 * com stroke-width 10 (meia espessura 5).
 * Por simetria, no 1º quadrante relativo a (478, 512) a curva é:
 *   x(t) = 74 * t^2, y(t) = 74 * (1 - t)^2  =>  sqrt(x) + sqrt(y) = sqrt(74).
 */
function sdSpark(px, py) {
  const R = 74
  const STROKE_HALF = 5
  const ax = Math.abs(px - 478)
  const ay = Math.abs(py - 512)
  const sqrtR = Math.sqrt(R)
  const s = Math.sqrt(ax) + Math.sqrt(ay)
  if (s <= sqrtR) {
    // Dentro da curva: distância negativa até a fronteira (mais o stroke)
    // Distância aproximada à curva f(x,y) = sqrt(x) + sqrt(y) - sqrt(R)
    const gx = 0.5 / Math.max(Math.sqrt(ax), 0.25)
    const gy = 0.5 / Math.max(Math.sqrt(ay), 0.25)
    const d = (s - sqrtR) / Math.hypot(gx, gy)
    return d - STROKE_HALF
  }
  // Fora: calcula distância mínima exata à curva paramétrica B(t) = (R*t^2, R*(1-t)^2)
  let minD = Infinity
  const STEPS = 20
  let bestT = 0.5
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS
    const bx = R * t * t
    const by = R * (1 - t) * (1 - t)
    const d = Math.hypot(ax - bx, ay - by)
    if (d < minD) {
      minD = d
      bestT = t
    }
  }
  // Refino local por Newton/busca binária simples
  let lo = Math.max(0, bestT - 1 / STEPS)
  let hi = Math.min(1, bestT + 1 / STEPS)
  for (let k = 0; k < 6; k++) {
    const m1 = lo + (hi - lo) / 3
    const m2 = hi - (hi - lo) / 3
    const d1 = Math.hypot(ax - R * m1 * m1, ay - R * (1 - m1) * (1 - m1))
    const d2 = Math.hypot(ax - R * m2 * m2, ay - R * (1 - m2) * (1 - m2))
    if (d1 < d2) hi = m2
    else lo = m1
  }
  const t = (lo + hi) * 0.5
  const d = Math.hypot(ax - R * t * t, ay - R * (1 - t) * (1 - t))
  return d - STROKE_HALF
}

// ---------------------------------------------------------------------------
// Paleta e elementos do SVG oficial (espaço 1024x1024)
// ---------------------------------------------------------------------------

const BG_TOP = [23, 29, 50, 255]      // #171d32
const BG_BOTTOM = [9, 11, 18, 255]    // #090b12
const GLOW_INDIGO_A = [99, 116, 247, 255]
const GLOW_INDIGO_B = [93, 110, 242, 255]
const GLOW_MINT = [61, 214, 140, 255]

const RING_START = [174, 188, 255, 255] // #aebcff
const RING_END = [93, 110, 242, 255]    // #5d6ef2
const NODE_TOP = [180, 194, 255, 255]   // #b4c2ff
const NODE_BOT = [93, 110, 242, 255]    // #5d6ef2
const NODE_LEFT = [114, 248, 184, 255]  // #72f8b8
const MINT_START = [124, 250, 189, 255] // #7cfabd
const MINT_END = [61, 214, 140, 255]    // #3dd68c
const SPARK_COLOR = [238, 241, 246, 255] // #eef1f6
const WHITE = [255, 255, 255, 255]

// Anel aberto: centro (482, 512), r=214, espessura 54, abertura [-52°, +52°]
const RING_CX = 482
const RING_CY = 512
const RING_R = 214
const RING_HALF_W = 27
const OPEN_ANGLE = Math.atan2(168.63, 131.75) // ~0.9076 rad

function sampleBackground(x, y) {
  let c = lerpColor(BG_TOP, BG_BOTTOM, (y - 100) / 824)
  // Ambient glow indigo: cx=360, cy=240, r=600
  const dIndigo = Math.hypot(x - 360, y - 240) / 600
  if (dIndigo < 1) {
    let alpha
    let col
    if (dIndigo < 0.6) {
      const k = dIndigo / 0.6
      alpha = mix(0.36, 0.09, k)
      col = lerpColor(GLOW_INDIGO_A, GLOW_INDIGO_B, k)
    } else {
      const k = (dIndigo - 0.6) / 0.4
      alpha = mix(0.09, 0, k)
      col = GLOW_INDIGO_B
    }
    c = blendPixel(c, [col[0], col[1], col[2], alpha * 255])
  }
  // Mint glow: cx=685, cy=512, r=340
  const dMint = Math.hypot(x - 685, y - 512) / 340
  if (dMint < 1) {
    const alpha = mix(0.17, 0, dMint)
    c = blendPixel(c, [GLOW_MINT[0], GLOW_MINT[1], GLOW_MINT[2], alpha * 255])
  }
  return c
}

function sampleGlyph(x, y, monoWhite) {
  let out = [0, 0, 0, 0]

  // 1. Sombra suave dos 3 nós (somente versão colorida)
  if (!monoWhite) {
    const nodesShadow = [
      [613.75, 343.37, 37],
      [613.75, 680.63, 37],
      [268, 512, 40]
    ]
    for (const [nx, ny, nr] of nodesShadow) {
      const d = Math.hypot(x - nx, y - (ny + 4)) - nr
      if (d < 22) {
        const s = clamp01(1 - (d + 4) / 26)
        const alpha = s * s * 0.28
        if (alpha > 0.002) out = blendPixel(out, [0, 0, 0, alpha * 255])
      }
    }
  }

  // 2. Anel aberto C/O
  const dx = x - RING_CX
  const dy = y - RING_CY
  const r = Math.hypot(dx, dy)
  const angle = Math.atan2(dy, dx)
  let dRing
  if (Math.abs(angle) >= OPEN_ANGLE) {
    dRing = Math.abs(r - RING_R) - RING_HALF_W
  } else {
    const d1 = Math.hypot(x - 613.75, y - 343.37) - RING_HALF_W
    const d2 = Math.hypot(x - 613.75, y - 680.63) - RING_HALF_W
    dRing = Math.min(d1, d2)
  }
  const aRing = clamp01(0.75 - dRing * 0.65)
  if (aRing > 0) {
    const col = monoWhite
      ? WHITE
      : lerpColor(RING_START, RING_END, linearGradientT(x, y, 268, 298, 620, 726))
    out = blendPixel(out, [col[0], col[1], col[2], aRing * 255])
  }

  // 3. Três nós da comunidade
  const nodes = [
    [613.75, 343.37, 37, NODE_TOP],
    [613.75, 680.63, 37, NODE_BOT],
    [268, 512, 40, NODE_LEFT]
  ]
  for (const [nx, ny, nr, col] of nodes) {
    const d = Math.hypot(x - nx, y - ny) - nr
    const a = clamp01(0.75 - d * 0.65)
    if (a > 0) {
      const c = monoWhite ? WHITE : col
      out = blendPixel(out, [c[0], c[1], c[2], a * 255])
    }
  }

  // 4. Chevron '>'
  const dChev = Math.min(
    distSegment(x, y, 632, 430, 740, 512),
    distSegment(x, y, 740, 512, 632, 594)
  ) - 24
  const aChev = clamp01(0.75 - dChev * 0.65)
  if (aChev > 0) {
    const col = monoWhite
      ? WHITE
      : lerpColor(MINT_START, MINT_END, linearGradientT(x, y, 632, 430, 740, 594))
    out = blendPixel(out, [col[0], col[1], col[2], aChev * 255])
  }

  // 5. Centelha central de IA humanizada
  const dSp = sdSpark(x, y)
  const aSpark = clamp01(0.75 - dSp * 0.65)
  if (aSpark > 0) {
    const col = monoWhite ? WHITE : SPARK_COLOR
    out = blendPixel(out, [col[0], col[1], col[2], aSpark * 255])
  }

  return out
}

/**
 * Renderiza uma imagem PNG com supersampling (ss x ss).
 * sampler(nx, ny) recebe coordenadas normalizadas 0..1 e retorna [r,g,b,a] 0..255.
 */
function renderPng(size, ss, sampler) {
  const png = new PNG({ width: size, height: size })
  const inv = 1 / (size * ss)
  const invSamples = 1 / (ss * ss)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0
      let sg = 0
      let sb = 0
      let sa = 0
      for (let sy = 0; sy < ss; sy++) {
        const ny = (y * ss + sy + 0.5) * inv
        for (let sx = 0; sx < ss; sx++) {
          const nx = (x * ss + sx + 0.5) * inv
          const px = sampler(nx, ny)
          const a = px[3] / 255
          sr += px[0] * a
          sg += px[1] * a
          sb += px[2] * a
          sa += a
        }
      }
      const idx = (size * y + x) << 2
      const avgA = sa * invSamples
      if (avgA <= 1e-5) {
        png.data[idx] = 0
        png.data[idx + 1] = 0
        png.data[idx + 2] = 0
        png.data[idx + 3] = 0
      } else {
        const scale = invSamples / avgA
        png.data[idx] = Math.min(255, Math.round(sr * scale))
        png.data[idx + 1] = Math.min(255, Math.round(sg * scale))
        png.data[idx + 2] = Math.min(255, Math.round(sb * scale))
        png.data[idx + 3] = Math.min(255, Math.round(avgA * 255))
      }
    }
  }
  return PNG.sync.write(png)
}

function makeFullIconSampler() {
  // Mapeia o interior do squircle [100..924] para [0..1]
  return (nx, ny) => {
    const sx = 100 + nx * 824
    const sy = 100 + ny * 824
    const bg = sampleBackground(sx, sy)
    const fg = sampleGlyph(sx, sy, false)
    return blendPixel(bg, fg)
  }
}

function makeRoundIconSampler() {
  const full = makeFullIconSampler()
  return (nx, ny) => {
    const d = (Math.hypot(nx - 0.5, ny - 0.5) - 0.48) * 512
    const mask = clamp01(0.75 - d * 0.65)
    if (mask <= 0) return [0, 0, 0, 0]
    const px = full(nx, ny)
    return [px[0], px[1], px[2], px[3] * mask]
  }
}

function makeSquircleSampler() {
  // Squircle oficial 1024x1024 com margem suave (rect 76..948, rx=196)
  return (nx, ny) => {
    const sx = nx * 1024
    const sy = ny * 1024
    const sd = sdRoundedRect(sx, sy, 512, 512, 436, 436, 196)
    const clip = clamp01(0.75 - sd * 0.65)
    if (clip <= 0) return [0, 0, 0, 0]
    let px = sampleBackground(sx, sy)
    // Borda sutil luminosa do squircle
    const borderDist = Math.abs(sd + 5) - 5
    const bAlpha = clamp01(0.75 - borderDist * 0.65)
    if (bAlpha > 0) {
      const t = clamp01((sy - 76) / 872)
      const borderOp = t < 0.45 ? mix(0.26, 0.08, t / 0.45) : mix(0.08, 0.04, (t - 0.45) / 0.55)
      px = blendPixel(px, [255, 255, 255, borderOp * bAlpha * 255])
    }
    const fg = sampleGlyph(sx, sy, false)
    px = blendPixel(px, fg)
    return [px[0], px[1], px[2], px[3] * clip]
  }
}

function makeAdaptiveBgSampler() {
  return (nx, ny) => sampleBackground(nx * 1024, ny * 1024)
}

function makeAdaptiveFgSampler(monoWhite) {
  // O glifo original ocupa ~53% de 1024px; em 0.95x cabe com folga na zona segura (61%) do adaptive icon
  const scale = 1 / 0.95
  return (nx, ny) => {
    const sx = 500 + (nx - 0.5) * 1024 * scale
    const sy = 512 + (ny - 0.5) * 1024 * scale
    return sampleGlyph(sx, sy, monoWhite)
  }
}

function writeFile(targetPath, buffer) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  fs.writeFileSync(targetPath, buffer)
  console.log('✓', path.relative(ROOT, targetPath))
}

function writeWebp(targetWebp, pngBuffer) {
  const tmpPng = targetWebp + '.tmp.png'
  fs.mkdirSync(path.dirname(targetWebp), { recursive: true })
  fs.writeFileSync(tmpPng, pngBuffer)
  try {
    execFileSync('/opt/homebrew/bin/cwebp', ['-quiet', '-q', '95', '-alpha_q', '100', tmpPng, '-o', targetWebp])
    console.log('✓', path.relative(ROOT, targetWebp))
  } finally {
    if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng)
  }
}

function main() {
  console.log('Gerando ícones oficiais do OsvaCode Mobile...')

  // 1. Assets do Expo
  writeFile(path.join(ASSETS_DIR, 'icon.png'), renderPng(1024, 2, makeFullIconSampler()))
  writeFile(path.join(ASSETS_DIR, 'brand-icon.png'), renderPng(512, 3, makeSquircleSampler()))
  writeFile(path.join(ASSETS_DIR, 'splash-icon.png'), renderPng(1024, 2, makeSquircleSampler()))
  writeFile(path.join(ASSETS_DIR, 'android-icon-background.png'), renderPng(512, 2, makeAdaptiveBgSampler()))
  writeFile(path.join(ASSETS_DIR, 'android-icon-foreground.png'), renderPng(512, 3, makeAdaptiveFgSampler(false)))
  writeFile(path.join(ASSETS_DIR, 'android-icon-monochrome.png'), renderPng(432, 3, makeAdaptiveFgSampler(true)))
  writeFile(path.join(ASSETS_DIR, 'favicon.png'), renderPng(48, 4, makeSquircleSampler()))

  // 2. Recursos nativos do Android (mipmaps e splashscreen)
  const hasCwebp = fs.existsSync('/opt/homebrew/bin/cwebp')
  const mipmapSizes = [
    ['mdpi', 48, 108],
    ['hdpi', 72, 162],
    ['xhdpi', 96, 216],
    ['xxhdpi', 144, 324],
    ['xxxhdpi', 192, 432]
  ]
  const splashSizes = [
    ['mdpi', 288],
    ['hdpi', 432],
    ['xhdpi', 576],
    ['xxhdpi', 864],
    ['xxxhdpi', 1152]
  ]

  for (const [density, size] of splashSizes) {
    const ss = size <= 432 ? 3 : 2
    writeFile(
      path.join(ANDROID_RES, `drawable-${density}/splashscreen_logo.png`),
      renderPng(size, ss, makeSquircleSampler())
    )
  }

  if (hasCwebp) {
    for (const [density, legacySize, adaptiveSize] of mipmapSizes) {
      const ssLegacy = legacySize <= 96 ? 4 : 3
      const ssAdaptive = adaptiveSize <= 216 ? 3 : 2
      const dir = path.join(ANDROID_RES, `mipmap-${density}`)
      writeWebp(path.join(dir, 'ic_launcher.webp'), renderPng(legacySize, ssLegacy, makeSquircleSampler()))
      writeWebp(path.join(dir, 'ic_launcher_round.webp'), renderPng(legacySize, ssLegacy, makeRoundIconSampler()))
      writeWebp(path.join(dir, 'ic_launcher_background.webp'), renderPng(adaptiveSize, ssAdaptive, makeAdaptiveBgSampler()))
      writeWebp(path.join(dir, 'ic_launcher_foreground.webp'), renderPng(adaptiveSize, ssAdaptive, makeAdaptiveFgSampler(false)))
      writeWebp(path.join(dir, 'ic_launcher_monochrome.webp'), renderPng(adaptiveSize, ssAdaptive, makeAdaptiveFgSampler(true)))
    }
  } else {
    console.warn('cwebp não encontrado; mipmaps .webp do Android não foram regerados.')
  }
}

main()
