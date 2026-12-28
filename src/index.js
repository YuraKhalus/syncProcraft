#!/usr/bin/env node
// Синхронізатор УкрСклад → procraftshop.com.
// Команди:
//   sync [--dry-run] [--approve] [--no-upload]   основний цикл
//   sync --only <sku,sku>                         тестова публікація лише вказаних товарів (стан не змінюється)
//   check                                         перевірити конфіг і всі з'єднання
//   candidates                                    список товарів УкрСкладу, яких немає на сайті
//   approve-new <sku...>                          схвалити нові товари для створення на сайті
//   telegram-chats                                ID чатів, які писали боту (для TELEGRAM_CHAT_ID)
// Загальний параметр: --config <шлях до config.json> (за замовчуванням ./config.json)
// Коди виходу: 0 — успіх, 1 — помилка, 2 — публікацію відмінено захисним правилом.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, validate } from './config.js';
import { readItems, ping } from './ukrsklad.js';
import { loadSiteCatalog } from './siteCatalog.js';
import { buildOffers } from './transform.js';
import { checkFeed } from './guards.js';
import { buildYml, validateYml, contentHash } from './feed/yml.js';
import { writeReports, writeSafe } from './report.js';
import { loadState, saveState, loadMeta, saveMeta, loadApproved, saveApproved } from './state.js';
import { publish, checkAccess, rawUrl } from './publish/github.js';
import { notify, checkBot, chatIds, recentChats } from './notify/telegram.js';
import { createLogger } from './log.js';
import { acquireLock } from './lock.js';
import { describeChanges, publishMessage, soldOnlineMessage } from './changes.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const RUN_TIMEOUT_MS = 5 * 60_000;

