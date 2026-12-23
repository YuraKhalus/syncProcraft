import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Windows PowerShell 5.1 читає .ps1 без BOM як cp1251: кирилична «є» стає лапкою ” і ламає рядки.
test('PowerShell-скрипти збережені в UTF-8 з BOM', () => {
  for (const f of fs.readdirSync('scripts').filter((n) => n.endsWith('.ps1'))) {
    const head = fs.readFileSync(`scripts/${f}`).subarray(0, 3);
    assert.deepEqual([...head], [0xef, 0xbb, 0xbf], `${f} без BOM`);
  }
});

test('config.json і .env з BOM та CRLF (як їх зберігає Windows)', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const { loadConfig } = await import('../src/config.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcfg-'));
  fs.writeFileSync(path.join(dir, 'config.json'), '﻿{"feed":{"shopName":"X"}}\r\n');
  fs.writeFileSync(path.join(dir, '.env'), '﻿PCFG_TEST_A=abc\r\nPCFG_TEST_B=t1 \r\n');
  const cfg = loadConfig(path.join(dir, 'config.json'));
  assert.equal(cfg.feed.shopName, 'X');
  assert.equal(process.env.PCFG_TEST_A, 'abc');
  assert.equal(process.env.PCFG_TEST_B, 't1');
});

test('зайнятий файл звіту (EBUSY) не зупиняє запис — пишеться копія з часом', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const { writeSafe } = await import('../src/report.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbusy-'));
  const file = path.join(dir, 'report.csv');
  assert.equal(writeSafe(file, 'a'), file);
  // Імітуємо блокування Excel: перший запис кидає EBUSY.
  const orig = fs.writeFileSync;
  let first = true;
  fs.writeFileSync = (f, c) => {
    if (first) { first = false; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }
    return orig(f, c);
  };
  const warns = [];
  try {
    const alt = writeSafe(file, 'b', (_l, m) => warns.push(m));
    assert.match(path.basename(alt), /^report-\d{6}\.csv$/);
    assert.equal(fs.readFileSync(alt, 'utf8'), 'b');
    assert.equal(warns.length, 1);
  } finally {
    fs.writeFileSync = orig;
  }
});
