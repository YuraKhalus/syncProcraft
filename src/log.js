// Журнал: консоль + logs/sync-YYYY-MM.log. Файли старші за 90 днів видаляються.
import fs from 'node:fs';
import path from 'node:path';

const KEEP_DAYS = 90;

export function createLogger(cfg) {
  const dir = cfg.resolve(cfg.paths.logs);
  fs.mkdirSync(dir, { recursive: true });
  const now = new Date();
  const file = path.join(dir, `sync-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}.log`);

  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (f.startsWith('sync-') && Date.now() - fs.statSync(p).mtimeMs > KEEP_DAYS * 86_400_000) fs.rmSync(p);
  }

  /** @param {'info'|'warn'|'error'} level @param {string} msg */
  return function log(level, msg) {
    const line = `${new Date().toISOString()} [${level}] ${msg}`;
    (level === 'error' ? console.error : console.log)(line);
    fs.appendFileSync(file, line + '\n');
  };
}
