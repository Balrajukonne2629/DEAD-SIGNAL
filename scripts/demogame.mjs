/* Demo game: three real browser sessions play a full cooperative round to
   victory through the actual UI. The bot pools each console's private
   readings — the software equivalent of the crew talking over voice — and
   never reads server-private state directly. Screenshots at each beat. */
import { chromium } from 'playwright';
const T = process.env.TARGET || 'http://127.0.0.1:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (p, n) => p.screenshot({ path: `docs/shots/${n}.png` });

const b = await chromium.launch();
const mk = async (name) => {
  const c = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await c.newPage();
  p._name = name;
  return p;
};

async function snap(p) {
  return p.evaluate(() => {
    const q = (s) => [...document.querySelectorAll(s)];
    return {
      phase: document.querySelector('.result-hero') ? 'RESULTS' : q('.reading').length ? 'PLAYING' : 'OTHER',
      name: (document.querySelector('.console-head .who')?.textContent || '').replace('PRIVATE CONSOLE ·', '').trim(),
      readings: q('.reading').map((e) => ({
        k: e.querySelector('.k')?.textContent.trim(),
        v: e.querySelector('.v')?.textContent.trim(),
        unv: e.classList.contains('unverified'),
        req: e.classList.contains('req'),
      })),
      systems: q('.sysstrip .sys').map((e) => ({ nm: e.querySelector('.nm')?.textContent.trim(), st: e.querySelector('.st')?.textContent.trim() })),
      personal: q('.anomaly-banner.personal .t').map((e) => e.textContent.trim()),
      diagSys: q('select[aria-label="System"] option').map((o) => o.textContent.trim()).filter((t) => t && !/choose/i.test(t)),
      repairs: q('.action.repair').map((e) => ({ nm: e.querySelector('.nm')?.textContent.trim(), params: [...e.querySelectorAll('.param-label')].map((l) => l.textContent.trim()) })),
      outcome: document.querySelector('.result-hero .o')?.textContent.trim() || null,
      score: document.querySelector('.score-big')?.textContent.trim() || null,
    };
  });
}

