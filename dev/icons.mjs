// Draws the app icons. Run only when the drawing changes.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = (name) => fileURLToPath(new URL(`../site/icons/${name}`, import.meta.url));
const tick = (color, scale) => `<g transform="translate(50 50) scale(${scale}) translate(-50 -50)"><path d="M22 53 42 73 79 27" fill="none" stroke="${color}" stroke-width="15" stroke-linecap="square" stroke-linejoin="miter"/></g>`;
const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%" style="display:block">${inner}</svg>`;
const DRAWINGS = {
  'icon-192.png': [192, svg(`<rect width="100" height="100" rx="22" fill="#ffd60a"/>${tick('#17150c', 0.86)}`)],
  'icon-512.png': [512, svg(`<rect width="100" height="100" rx="22" fill="#ffd60a"/>${tick('#17150c', 0.86)}`)],
  'icon-maskable-512.png': [512, svg(`<rect width="100" height="100" fill="#ffd60a"/>${tick('#17150c', 0.68)}`)],
  'badge.png': [96, svg(tick('#fff', 1))],
};

const browser = await chromium.launch();
for (const [name, [size, drawing]] of Object.entries(DRAWINGS)) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0;height:100vh">${drawing}`);
  await page.screenshot({ path: out(name), omitBackground: true });
}
await browser.close();