function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const flags = new Set();
  const positional = [];
  let config = 'config.json';
  let only = null;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--config') config = rest[++i];
    else if (rest[i] === '--only') only = new Set((rest[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    else if (rest[i].startsWith('--')) flags.add(rest[i].slice(2));
    else positional.push(rest[i]);
  }
  return { command, flags, positional, config, only };
}

const today = () => new Date().toISOString().slice(0, 10);

/** Те саме повідомлення не повторювати частіше, ніж раз на 6 год (запуски щочверть години). */
async function notifyOnce(cfg, meta, key, text, log) {
  const last = meta.sent?.[key];
  if (last?.text === text && Date.now() - last.at < 6 * 3_600_000) return;
  if (await notify(cfg, text, log)) meta.sent = { ...meta.sent, [key]: { text, at: Date.now() } };
}

/** Зібрати все спільне для sync / candidates: дані, пропозиції, звіти. */
async function prepare(cfg, log, { approve }) {
  const items = await readItems(cfg.firebird);
  log('info', `УкрСклад: прочитано ${items.length} товарів`);
  const site = await loadSiteCatalog(cfg, log);
  log('info', `Сайт: ${site.products.size} товарів (джерело: ${site.source}, ${site.fetchedAt})`);
  const prev = loadState(cfg);
  const approved = loadApproved(cfg);
  const result = buildOffers({ items, site: site.products, prev, approved, cfg, approve, siteLive: site.source === 'url' });
  const reports = writeReports(cfg, result.rows, log);
  return { site, prev, approved, ...result, reports };
}

async function cmdSync(cfg, log, flags, only) {
  log('info', `Procraft sync v${VERSION}`);
  const dryRun = flags.has('dry-run');
  const noUpload = dryRun || flags.has('no-upload');
  const approve = flags.has('approve');
  const meta = loadMeta(cfg);
  let release;
  try {
    release = acquireLock(cfg);
  } catch (e) {
    log('warn', e.message); // інша копія ще працює — це не помилка, просто пропускаємо запуск
    return 0;
  }
  let exitCode = 0;
  try {
    const p = await prepare(cfg, log, { approve });
    let { offers, holds } = p;
    const { warnings, reports, soldOnline } = p;
    let guardCfg = cfg;
    if (only) {
      // Тестовий режим: лише вибрані SKU. G2/G4 тут не мають сенсу (фід навмисно крихітний),
      // а стан не зберігаємо, щоб наступний повний запуск порівнювався з останньою повною публікацією.
      const rowBySku = new Map(p.rows.map((r) => [r.sku, r]));
      for (const sku of only) {
        const r = rowBySku.get(sku);
        if (!r) throw new Error(`--only: ${sku} немає в УкрСкладі`);
        if (!r.offer) throw new Error(`--only: ${sku} не потрапляє у фід (статус «${r.status}» ${r.note ?? ''})`);
      }
      offers = offers.filter((o) => only.has(o.sku));
      holds = holds.filter((h) => only.has(h.sku));
      guardCfg = { ...cfg, guards: { ...cfg.guards, minOffersRatio: 0, maxChangedShare: 1 } };
      for (const o of offers) {
        const r = rowBySku.get(o.sku);
        log('info', `--only ${o.sku} «${r.name}»: сайт ${JSON.stringify(p.site.products.get(o.sku))} → фід ${JSON.stringify(o)}`);
      }
    }
    log('info', `Статуси: ${JSON.stringify(reports.counts)}`);
    for (const w of warnings) log('warn', w);
    for (const h of holds) log('warn', `Утримано ціну ${h.sku}: ${h.from} → ${h.to} (${h.changePct} %)`);
    for (const s of soldOnline) log('warn', `Продано онлайн, не проведено в УкрСкладі: ${s.sku} (там ${s.qty} шт., з ${s.since})`);

    const { abort, stats } = checkFeed({
      siteCount: p.site.products.size, prev: p.prev, offers, site: p.site.products, approved: p.approved, cfg: guardCfg, approve,
      soldOnlineNew: soldOnline.filter((s) => s.isNew).length,
    });
    const xml = buildYml(offers, cfg.feed);
    abort.push(...validateYml(xml, offers.length).map((e) => `G5: ${e}`));
    const feedPath = writeSafe(path.join(cfg.resolve(cfg.paths.out), 'feed.xml'), xml, log);
    const promos = offers.filter((o) => o.oldPrice > 0).length;
    const preorders = offers.filter((o) => o.availability === 'preorder').length;
    const summary =
      `товарів у фіді: ${offers.length}, змінених цін: ${stats.priceChanged}, утримано: ${holds.length}, ` +
      `акцій: ${promos}, передзамовлень: ${preorders}, нових: ${stats.newCount}, продано онлайн: ${soldOnline.length}`;
    log('info', `Фід: ${feedPath} (${summary})`);
    log('info', `Звіт змін: ${reports.report}`);

    if (abort.length) {
      for (const a of abort) log('error', a);
      if (!dryRun) {
        await notifyOnce(cfg, meta, 'fail', `⛔ Procraft sync: публікацію ВІДМІНЕНО\n${abort.join('\n')}`, log);
        meta.lastRunFailed = true;
      }
      return 2;
    }

    if (noUpload) {
      log('info', dryRun ? 'Dry-run: нічого не публікувалось і стан не змінювався' : '--no-upload: фід не опубліковано');
      return 0;
    }

    const res = await publish(cfg.github, cfg.secrets.githubToken, xml, `feed: ${summary}`, contentHash);
    log('info', res.changed ? `Опубліковано: ${res.commitUrl ?? rawUrl(cfg.github)}` : 'Фід не змінився — публікація не потрібна');
    if (only) {
      log('warn', `Тестова публікація (${offers.length} тов.): стан не збережено. Фід: ${rawUrl(cfg.github)}`);
      return 0;
    }

    saveState(cfg, {
      publishedAt: new Date().toISOString(),
      hash: contentHash(xml),
      offerCount: offers.length,
      siteSkuCount: p.site.products.size,
      items: p.nextItems,
    });
    if (p.approvedDone.length) {
      const left = new Set([...p.approved].filter((s) => !p.approvedDone.includes(s)));
      saveApproved(cfg, left);
      log('info', `Вже на сайті, прибрано зі схвалених: ${p.approvedDone.join(', ')}`);
    }

    let notifiedPublish = false;
    if (res.changed && cfg.telegram.notifyOnPublish) {
      const names = new Map(p.rows.map((r) => [r.sku, r.name]));
      const ch = describeChanges(p.prev?.items, offers, names);
      if (!p.prev || ch.lines.length) notifiedPublish = (await notify(cfg, publishMessage(ch, summary, !p.prev), log)) > 0;
    }
    // Одразу про кожен новий такий товар і нагадування раз на день, доки не проведуть
    if (soldOnline.length && (soldOnline.some((s) => s.isNew) || meta.lastSoldOnlineDate !== today())) {
      if (await notify(cfg, soldOnlineMessage(soldOnline), log)) meta.lastSoldOnlineDate = today();
    }
    if (holds.length) {
      await notifyOnce(cfg, meta, 'holds', `⚠️ Procraft sync: утримано ${holds.length} цін (зміна > ${cfg.guards.maxItemPriceChange * 100} %)\n` +
        holds.slice(0, 20).map((h) => `${h.sku}: ${h.from} → ${h.to}`).join('\n') +
        '\nПеревірте та за потреби запустіть sync --approve', log);
    }
    if (meta.lastRunFailed) await notify(cfg, `✅ Procraft sync відновився: ${summary}`, log);
    if (cfg.telegram.dailySummary && meta.lastSummaryDate !== today() && notifiedPublish) meta.lastSummaryDate = today();
    if (cfg.telegram.dailySummary && meta.lastSummaryDate !== today()) {
      const missing = reports.counts.missing_in_ukrsklad ?? 0;
      await notify(cfg, `✅ Procraft sync працює. ${summary}` +
        (missing ? `\nНа сайті ${missing} товарів, яких немає в УкрСкладі (out/assortment.csv)` : ''), log);
      meta.lastSummaryDate = today();
    }
    meta.lastRunFailed = false;
    if (meta.sent) delete meta.sent.fail;
  } catch (e) {
    log('error', e.stack ?? String(e));
    if (!dryRun) {
      await notifyOnce(cfg, meta, 'fail', `❌ Procraft sync: помилка\n${e.message}`, log);
      meta.lastRunFailed = true;
    }
    exitCode = 1;
  } finally {
    release();
    if (!dryRun) saveMeta(cfg, meta);
  }
  return exitCode;
}

async function cmdCheck(cfg, log) {
  let ok = true;
  const step = async (name, fn) => {
    try {
      log('info', `✔ ${name}: ${await fn()}`);
    } catch (e) {
      ok = false;
      log('error', `✘ ${name}: ${e.message}`);
    }
  };
  await step('Firebird', async () => {
    const r = await ping(cfg.firebird);
    return `версія ${r.version}, товарів ${r.products}`;
  });
  await step('Каталог сайту', async () => {
    const c = await loadSiteCatalog(cfg, log);
    return `${c.products.size} товарів (джерело: ${c.source})`;
  });
  if (cfg.github.owner && cfg.secrets.githubToken) {
    await step('GitHub', async () => {
      const r = await checkAccess(cfg.github, cfg.secrets.githubToken);
      if (!r.canPush) throw new Error('токен не має права запису в репозиторій');
      return `${cfg.github.owner}/${cfg.github.repo} (${r.private ? 'приватний!' : 'публічний'}), фід: ${rawUrl(cfg.github)}`;
    });
  } else log('warn', '– GitHub: не налаштовано');
  if (cfg.telegram.enabled) {
    await step('Telegram', async () => {
      const bot = await checkBot(cfg);
      let sendErr = '';
      const total = chatIds(cfg).length;
      const sent = await notify(cfg, '🔧 Procraft sync: тестове повідомлення від команди check', (_l, m) => { sendErr = m; log('warn', m); });
      if (sent < total) throw new Error(`бот @${bot}: доставлено ${sent} з ${total} чатів. ${sendErr} (перевірте TELEGRAM_CHAT_ID і що отримувач написав боту /start)`);
      return `бот @${bot}, тестове повідомлення надіслано в ${sent} чат(и)`;
    });
  }
  else log('warn', '– Telegram: вимкнено');
  return ok ? 0 : 1;
}

async function cmdCandidates(cfg, log) {
  const p = await prepare(cfg, log, { approve: false });
  log('info', `Кандидатів: ${p.reports.counts.candidate ?? 0}, схвалено й очікують: ${p.reports.counts.new ?? 0}`);
  log('info', `Список: ${p.reports.candidates}`);
  if (!cfg.newProducts.enabled) log('warn', 'newProducts.enabled = false — схвалені товари не потраплять у фід');
  return 0;
}

async function cmdApproveNew(cfg, log, skus) {
  if (!skus.length) throw new Error('Вкажіть SKU: approve-new 030401 030402');
  const p = await prepare(cfg, log, { approve: false });
  const byStatus = new Map(p.rows.map((r) => [r.sku, r]));
  const approved = loadApproved(cfg);
  let added = 0;
  for (const sku of skus) {
    const r = byStatus.get(sku);
    if (!r) log('error', `${sku}: немає в УкрСкладі`);
    else if (r.status === 'candidate' || r.status === 'new') { approved.add(sku); added++; log('info', `${sku}: схвалено (${r.name}, ${r.skladPrice} грн)`); }
    else log('error', `${sku}: не можна схвалити — статус «${r.status}» ${r.note}`);
  }
  saveApproved(cfg, approved);
  if (!cfg.newProducts.enabled) log('warn', 'newProducts.enabled = false — увімкніть, щоб товари потрапили у фід');
  return added === skus.length ? 0 : 1;
}

async function cmdTelegramChats(cfg, log) {
  if (!cfg.secrets.telegramToken) throw new Error('TELEGRAM_BOT_TOKEN не задано в .env');
  const chats = await recentChats(cfg);
  const known = new Set(chatIds(cfg));
  if (!chats.length) log('warn', 'Нікого не знайдено. Попросіть отримувача написати боту /start (або додайте бота в групу й напишіть там) і повторіть протягом доби.');
  for (const c of chats) log('info', `${c.id}\t${c.type}\t${c.name}${known.has(c.id) ? '\t(вже в TELEGRAM_CHAT_ID)' : ''}`);
  log('info', 'Додайте потрібні ID у .env через кому: TELEGRAM_CHAT_ID=111,222,-100333');
  return 0;
}

const HELP = `Використання: node src/index.js <команда> [--config config.json]
  sync [--dry-run] [--approve] [--no-upload] [--only <sku,sku>]
  check
  candidates
  approve-new <sku...>
  telegram-chats`;

async function main() {
  const { command, flags, positional, config, only } = parseArgs(process.argv.slice(2));
  if (command === 'help' || flags.has('help')) {
    console.log(HELP);
    return 0;
  }
  const cfg = loadConfig(config);
  const errors = validate(cfg, { needPublish: command === 'sync' && !flags.has('dry-run') && !flags.has('no-upload') });
  if (errors.length) {
    console.error(`Помилки конфігурації (${path.resolve(config)}):\n- ${errors.join('\n- ')}`);
    return 1;
  }
  const log = createLogger(cfg);
  switch (command) {
    case 'sync': return cmdSync(cfg, log, flags, only);
    case 'check': return cmdCheck(cfg, log);
    case 'candidates': return cmdCandidates(cfg, log);
    case 'approve-new': return cmdApproveNew(cfg, log, positional);
    case 'telegram-chats': return cmdTelegramChats(cfg, log);
    default:
      console.error(HELP);
      return 1;
  }
}

setTimeout(() => {
  console.error(`Перевищено час виконання ${RUN_TIMEOUT_MS / 60000} хв`);
  process.exit(1);
}, RUN_TIMEOUT_MS).unref();

main().then((code) => { process.exitCode = code; }, (e) => {
  console.error(e.stack ?? e);
  process.exitCode = 1;
});
