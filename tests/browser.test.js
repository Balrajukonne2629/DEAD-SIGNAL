import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { start } from '../server/index.js';

// Runs against the server started on BROWSER_TARGET (default localhost:3000).
let TARGET = process.env.BROWSER_TARGET || '';
const FAST_QUERY = ''; // the server under test uses default rules
let localServer;

before(async () => {
  if (TARGET) return;
  localServer = await start({ port: 0, host: '127.0.0.1' });
  TARGET = `http://127.0.0.1:${localServer.port}`;
});

after(async () => {
  if (!localServer) return;
  await new Promise((resolve, reject) => {
    localServer.server.close((err) => (err ? reject(err) : resolve()));
  });
});

async function newPage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.errors = errors;
  return { ctx, page };
}

test('landing page renders every required section with no console errors', async () => {
  const browser = await chromium.launch();
  const { ctx, page } = await newPage(browser);
  try {
    await page.goto(TARGET, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);

    // CSS text-transform makes innerText report the rendered (upper) case.
    const text = (await page.locator('body').innerText()).toUpperCase();
    for (const needle of [
      'THE STATION', 'IS LYING.',
      'FOUR MINUTES TO SAVE THE STATION',
      '2–8', '4-MINUTE', 'COOPERATIVE',
      'HOW TO PLAY', 'JOIN YOUR CREW', 'READ YOUR PRIVATE CONSOLE',
      'PRIVATE CONSOLE VS SHARED STATION',
      'GAME RULES', 'PLAYERS', 'ROUND DURATION', 'OBJECTIVE', 'COMMUNICATION',
      'PRIVATE INFORMATION', 'SHARED STATE', 'ANOMALIES', 'MISTAKES', 'VICTORY', 'DEFEAT',
      'REPLAYABILITY', 'TEAM STRUCTURE', 'NO MANDATORY TRAITOR',
      'WHAT MAKES IT DIFFERENT', 'ROOM JOINING', 'FAQ',
      'HOW MANY PEOPLE CAN PLAY', 'SEPARATE DEVICE', 'VOICE CHAT',
      'DISCONNECT', 'CAN WE PLAY AGAIN',
      'V1.0.0',
      // Scoring and win/loss conditions must be visible before joining.
      'SCORING', 'PERFORMANCE AWARDS',
      'ALL THREE SYSTEMS REPAIRED BEFORE TIME EXPIRES',
    ]) {
      assert.ok(text.includes(needle), `landing page is missing: ${needle}`);
    }

    // Both primary CTAs must exist and be real buttons.
    assert.ok(await page.getByRole('button', { name: /create room/i }).first().isVisible());
    assert.ok(await page.getByRole('button', { name: /join with code/i }).first().isVisible());

    // Rules must be readable WITHOUT starting a game.
    const rulesText = (await page.locator('#rules').innerText()).toUpperCase();
    assert.ok(rulesText.includes('VICTORY') && rulesText.includes('DEFEAT'));
    assert.ok(rulesText.includes('SCORING'));

    assert.deepEqual(page.errors, [], `console errors: ${page.errors.join(' | ')}`);
  } finally { await ctx.close(); await browser.close(); }
});

test('landing page is usable at mobile width', async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.goto(TARGET, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    // No horizontal overflow.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 2, `horizontal overflow of ${overflow}px at 390px`);
    assert.ok(await page.getByRole('button', { name: /create room/i }).first().isVisible());
    const h1 = await page.locator('h1').first().innerText();
    assert.ok(h1.includes('STATION'));
    assert.deepEqual(errors, [], `console errors: ${errors.join(' | ')}`);
  } finally { await ctx.close(); await browser.close(); }
});

