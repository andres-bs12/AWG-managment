// Draws the e-mail header artwork (scene and wordmark) as PNGs. Gmail strips inline SVG, so mails use hosted PNGs.
// Usage: node make-art.mjs <playwright module dir> <baloo woff2> <out dir>
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const [, , pwDir, fontPath, outDir] = process.argv
const require = createRequire(pwDir + '/')
const { chromium } = require('playwright')

const SURFACE = '#fffdf9'
const W = 1200, H = 230
const tones = [['#3d7fe0', '#4f8fe8', '#2f6fd6'], ['#2f6fd6', '#3d7fe0', '#4f8fe8'], ['#4f8fe8', '#2f6fd6', '#3d7fe0']]

// Ground line the trees stand on (a soft hill), y for a given x.
const ground = x => 176 + 10 * Math.sin((x / W) * Math.PI * 2 + 0.6) - 6 * Math.sin((x / W) * Math.PI * 5)

function fir(x, s, v) {
  const t = tones[v % 3]
  const y = ground(x) + 4
  const tier = (top, half, base, c) => `<path d="M0 ${top} L${half} ${base} Q0 ${base + 5} ${-half} ${base} Z" fill="${c}"/>`
    + `<path d="M0 ${top} L${half * 0.42} ${top + (base - top) * 0.42} Q0 ${top + (base - top) * 0.3} ${-half * 0.42} ${top + (base - top) * 0.42} Z" fill="#ffffff"/>`
  return `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-3" y="-10" width="6" height="10" fill="#2f6fd6"/>`
    + tier(-52, 26, -8, t[2]) + tier(-74, 21, -34, t[1]) + tier(-94, 15, -58, t[0]) + `</g>`
}
function pine(x, s) {
  const y = ground(x) + 4
  return `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-2.5" y="-10" width="5" height="10" fill="#2f6fd6"/>`
    + `<ellipse cx="0" cy="-42" rx="14" ry="36" fill="#3fb5c4"/><ellipse cx="5" cy="-42" rx="4.5" ry="28" fill="#6fd0d8"/></g>`
}
function bush(x, s) {
  const y = ground(x) + 5
  return `<g transform="translate(${x} ${y}) scale(${s})"><ellipse cx="0" cy="-12" rx="24" ry="14" fill="#4f8fe8"/><ellipse cx="-16" cy="-8" rx="13" ry="10" fill="#5b9cf0"/><ellipse cx="17" cy="-8" rx="13" ry="10" fill="#5b9cf0"/>`
    + `<path d="M-20 -17 Q0 -34 20 -17 Q10 -21 0 -19 Q-10 -21 -20 -17 Z" fill="#ffffff"/></g>`
}

// Far ridge: several peaks with snow caps. Near ridge: lower, stronger blue, offset peaks.
const farPeaks = [[-40, 150], [90, 62], [215, 118], [330, 40], [470, 112], [600, 70], [720, 122], [850, 34], [990, 110], [1110, 66], [1240, 140]]
const nearPeaks = [[-40, 170], [60, 128], [200, 160], [300, 116], [420, 158], [560, 124], [700, 164], [800, 120], [930, 160], [1050, 118], [1160, 150], [1240, 132]]
const poly = pts => `M${pts[0][0]} ${H} ` + pts.map(([x, y]) => `L${x} ${y}`).join(' ') + ` L${pts.at(-1)[0]} ${H} Z`
const caps = pts => pts.filter((_, i) => i % 2 === 1).map(([x, y]) => {
  const h = 20
  return `<path d="M${x} ${y} L${x + h * 1.15} ${y + h} L${x + h * 0.45} ${y + h - 6} L${x} ${y + h + 3} L${x - h * 0.5} ${y + h - 6} L${x - h * 1.15} ${y + h} Z" fill="#ffffff"/>`
}).join('')

let groundPath = `M0 ${H} L0 ${ground(0)}`
for (let x = 20; x <= W; x += 20) groundPath += ` L${x} ${ground(x).toFixed(1)}`
groundPath += ` L${W} ${H} Z`

const trees = [
  fir(70, 0.9, 0), pine(128, 0.8), bush(196, 0.9), fir(262, 1.05, 1), pine(330, 0.95), fir(392, 0.8, 2),
  bush(820, 0.85), pine(884, 0.9), fir(948, 1.05, 0), fir(1010, 0.82, 1), pine(1076, 1.0), bush(1140, 0.95),
].join('')

const scene = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<path d="${poly(farPeaks)}" fill="#b4dcf6"/>${caps(farPeaks)}
<path d="${poly(nearPeaks)}" fill="#8cc4f2"/>
<rect x="0" y="150" width="${W}" height="40" fill="#e4f6f8" opacity="0.55"/>
<path d="${groundPath}" fill="${SURFACE}"/>
${trees}
<rect x="0" y="${H - 14}" width="${W}" height="14" fill="${SURFACE}"/>
</svg>`

const font = readFileSync(fontPath).toString('base64')
const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
await page.setContent(`<body style="margin:0;background:transparent">${scene}</body>`)
await (await page.$('svg')).screenshot({ path: `${outDir}/scene.png`, omitBackground: true })

const page2 = await browser.newPage({ deviceScaleFactor: 2 })
await page2.setContent(`<style>@font-face{font-family:B;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:400 800}
body{margin:0;background:transparent}span{display:inline-block;font:700 30px/36px B;color:#fff;padding:0 1px;white-space:nowrap}</style><span id="w">ArtWithGab</span>`)
await page2.evaluate(() => document.fonts.ready)
const box = await (await page2.$('#w')).boundingBox()
await (await page2.$('#w')).screenshot({ path: `${outDir}/wordmark.png`, omitBackground: true })
console.log('scene', W, H, 'wordmark', Math.round(box.width), Math.round(box.height))
await browser.close()
