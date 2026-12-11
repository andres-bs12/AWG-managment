// Screenshots every rendered mail (see MailPreviewTests) at a phone width and builds one contact sheet per language.
// Usage: node shot.mjs <playwright module dir> <preview dir> <mail image dir> <out dir> [width]
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
const [, , pwDir, dir, art, out, width = '390'] = process.argv
const { chromium } = createRequire(pwDir + '/')('playwright')
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: Number(width), height: 800 }, deviceScaleFactor: 2 })
await ctx.route('http://127.0.0.1:5199/mail/*', route => {
  const name = new URL(route.request().url()).pathname.split('/').pop()
  route.fulfill({ body: readFileSync(`${art}/${name}`), contentType: 'image/png' })
})
const page = await ctx.newPage()
const files = readdirSync(dir).filter(f => f.endsWith('.html')).sort()
for (const f of files) {
  await page.goto('file://' + dir + '/' + f)
  await page.waitForLoadState('networkidle')
  const broken = await page.evaluate(() => [...document.images].filter(i => !i.naturalWidth).map(i => i.src))
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (broken.length || wide > 0) console.log(f, 'broken images:', broken, 'overflow px:', wide)
  await page.screenshot({ path: `${out}/${f.replace('.html', '')}-${width}.png`, fullPage: true })
}
for (const lang of ['de', 'en']) {
  const shots = files.filter(f => f.endsWith(`-${lang}.html`)).map(f => f.replace('.html', `-${width}.png`))
  const html = `<body style="margin:0;padding:24px;background:#dfe6ec;font:600 15px -apple-system,sans-serif;color:#152033"><div style="display:flex;gap:24px;align-items:flex-start">`
    + shots.map(s => `<div><div style="padding:0 0 8px">${s.replace(/-\w\w-\d+\.png$/, '').replace(/^\d-/, m => m.replace('-', '. '))}</div><img src="file://${out}/${s}" width="${width}" style="display:block;border-radius:12px"></div>`).join('')
    + `</div></body>`
  writeFileSync(`${out}/sheet-${lang}.html`, html)
  const sheet = await browser.newPage({ viewport: { width: shots.length * (Number(width) + 24) + 24, height: 900 }, deviceScaleFactor: 1 })
  await sheet.goto(`file://${out}/sheet-${lang}.html`)
  await sheet.screenshot({ path: `${out}/all-mails-${lang}-${width}.png`, fullPage: true })
  await sheet.close()
}
await browser.close()
