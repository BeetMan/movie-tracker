// 从 favicon.svg 的票根图形生成 Capacitor 图标源图
// icon: iOS 用满幅方图（系统自动套圆角蒙版），Android 自适应图标用前景+背景
import sharp from 'sharp'
import { mkdirSync } from 'fs'

const BG = '#1c1917'   // stone-900 深底，与 favicon 一致
const TICKET = '#f59e0b' // amber-500

// 票根图形（居中绘制在 viewBox 坐标系内，缩放由 sharp 处理）
const ticketSvg = (size, pad) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="none"/>
  <g transform="translate(${pad},${pad}) scale(${(64 - pad * 2) / 64})">
    <rect x="8" y="18" width="48" height="28" rx="6" fill="${TICKET}"/>
    <circle cx="8" cy="32" r="5.5" fill="${BG}"/>
    <circle cx="56" cy="32" r="5.5" fill="${BG}"/>
    <line x1="24" y1="23" x2="24" y2="41" stroke="${BG}" stroke-width="2" stroke-dasharray="3 3" stroke-linecap="round"/>
    <path d="M35 26.5 L45 32 L35 37.5 Z" fill="${BG}"/>
  </g>
</svg>`

mkdirSync('/Volumes/MacData/Projects/movie-tracker/assets', { recursive: true })
const out = '/Volumes/MacData/Projects/movie-tracker/assets'

// 1. icon-only: 1024 满幅（iOS）：深底 + 票根占 ~62%
{
  const size = 1024
  const fg = await sharp(Buffer.from(ticketSvg(1024, 12))).resize(size).png().toBuffer()
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: fg }]).png().toFile(`${out}/icon-only.png`)
}

// 2. icon-foreground: 1024 透明底，票根居中占 ~55%（自适应图标安全区）
{
  const size = 1024
  const fg = await sharp(Buffer.from(ticketSvg(1024, 15))).resize(size).png().toBuffer()
  await sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: fg }]).png().toFile(`${out}/icon-foreground.png`)
}

// 3. icon-background: 1024 纯色深底
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: BG } })
  .png().toFile(`${out}/icon-background.png`)

// 4. splash / splash-dark: 2732x2732 深底居中票根（~30%）
{
  const size = 2732
  const fgSize = 820
  const fg = await sharp(Buffer.from(ticketSvg(fgSize, 10))).resize(fgSize).png().toBuffer()
  const splash = await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: fg, left: (size - fgSize) / 2, top: (size - fgSize) / 2 }])
    .png().toBuffer()
  await sharp(splash).toFile(`${out}/splash.png`)
  await sharp(splash).toFile(`${out}/splash-dark.png`)
}
console.log('icon sources generated')