test('two independent browser sessions: create, join by code, lobby syncs in realtime', async () => {
  const browser = await chromium.launch();
  const a = await newPage(browser);
  const b = await newPage(browser);
  try {
    // --- Session A creates a room
    await a.page.goto(TARGET, { waitUntil: 'networkidle' });
    await a.page.getByRole('button', { name: /create room/i }).first().click();
    await a.page.waitForSelector('.modal');
    await a.page.getByLabel('Display name').fill('RIPLEY');
    await a.page.locator('.modal').getByRole('button', { name: /^create room$/i }).click();
    await a.page.waitForSelector('.code-chip', { timeout: 8000 });
    const code = (await a.page.locator('.code-chip .code').innerText()).trim();
    assert.match(code, /^[A-Z2-9]{5}$/, `bad room code ${code}`);

    // --- Session B joins with that code
    await b.page.goto(TARGET, { waitUntil: 'networkidle' });
    await b.page.getByRole('button', { name: /join with code/i }).first().click();
    await b.page.waitForSelector('.modal');
    await b.page.getByLabel('Display name').fill('DALLAS');
    await b.page.getByLabel('Room code').fill(code.toLowerCase());
    await b.page.locator('.modal').getByRole('button', { name: /^join room$/i }).click();
    await b.page.waitForSelector('.code-chip', { timeout: 8000 });
    assert.equal((await b.page.locator('.code-chip .code').innerText()).trim(), code);

    // --- Both lobbies agree, in realtime
    await a.page.waitForFunction(() => document.querySelectorAll('.slot:not(.empty)').length === 2, null, { timeout: 8000 });
    await b.page.waitForFunction(() => document.querySelectorAll('.slot:not(.empty)').length === 2, null, { timeout: 8000 });

    const norm = (list) => list.map((n) => n.replace(/\(you\)/, '').trim()).filter(Boolean).sort();
    const aNames = norm(await a.page.locator('.slot .nm').allInnerTexts());
    const bNames = norm(await b.page.locator('.slot .nm').allInnerTexts());
    assert.ok(aNames.includes('RIPLEY') && aNames.includes('DALLAS'), `roster was ${aNames}`);
    assert.deepEqual(aNames, bNames, 'the two browsers disagree on the roster');

    // --- Host-only start control
    await b.page.getByRole('button', { name: /mark ready/i }).click();
    // The lobby renders panel titles upper-cased via CSS text-transform.
    await a.page.waitForFunction(() => /1\s*READY/i.test(document.body.innerText), null, { timeout: 8000 });
    const hostStart = a.page.getByRole('button', { name: /need 2 ready|start round/i });
    assert.ok(await hostStart.isVisible(), 'host has no start control');

    // B is not the host and must not see a start button.
    assert.equal(await b.page.getByRole('button', { name: /^start round$/i }).count(), 0,
      'a non-host was given the start control');

    assert.deepEqual(a.page.errors, [], `A console errors: ${a.page.errors.join(' | ')}`);
    assert.deepEqual(b.page.errors, [], `B console errors: ${b.page.errors.join(' | ')}`);
  } finally { await a.ctx.close(); await b.ctx.close(); await browser.close(); }
});

