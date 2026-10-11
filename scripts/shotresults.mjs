import { chromium } from 'playwright';
const T = process.env.TARGET || 'http://127.0.0.1:3001';
const b = await chromium.launch();
const mk = async () => { const c = await b.newContext({ viewport: { width: 1440, height: 1000 } }); const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERR:', String(e).slice(0, 200))); return { c, p }; };
const A = await mk(), B = await mk();
await A.p.goto(T, { waitUntil: 'networkidle' });
await A.p.getByRole('button', { name: /create room/i }).first().click(); await A.p.waitForSelector('.modal');
await A.p.getByLabel('Display name').fill('RIPLEY');
await A.p.locator('.modal').getByRole('button', { name: /^create room$/i }).click(); await A.p.waitForSelector('.code-chip');
const code = (await A.p.locator('.code-chip .code').innerText()).trim();
await B.p.goto(T, { waitUntil: 'networkidle' });
await B.p.getByRole('button', { name: /join with code/i }).first().click(); await B.p.waitForSelector('.modal');
await B.p.getByLabel('Display name').fill('DALLAS'); await B.p.getByLabel('Room code').fill(code);
await B.p.locator('.modal').getByRole('button', { name: /^join room$/i }).click(); await B.p.waitForSelector('.code-chip');
await A.p.getByRole('button', { name: /mark ready/i }).click();
await B.p.getByRole('button', { name: /mark ready/i }).click();
await A.p.waitForFunction(() => /START\s*ROUND/i.test(document.body.innerText), null, { timeout: 8000 });
await A.p.locator('button', { hasText: /START\s*ROUND/i }).click();
for (let i = 0; i < 14; i++) {
  await A.p.waitForTimeout(4000);
  const txt = (await A.p.locator('body').innerText()).replace(/\s+/g, ' ');
  const phase = /STATION (SAVED|LOST)/.test(txt) ? 'RESULTS' : /PRIVATE CONSOLE/.test(txt) ? 'PLAYING' : /BRIEFING/i.test(txt) ? 'BRIEFING' : '?';
  console.log(`t=${(i + 1) * 4}s phase=${phase} countdown=${(txt.match(/\d\d:\d\d/) || [''])[0]}`);
  if (phase === 'RESULTS') break;
}
await A.p.waitForTimeout(800);
await A.p.screenshot({ path: 'docs/shots/19-results.png' });
console.log('done');
await b.close();
