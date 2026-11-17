import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const sourceDir = fileURLToPath(new URL('.', import.meta.url))
const propsDir = fileURLToPath(new URL('../', import.meta.url))

const palettes = {
  harena: { name: 'Harena', colors: ['#745338', '#c99d62', '#e3c48d'] },
  podium: { name: 'Podium and Pulvinar', colors: ['#766b5d', '#d7c8aa', '#f0e4ca'] },
  arcade: { name: 'Ambulacra and Armamentarium', colors: ['#59493a', '#b69a73', '#d7bd93'] },
  hypogeum: { name: 'Hypogeum', colors: ['#241f1c', '#4d4540', '#96806d', '#c19758'] }
}

const bronze = '#c19758'
const bronzeLight = '#e2bf72'
const dark = '#241f1c'
const deep = '#161311'
const oxblood = '#8d302e'
const oxbloodLight = '#dc7558'
const water = '#43899a'
const waterLight = '#b8e0d7'
const parchment = '#f0e4ca'

const types = {
  'statue-plinth': [[3, 3], 'harena', [null], [72, 108]],
  'council-table': [[8, 2], 'podium', [null], [120, 90]],
  'assembly-table': [[8, 2], 'podium', [null], [120, 90]],
  'scroll-shelves': [[6, 2], 'arcade', [null], [96, 108]],
  'command-table': [[8, 2], 'hypogeum', [null], [120, 90]],
  fountain: [[2, 2], 'arcade', [null], [48, 42]],
  'vesta-hearth': [[3, 3], 'harena', ['cold', 'lit', 'unknown'], [72, 72]],
  album: [[2, 2], 'hypogeum', ['zero', 'one', 'two', 'many', 'unknown'], [48, 60]],
  clepsydra: [[1, 1], 'hypogeum', ['full', 'draining-1', 'draining-2', 'draining-3', 'empty', 'dry', 'unknown'], [24, 60]],
  rostra: [[3, 2], 'podium', ['empty', 'occupied', 'unknown'], [60, 90]],
  signa: [[3, 3], 'hypogeum', ['zero', 'one', 'two', 'three', 'four', 'five', 'many', 'unknown'], [72, 84]],
  'miliarium-aureum': [[2, 2], 'harena', ['stone', 'unknown'], [48, 66]],
  signaculum: [[2, 1], 'hypogeum', ['bare', 'sealed', 'unknown'], [36, 48]],
  capsae: [[2, 2], 'arcade', ['empty', 'some', 'full', 'unknown'], [48, 66]],
  urna: [[2, 2], 'podium', ['empty', 'filled', 'unknown'], [48, 60]],
  'acta-diurna': [[2, 2], 'arcade', ['blank', 'posted', 'unknown'], [48, 72]]
}