async function manual(p) {
  return p.evaluate(() => {
    const out = [];
    document.querySelectorAll('.manual-sys').forEach((sys) => {
      const sysName = sys.querySelector('h4 span')?.textContent.trim();
      if (!sysName || /dependencies/i.test(sysName)) return;
      sys.querySelectorAll('.cand').forEach((c) => {
        const mode = (c.querySelector('.cn')?.textContent || '').replace(/✓ CONFIRMED|✕ RULED OUT/g, '').replace(/[✓✕]$/g, '').trim();
        let pairs = [...c.querySelectorAll('.sigchips .lcdchip')].map((ch) => [
          ch.querySelector('.k')?.textContent.trim(), ch.querySelector('b')?.textContent.trim(),
        ]);
        if (!pairs.length) {
          const sig = [...c.querySelectorAll('.sig')].map((s) => s.textContent).join(' ');
          pairs = [...sig.matchAll(/([A-Z][A-Z₀-₉Δ0-9 .()/'-]*?)\s*=\s*([A-Z0-9]+)/g)].map((m) => [m[1].trim().replace(/^AND\s+/, ''), m[2].trim()]);
        }
        if (pairs.length) out.push({ sysName, mode, pairs });
      });
    });
    return out;
  });
}

const pages = [await mk('P1'), await mk('P2'), await mk('P3')];

// --- lobby
await pages[0].goto(T, { waitUntil: 'networkidle' });
await pages[0].getByRole('button', { name: /create room/i }).first().click();
await pages[0].waitForSelector('.modal');
await pages[0].getByLabel('Display name').fill('RIPLEY');
await pages[0].locator('.modal').getByRole('button', { name: /^create room$/i }).click();
await pages[0].waitForSelector('.code-chip');
const code = (await pages[0].locator('.code-chip .code').innerText()).trim();
console.log('room', code);
for (let i = 1; i < 3; i++) {
  await pages[i].goto(T, { waitUntil: 'networkidle' });
  await pages[i].getByRole('button', { name: /join with code/i }).first().click();
  await pages[i].waitForSelector('.modal');
  await pages[i].getByLabel('Display name').fill(['', 'DALLAS', 'KANE'][i]);
  await pages[i].getByLabel('Room code').fill(code);
  await pages[i].locator('.modal').getByRole('button', { name: /^join room$/i }).click();
  await pages[i].waitForSelector('.code-chip');
}
for (const p of pages) await p.getByRole('button', { name: /mark ready/i }).click();
await pages[0].waitForFunction(() => /START\s*ROUND/i.test(document.body.innerText), null, { timeout: 8000 });
await pages[0].locator('button', { hasText: /START\s*ROUND/i }).click();
for (const p of pages) await p.waitForSelector('.reading', { timeout: 20000 });
await shot(pages[0], '20-demo-live-start');
console.log('round live');

const man = await manual(pages[0]);
let gridDemoDone = false, anomalyShot = false, diagShot = false, stabShot = false;
const log = [];
const t0 = Date.now();

async function tryPurge(snaps) {
  for (const s of snaps) {
    const ghosted = s.personal.some((t) => /SIGNAL GHOST/.test(t));
    if (!ghosted) continue;
    for (const o of pages) {
      const act = o.locator('.action', { hasText: 'PURGE NOISE' });
      if (!(await act.count())) continue;
      const sel = act.locator('select');
      const optVal = await sel.locator('option', { hasText: s.name }).first().getAttribute('value').catch(() => null);
      if (!optVal) continue;
      await sel.selectOption(optVal);
      const btn = act.locator('button.fire');
      if (await btn.isEnabled().catch(() => false)) {
        await btn.click(); log.push(`t${Math.round((Date.now() - t0) / 1000)}s ${o._name} purged ghost on ${s.name}`);
        return true;
      }
    }
  }
  return false;
}

/* Merged seats show only the active tab's readings — cycle tabs like a
   player switching stations, pooling everything this device can see. */
async function fullSnap(p) {
  const s = await snap(p);
  const tabs = p.locator('.console-head .tab');
  const n = await tabs.count();
  if (n > 1) {
    const all = new Map(s.readings.map((r) => [r.k, r]));
    for (let i = 0; i < n; i++) {
      await tabs.nth(i).click();
      await p.waitForTimeout(120);
      const part = await p.evaluate(() => [...document.querySelectorAll('.reading')].map((e) => ({
        k: e.querySelector('.k')?.textContent.trim(), v: e.querySelector('.v')?.textContent.trim(),
        unv: e.classList.contains('unverified'), req: e.classList.contains('req'),
      })));
      for (const r of part) if (!all.has(r.k)) all.set(r.k, r);
    }
    s.readings = [...all.values()];
  }
  return s;
}

while (Date.now() - t0 < 210_000) {
  const snaps = [];
  for (const p of pages) snaps.push(await fullSnap(p));
  if (snaps[0].phase === 'RESULTS') break;

  if (!anomalyShot && snaps.some((s) => s.personal.length)) {
    const i = snaps.findIndex((s) => s.personal.length);
    await shot(pages[i], '21-demo-anomaly');
    anomalyShot = true;
    log.push(`t${Math.round((Date.now() - t0) / 1000)}s anomaly hit ${snaps[i].name}: ${snaps[i].personal.join(', ')}`);
  }
  await tryPurge(snaps);

  // pool verified evidence exactly like a crew calling readings over voice
  const evidence = {};
  for (const s of snaps) for (const r of s.readings) if (!r.req && !r.unv) evidence[r.k] = r.v;
  const reqs = {};
  for (const s of snaps) for (const r of s.readings) if (r.req) reqs[r.k] = r.v;
  if (!globalThis._dbg) { globalThis._dbg = 1; console.log('DBG evidence', JSON.stringify(evidence)); console.log('DBG cands', JSON.stringify(man.slice(0, 3))); }

  // diagnose: exactly one candidate consistent with everything reported
  for (const sys of snaps[0].systems.filter((x) => x.st === 'FAULT')) {
    const cands = man.filter((m) => m.sysName === sys.nm);
    const matches = cands.filter((c) => c.pairs.every(([k, v]) => evidence[k] !== undefined && evidence[k] === v));
    if (matches.length !== 1) continue;
    const mode = matches[0].mode;
    for (const p of pages) {
      const sSel = p.locator('.commit-panel select[aria-label="System"]');
      if (!(await sSel.count())) continue;
      const opts = await sSel.locator('option').allTextContents();
      if (!opts.includes(sys.nm)) continue;
      await sSel.selectOption({ label: sys.nm });
      const hSel = p.locator('.commit-panel select[aria-label="Hypothesis"]');
      await hSel.waitFor({ timeout: 3000 }).catch(() => {});
      const hOpts = await hSel.locator('option').allTextContents();
      const hit = hOpts.find((t) => t.startsWith(mode));
      if (!hit) continue;
      await hSel.selectOption({ label: hit });
      const btn = p.locator('.commit-panel button.commit');
      if (await btn.isEnabled().catch(() => false)) {
        await btn.click();
        log.push(`t${Math.round((Date.now() - t0) / 1000)}s ${p._name} diagnosed ${sys.nm} = ${mode}`);
        if (!diagShot) { await sleep(900); await shot(pages[0], '22-demo-diagnosed'); diagShot = true; }
      }
      break;
    }
  }

  // grid-load cross-player demo once everything is diagnosed
  if (!gridDemoDone && snaps[0].systems.every((x) => x.st !== 'FAULT')) {
    const eng = pages[0].locator('.action', { hasText: 'GRID LOAD' });
    if (await eng.count()) {
      await eng.locator('button.pos', { hasText: 'HIGH' }).click();
      await sleep(1400);
      await shot(pages[1], '23-demo-gridhigh-other');
      log.push(`t${Math.round((Date.now() - t0) / 1000)}s GRID LOAD HIGH set — other consoles react`);
      await eng.locator('button.pos', { hasText: 'NOMINAL' }).click();
      gridDemoDone = true;
    }
  }

  // repair from the controlling console using relayed values
  for (const s of snaps) {
    const p = pages[snaps.indexOf(s)];
    if (s.personal.some((t) => /CONTROL SWAP/.test(t))) continue; // don't touch swapped levers
    for (const rep of s.repairs) {
      const sysName = rep.nm.split('·')[0].trim();
      const card = p.locator('.action.repair', { hasText: sysName });
      let vals = {};
      for (const label of rep.params) {
        const key = Object.keys(reqs).find((k) => k.startsWith(sysName) && k.endsWith('· ' + label));
        if (key) vals[label] = reqs[key];
      }
      if (Object.keys(vals).length !== rep.params.length) continue;
      const wraps = card.locator('.ctl.col > div');
      const wn = await wraps.count();
      for (let wi = 0; wi < wn; wi++) {
        const w = wraps.nth(wi);
        const lab = (await w.locator('.param-label').textContent().catch(() => ''))?.trim();
        if (!lab || !vals[lab]) continue;
        const val = vals[lab];
        await w.locator('.lever button.pos').filter({ hasText: new RegExp(`^${val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first().click().catch(() => {});
      }
      const btn = card.locator('button.commit');
      if (await btn.isEnabled().catch(() => false)) {
        await btn.click();
        log.push(`t${Math.round((Date.now() - t0) / 1000)}s ${s.name} repaired ${sysName} (${Object.entries(vals).map(([k, v]) => `${k}=${v}`).join(' ')})`);
        await sleep(900);
        const after = await snap(p);
        const st = after.systems.find((x) => x.nm === sysName)?.st;
        if (st === 'STABILISED' && !stabShot) { await shot(pages[0], '24-demo-stabilised'); stabShot = true; }
      }
    }
  }
  await sleep(1200);
}

// --- results
await pages[0].waitForSelector('.result-hero', { timeout: 30000 });
await sleep(1200);
await shot(pages[0], '25-demo-results');
const res = await pages[0].evaluate(() => ({
  outcome: document.querySelector('.result-hero .o')?.textContent.trim(),
  reason: document.querySelector('.result-hero .muted')?.textContent.trim(),
  score: document.querySelector('.score-big')?.textContent.trim(),
  lines: [...document.querySelectorAll('.breakdown .bd-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
  systems: [...document.querySelectorAll('.res-sys .rs')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
  awards: [...document.querySelectorAll('.award')].map((a) => a.textContent.replace(/\s+/g, ' ').trim()),
  crew: [...document.querySelectorAll('.panel .breakdown .bd-row')].slice(-3).map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
  meta: document.querySelector('.res-sys')?.parentElement?.querySelector('.meta')?.textContent.trim(),
}));
console.log('--- TIMELINE ---'); console.log(log.join('\n'));
console.log('--- RESULTS ---'); console.log(JSON.stringify(res, null, 1));
await b.close();