test('two independent browser sessions: play a round to a shared result', async () => {
  const browser = await chromium.launch();
  const a = await newPage(browser);
  const b = await newPage(browser);
  try {
    await a.page.goto(TARGET, { waitUntil: 'networkidle' });
    await a.page.getByRole('button', { name: /create room/i }).first().click();
    await a.page.waitForSelector('.modal');
    await a.page.getByLabel('Display name').fill('RIPLEY');
    await a.page.locator('.modal').getByRole('button', { name: /^create room$/i }).click();
    await a.page.waitForSelector('.code-chip', { timeout: 8000 });
    const code = (await a.page.locator('.code-chip .code').innerText()).trim();

    await b.page.goto(TARGET, { waitUntil: 'networkidle' });
    await b.page.getByRole('button', { name: /join with code/i }).first().click();
    await b.page.waitForSelector('.modal');
    await b.page.getByLabel('Display name').fill('DALLAS');
    await b.page.getByLabel('Room code').fill(code);
    await b.page.locator('.modal').getByRole('button', { name: /^join room$/i }).click();
    await b.page.waitForSelector('.code-chip', { timeout: 8000 });

    await a.page.getByRole('button', { name: /mark ready/i }).click();
    await b.page.getByRole('button', { name: /mark ready/i }).click();
    await a.page.waitForFunction(() => /START\s*ROUND/i.test(document.body.innerText), null, { timeout: 8000 });
    await a.page.locator('button', { hasText: /START\s*ROUND/i }).click();

    // Briefing, then the live game.
    await a.page.waitForSelector('.countdown .t', { timeout: 20000 });
    await b.page.waitForSelector('.countdown .t', { timeout: 20000 });

    // Wait for the live game (the briefing screen has no console readings yet).
    await a.page.waitForSelector('.reading', { timeout: 20000 });
    await b.page.waitForSelector('.reading', { timeout: 20000 });

    const read = async (p) => {
      const t = await p.locator('.countdown .t').innerText();
      const integ = await p.locator('.integrity .v').innerText();
      const systems = await p.locator('.sys .nm').allInnerTexts();
      return { t, integ: integ.replace(/\D/g, ''), systems };
    };
    // Let both settle on a broadcast.
    await a.page.waitForTimeout(1500);
    await b.page.waitForTimeout(200);
    const sa = await read(a.page);
    const sb = await read(b.page);

    assert.deepEqual(sa.systems, sb.systems, 'the two browsers show different critical systems');
    assert.equal(sa.systems.length, 3, 'expected 3 critical systems');
    assert.equal(sa.integ, sb.integ, 'integrity diverged between browsers');
    // Countdowns must be within a couple of seconds (same authoritative end time).
    const secs = (x) => { const [m, s] = x.split(':').map(Number); return m * 60 + s; };
    assert.ok(Math.abs(secs(sa.t) - secs(sb.t)) <= 3, `countdowns diverged: ${sa.t} vs ${sb.t}`);
    assert.ok(secs(sa.t) > 200 && secs(sa.t) <= 240, `countdown out of range: ${sa.t}`);

    // Each player has a private console with real controls, not decoration.
    for (const s of [a, b]) {
      assert.ok(await s.page.locator('.reading').count() > 0, 'no private readings rendered');
      const buttons = await s.page.locator('.action button').count();
      assert.ok(buttons > 0, 'no console controls rendered');
      assert.ok(await s.page.locator('.manual-sys').count() > 0, 'no manual rendered');
    }

    // A control is actually wired: changing grid load produces a visible result.
    const gridBtn = a.page.locator('.action', { hasText: 'GRID LOAD' }).locator('button', { hasText: 'HIGH' });
    if (await gridBtn.count()) {
      await gridBtn.first().click();
      await a.page.waitForTimeout(1200);
      const log = await a.page.locator('.ev .tx').allInnerTexts();
      assert.ok(log.some((t) => /GRID LOAD → HIGH/.test(t)), 'grid load change was not logged');
    }

    assert.deepEqual(a.page.errors, [], `A console errors: ${a.page.errors.join(' | ')}`);
    assert.deepEqual(b.page.errors, [], `B console errors: ${b.page.errors.join(' | ')}`);
  } finally { await a.ctx.close(); await b.ctx.close(); await browser.close(); }
});

test('the CTAs are functional, not decorative dialogs', async () => {
  const browser = await chromium.launch();
  const { ctx, page } = await newPage(browser);
  try {
    await page.goto(TARGET, { waitUntil: 'networkidle' });
    // CREATE ROOM leads to a working flow that produces a real server-assigned code.
    await page.getByRole('button', { name: /create room/i }).first().click();
    await page.waitForSelector('.modal');
    await page.getByLabel('Display name').fill('ASH');
    await page.locator('.modal').getByRole('button', { name: /^create room$/i }).click();
    await page.waitForSelector('.code-chip', { timeout: 8000 });
    const code = (await page.locator('.code-chip .code').innerText()).trim();
    assert.match(code, /^[A-Z2-9]{5}$/);
    // The server really knows about this room.
    const health = await (await fetch(`${TARGET}/api/health`)).json();
    assert.ok(health.rooms >= 1, 'the room was never registered on the server');
    assert.deepEqual(page.errors, [], `console errors: ${page.errors.join(' | ')}`);
  } finally { await ctx.close(); await browser.close(); }
});
