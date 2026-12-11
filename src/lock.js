// Не дати запуститись двом копіям одночасно. «Завислий» lock старший за 15 хв знімається.
import fs from 'node:fs';
import path from 'node:path';

const STALE_MS = 15 * 60_000;

/** @returns {() => void} функція звільнення */
export function acquireLock(cfg) {
  const p = path.join(cfg.resolve(cfg.paths.state), 'sync.lock');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (fs.existsSync(p) && Date.now() - fs.statSync(p).mtimeMs > STALE_MS) fs.rmSync(p);
  let fd;
  try {
    fd = fs.openSync(p, 'wx');
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`Синхронізація вже виконується (${p})`);
    throw e;
  }
  fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  fs.closeSync(fd);
  return () => fs.rmSync(p, { force: true });
}
