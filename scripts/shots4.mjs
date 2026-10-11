import { chromium } from 'playwright';
const T = 'http://127.0.0.1:3000';
const b = await chromium.launch();
const mk = async (w, h, mob) => { const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: !!mob, hasTouch: !!mob }); const p = await c.newPage(); return { c, p }; };
const waitHud = async (p) => { for (let i = 0; i < 25; i++) { await p.waitForTimeout(800); if (await p.locator('.reading').count() > 0) return true; } return false; };

// desktop landing
const L = await mk(1440, 900);
await L.p.goto(T, { waitUntil: 'networkidle' });
await L.p.waitForTimeout(900);
await L.p.screenshot({ path: 'docs/shots/13-landing-hero.png' });
await L.p.locator('#rules').scrollIntoViewIfNeeded();
await L.p.waitForTimeout(400);
await L.p.screenshot({ path: 'docs/shots/14-landing-rules.png' });

// three players: A desktop host, B desktop, M mobile
const A = await mk(1440, 1000), B = await mk(1440, 1000), M = await mk(390, 844, true);
await A.p.goto(T, { waitUntil: 'networkidle' });
await A.p.getByRole('button', { name: /create room/i }).first().click(); await A.p.waitForSelector('.modal');
await A.p.getByLabel('Display name').fill('RIPLEY');
await A.p.locator('.modal').getByRole('button', { name: /^create room$/i }).click();
await A.p.waitForSelector('.code-chip');
const code = (await A.p.locator('.code-chip .code').innerText()).trim();

await B.p.goto(T, { waitUntil: 'networkidle' });
await B.p.getByRole('button', { name: /join with code/i }).first().click(); await B.p.waitForSelector('.modal');
await B.p.getByLabel('Display name').fill('DALLAS'); await B.p.getByLabel('Room code').fill(code);
await B.p.locator('.modal').getByRole('button', { name: /^join room$/i }).click(); await B.p.waitForSelector('.code-chip');

await M.p.goto(T, { waitUntil: 'networkidle' });
await M.p.waitForTimeout(600);
await M.p.screenshot({ path: 'docs/shots/17-mobile-landing.png' });
await M.p.getByRole('button', { name: /join with code/i }).first().click(); await M.p.waitForSelector('.modal');
await M.p.getByLabel('Display name').fill('BRETT'); await M.p.getByLabel('Room code').fill(code);
await M.p.locator('.modal').getByRole('button', { name: /^join room$/i }).click(); await M.p.waitForSelector('.code-chip');

for (const s of [A, B, M]) await s.p.getByRole('button', { name: /mark ready/i }).click();
await A.p.waitForFunction(() => /START\s*ROUND/i.test(document.body.innerText), null, { timeout: 8000 });
await A.p.locator('button', { hasText: /START\s*ROUND/i }).click();
const gotA = await waitHud(A.p); await waitHud(B.p); const gotM = await waitHud(M.p);
await A.p.waitForTimeout(1500);
await M.p.waitForTimeout(400);
await A.p.screenshot({ path: 'docs/shots/15-live-A.png' });
await A.p.screenshot({ path: 'docs/shots/16-live-A-full.png', fullPage: true });
await M.p.screenshot({ path: 'docs/shots/18-mobile-live.png' });
const overflow = await M.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
console.log('captured. live:', gotA, 'mobile live:', gotM, 'mobile overflow px:', overflow);
await b.close();
