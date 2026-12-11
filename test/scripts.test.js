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