const rect = (x, y, width, height, fill) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`
const polygon = (points, fill) => `<polygon points="${points}" fill="${fill}"/>`

function question(x, y, scale = 2) {
  return [
    rect(x + scale, y, scale * 3, scale, parchment),
    rect(x, y + scale, scale, scale * 2, parchment),
    rect(x + scale * 4, y + scale, scale, scale * 2, parchment),
    rect(x + scale * 2, y + scale * 3, scale * 3, scale, parchment),
    rect(x + scale * 2, y + scale * 4, scale, scale * 2, parchment),
    rect(x + scale * 2, y + scale * 7, scale, scale, parchment)
  ].join('')
}

function ground(footprint, size, palette) {
  const [fw, fh] = footprint
  const [width, height] = size
  const rise = height - (fw + fh) * 6
  const outer = `${fh * 12},${rise} ${width - 1},${rise + fw * 6} ${fw * 12},${height - 1} 0,${rise + fh * 6}`
  const inner = `${fh * 12},${rise + 2} ${width - 3},${rise + fw * 6} ${fw * 12},${height - 3} 2,${rise + fh * 6}`

  return polygon(outer, palette.colors[0]) + polygon(inner, palette.colors[1])
}

function block(x, y, width, height, depth, top, front, side) {
  return [
    polygon(`${x},${y} ${x + width},${y} ${x + width - depth},${y + depth} ${x - depth},${y + depth}`, top),
    polygon(`${x - depth},${y + depth} ${x + width - depth},${y + depth} ${x + width - depth},${y + depth + height} ${x - depth},${y + depth + height}`, front),
    polygon(`${x + width - depth},${y + depth} ${x + width},${y} ${x + width},${y + height} ${x + width - depth},${y + depth + height}`, side)
  ].join('')
}

function veil(width, top, bottom) {
  const veilWidth = Math.min(28, width - 8)
  const x = Math.floor((width - veilWidth) / 2)

  return polygon(`${x},${top + 4} ${x + veilWidth},${top} ${x + veilWidth},${bottom - 4} ${x},${bottom}`, dark) + question(Math.floor(width / 2) - 5, top + 9)
}

function tableArt(type, palette) {
  const floor = 58
  let result = block(17, floor - 22, 96, 10, 7, palette.colors.at(-1), palette.colors[0], dark)

  result += rect(18, floor - 5, 88, 4, palette.colors[0])
  result += rect(20, floor - 1, 5, 6, dark)
  result += rect(98, floor - 1, 5, 6, dark)

  if (type === 'council-table') {
    result += rect(26, floor - 29, 70, 5, palette.colors[1])
    result += rect(31, floor - 33, 16, 3, parchment)
    result += rect(64, floor - 32, 13, 3, parchment)
  }

  if (type === 'assembly-table') {
    result += rect(28, floor - 32, 68, 8, oxblood)
    result += rect(56, floor - 37, 8, 8, bronze)
    result += rect(24, floor - 15, 13, 4, parchment)
    result += rect(77, floor - 15, 14, 4, parchment)
  }

  if (type === 'command-table') {
    result += rect(25, floor - 18, 16, 8, dark)
    result += rect(50, floor - 19, 14, 9, oxblood)
    result += rect(75, floor - 18, 17, 8, parchment)
    result += rect(29, floor - 16, 2, 2, bronzeLight)
    result += rect(34, floor - 16, 2, 2, bronzeLight)
  }

  return result
}

function fixedArt(type, palette) {
  if (type === 'statue-plinth') {
    return block(18, 78, 42, 10, 6, palette.colors[2], palette.colors[0], dark) +
      block(25, 66, 30, 10, 5, palette.colors[1], palette.colors[0], dark) +
      rect(33, 38, 16, 30, bronze) + rect(29, 43, 24, 10, bronze) +
      rect(37, 29, 10, 12, bronzeLight) + rect(34, 31, 4, 8, bronze) + rect(43, 32, 6, 3, dark)
  }

  if (type.endsWith('table')) {
    return tableArt(type, palette)
  }

  if (type === 'scroll-shelves') {
    let result = block(11, 84, 80, 8, 5, palette.colors[2], palette.colors[0], dark)

    result += rect(15, 31, 69, 52, palette.colors[0])
    result += rect(19, 35, 61, 44, dark)

    for (const y of [45, 57, 69]) {
      result += rect(19, y, 61, 3, palette.colors[1])
    }

    for (const [x, y] of [[22, 39], [30, 51], [38, 63], [51, 39], [59, 51], [68, 63], [75, 39]]) {
      result += rect(x, y, 4, 8, x % 2 ? parchment : bronze)
    }

    return result + rect(12, 28, 75, 5, palette.colors[2])
  }

  return polygon('8,26 24,18 40,26 24,35', palette.colors[0]) +
    polygon('12,26 24,21 36,26 24,32', water) +
    polygon('17,25 24,22 31,25 24,29', waterLight) + rect(22, 11, 4, 14, waterLight) + rect(23, 9, 2, 4, parchment)
}

function signalArt(type, state, palette, width) {
  let result = ''

  if (type === 'vesta-hearth') {
    result = block(19, 49, 38, 7, 7, palette.colors[2], palette.colors[0], dark)
    result += block(26, 40, 25, 7, 5, bronze, '#62452a', dark)

    if (state === 'lit') {
      result += polygon('34,40 30,32 35,22 39,30 43,16 48,29 45,40', oxbloodLight)
      result += polygon('37,39 35,32 40,25 44,33 42,39', '#ffd27a')
    } else {
      result += rect(32, 36, 15, 4, deep)
    }
  }

  if (type === 'album' || type === 'acta-diurna') {
    const top = type === 'album' ? 12 : 16
    const bottom = type === 'album' ? 47 : 58
    const paperTop = top + 7

    result = rect(8, top + 4, 31, bottom - top - 4, palette.colors[0])
    result += polygon(`8,${top + 4} 13,${top} 44,${top} 39,${top + 4}`, palette.colors.at(-1))
    result += polygon(`39,${top + 4} 44,${top} 44,${bottom - 5} 39,${bottom}`, dark)
    result += rect(12, paperTop, 23, bottom - paperTop - 6, parchment)
    result += rect(10, bottom, 5, 5, dark) + rect(34, bottom, 5, 5, dark)

    if (type === 'album') {
      const count = { zero: 0, one: 1, two: 2, many: 4 }[state] ?? 0

      for (let index = 0; index < count; index += 1) {
        const x = 14 + (index % 2) * 10
        const y = 21 + Math.floor(index / 2) * 9

        result += rect(x, y, 7, 6, oxblood)
        result += rect(x + 2, y + 2, 3, 1, oxbloodLight)
      }
    } else if (state === 'posted') {
      result += rect(15, 28, 16, 3, oxblood)
      result += rect(15, 35, 12, 2, bronze)
      result += rect(15, 41, 16, 2, dark)
      result += rect(15, 47, 10, 2, dark)
    }
  }

  if (type === 'clepsydra') {
    const levels = { full: 17, 'draining-3': 22, 'draining-2': 28, 'draining-1': 34, empty: 41 }

    result = polygon('5,16 19,16 17,46 7,46', bronze)
    result += polygon('7,19 17,19 15,43 9,43', parchment)
    result += rect(4, 13, 16, 5, bronzeLight) + rect(7, 46, 10, 4, dark)

    if (state in levels) {
      const y = levels[state]

      result += rect(9, y, 6, 43 - y, water)
      result += rect(9, y, 6, 2, waterLight)
    }

    if (state === 'dry') {
      result += rect(10, 38, 4, 2, '#745338')
    }
  }

  if (type === 'rostra') {
    result = block(12, 70, 46, 8, 6, palette.colors[2], palette.colors[0], dark)
    result += rect(22, 47, 26, 21, oxblood) + rect(18, 44, 34, 6, bronze)
    result += rect(20, 66, 30, 4, bronze) + rect(18, 51, 5, 19, bronze) + rect(47, 51, 5, 19, bronze)

    if (state === 'occupied') {
      result += rect(28, 32, 14, 17, parchment) + rect(31, 23, 9, 11, bronzeLight)
      result += rect(29, 26, 3, 8, bronze) + rect(38, 27, 4, 3, dark)
    }
  }

  if (type === 'signa') {
    const count = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, many: 6 }[state] ?? 0
    const spacing = count > 4 ? 8 : 11
    const start = Math.floor((72 - (count - 1) * spacing) / 2)

    result = block(11, 65, 54, 7, 6, palette.colors[2], palette.colors[0], dark)

    for (let index = 0; index < count; index += 1) {
      const x = start + index * spacing
      const top = 20 + (index % 2) * 5

      result += rect(x, top, 3, 44 - (index % 2) * 5, dark)
      result += rect(x - 2, top + 4, 8, 7, oxblood)
      result += rect(x - 2, top + 4, 8, 2, oxbloodLight)
      result += rect(x, top, 4, 4, bronzeLight)
    }

    if (state === 'many') {
      result += rect(59, 22, 7, 3, bronzeLight) + rect(61, 20, 3, 7, bronzeLight)
    }
  }

  if (type === 'miliarium-aureum') {
    result = block(12, 52, 35, 7, 5, palette.colors[2], palette.colors[0], dark)
    result += rect(17, 24, 22, 28, palette.colors[1])
    result += polygon('17,24 23,19 45,19 39,24', palette.colors[2])
    result += polygon('39,24 45,19 45,47 39,52', palette.colors[0])

    if (state === 'stone') {
      result += rect(22, 30, 2, 13, dark) + rect(31, 30, 2, 13, dark)
      result += polygon('25,30 28,30 35,43 32,43', dark)
    }
  }

  if (type === 'signaculum') {
    result = polygon('4,34 18,27 32,34 18,41', palette.colors[1])
    result += polygon('8,34 18,30 28,34 18,38', parchment)

    if (state === 'sealed') {
      result += polygon('13,31 22,31 26,36 18,40 10,36', oxblood)
      result += rect(16, 33, 5, 3, oxbloodLight)
    } else {
      result += rect(15, 25, 8, 7, bronze) + rect(17, 20, 4, 6, dark)
    }
  }

  if (type === 'capsae') {
    const rolls = state === 'full' ? 5 : state === 'some' ? 2 : 0

    result = block(8, 45, 36, 11, 6, palette.colors[2], palette.colors[0], dark)
    result += rect(13, 52, 26, 3, dark) + rect(24, 48, 5, 5, bronze)
    result += polygon('10,44 17,36 45,36 42,45', rolls ? palette.colors[1] : dark)

    for (let index = 0; index < rolls; index += 1) {
      result += rect(15 + index * 5, 31 + (index % 2) * 2, 4, 9, index % 2 ? parchment : bronzeLight)
    }
  }

  if (type === 'urna') {
    result = polygon('15,25 33,25 37,32 33,49 24,54 15,49 11,32', oxblood)
    result += rect(17, 20, 14, 6, bronze) + rect(19, 16, 10, 5, dark)
    result += rect(8, 29, 5, 13, bronze) + rect(35, 29, 5, 13, bronze)
    result += rect(15, 31, 18, 3, oxbloodLight)

    if (state === 'filled') {
      result += rect(17, 22, 3, 3, parchment) + rect(23, 21, 3, 3, parchment) + rect(29, 22, 3, 3, parchment)
    }
  }

  if (state === 'unknown') {
    const tops = { clepsydra: 12, signaculum: 16, rostra: 20, signa: 18, 'miliarium-aureum': 18, album: 12, capsae: 20, urna: 14, 'acta-diurna': 16, 'vesta-hearth': 15 }
    const bottoms = { clepsydra: 50, signaculum: 41, rostra: 69, signa: 65, 'miliarium-aureum': 53, album: 48, capsae: 57, urna: 55, 'acta-diurna': 59, 'vesta-hearth': 49 }

    result += veil(width, tops[type], bottoms[type])
  }

  return result
}

const files = []

for (const [type, [footprint, zone, states, size]] of Object.entries(types)) {
  const palette = palettes[zone]
  const [width, height] = size

  for (const state of states) {
    const stem = `${type}${state ? `-${state}` : ''}-${width}x${height}-v1`
    const drawing = state === null ? fixedArt(type, palette) : signalArt(type, state, palette, width)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">\n${ground(footprint, size, palette)}${drawing}\n</svg>\n`

    writeFileSync(`${sourceDir}${stem}.svg`, svg)
    files.push({
      file: `${stem}.png`,
      pixelWidth: width,
      pixelHeight: height,
      anchorX: footprint[0] * 12,
      anchorY: height - 1,
      logicalFootprint: footprint,
      zoneRampUsed: palette,
      drawLayer: 2,
      type,
      ...(state ? { state } : {})
    })
  }
}

const manifest = {
  version: 1,
  projection: {
    logicalTilePx: 12,
    isometricTilePx: [24, 12],
    anchorConvention: 'southern-footprint-corner; anchorX = 12 * footprintWidth, anchorY = pixelHeight - 1'
  },
  files
}

writeFileSync(`${propsDir}manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`)
