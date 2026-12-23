# Procraft Sync

Автоматична синхронізація **цін і наявності** з УкрСкладу на сайт procraftshop.com.

```
УкрСклад (Firebird, лише читання) → синхронізатор на ПК магазину → feed.xml у GitHub → сайт забирає кожні 3 год
```

- Бере з УкрСкладу «Код», «Розд. ціну», «Акція ціну» та кількість (з урахуванням не проведених продажів каси).
- Оновлює на сайті **лише товари, які там уже є**: нові не створює, якщо їх явно не схвалено.
- Товар з ціною 0 в УкрСкладі вважається знятим з продажу й не синхронізується.
- Перед кожною публікацією перевіряє дані. Якщо щось підозріле, не публікує і пише в Telegram.

Повне технічне завдання: [docs/TZ.md](docs/TZ.md).

## Встановлення на ПК магазину

Покрокова інструкція для магазину: [docs/DEPLOY.md](docs/DEPLOY.md). Коротко:


1. Встановіть **Node.js 24 LTS** з nodejs.org.
2. Скопіюйте папку проєкту в `C:\ProcraftSync` (без `node_modules`, `dev/fbdata`) і виконайте в ній:
   ```
   npm ci --omit=dev
   ```
3. Скопіюйте `config.example.json` → `config.json`, `.env.example` → `.env` і заповніть:
   - `.env`: `FB_PASSWORD`, `GITHUB_TOKEN`, за потреби `TELEGRAM_BOT_TOKEN` і `TELEGRAM_CHAT_ID`;
   - `config.json`: `github.owner`, `site.skuSource.url` (Google-фід сайту), `telegram.enabled`.
4. Перевірте з'єднання:
   ```
   node src\index.js check
   ```
5. Пробний запуск без публікації:
   ```
   node src\index.js sync --dry-run
   ```
   Відкрийте `out\report.csv` в Excel: це список того, що зміниться на сайті.
6. Зареєструйте автозапуск. Відкрийте PowerShell **від імені адміністратора**:
   ```
   powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1
   ```
7. На сайті: «Імпорт товарів» → «Імпорт за посиланням» → посилання з `check` (raw.githubusercontent.com/…/feed.xml) → «Автооновлення: кожні 3 години».

## Перший запуск

Перший запуск свідомо блокується правилом **G4**, бо зараз ціни на сайті змінюються у більш ніж 30 % товарів.

1. `node src\index.js sync --dry-run` формує звіт `out\report.csv`.
2. Магазин переглядає звіт: колонки «site_price → new_price», «site_stock → new_stock».
3. Якщо все правильно: `node src\index.js sync --approve`.

Далі синхронізатор працює сам. `--approve` потрібен лише тоді, коли спрацювало G3 або G4.

## Команди

| Команда | Що робить |
|---|---|
| `sync` | повний цикл: читання → фід → перевірки → публікація |
| `sync --dry-run` | лише сформувати `out/feed.xml` і звіти, нічого не публікувати й не змінювати стан |
| `sync --approve` | прийняти різкі зміни цін (зняти G3 і G4) після перегляду звіту |
| `sync --no-upload` | як sync, але без публікації |
| `sync --only 030214,DT1800` | тестова публікація лише вказаних товарів; G2/G4 не перевіряються, стан не змінюється |
| `check` | перевірити Firebird, каталог сайту, GitHub, Telegram |
| `candidates` | `out/new-candidates.csv`: товари УкрСкладу, яких немає на сайті |
| `telegram-chats` | ID чатів, які писали боту (для `TELEGRAM_CHAT_ID`, кілька через кому) |
| `approve-new 030401 …` | схвалити нові товари для створення на сайті (потрібно `newProducts.enabled: true`) |

Коди виходу: `0` — успіх, `1` — помилка, `2` — публікацію відмінено захисним правилом.

## Звіти (`out/`)

| Файл | Зміст |
|---|---|
| `feed.xml` | фід, який буде (або був) опублікований |
| `report.csv` | що зміниться на сайті: ціна, наявність, акції, утримані позиції |
| `assortment.csv` | статус кожного SKU з обох джерел (синхронізується / ціна 0 / немає в УкрСкладі / можна додати / …) |
| `new-candidates.csv` | кандидати на додавання на сайт |

Журнал: `logs/sync-YYYY-MM.log`, зберігається 90 днів.

## Налаштування (`config.json`)

| Ключ | За замовчуванням | Значення |
|---|---|---|
| `feed.stockMode` | `quantity+status` | `quantity+status` / `quantity` / `status`: що передавати про наявність |
| `feed.promoMode` | `auto` | `auto`: акції з «Акція ціни» та при зниженні ціни; `off`: стару ціну не передавати |
| `feed.promo.minDropPct` | `5` | мінімальне зниження (%), яке стає акцією |
| `telegram.notifyOnPublish` | `true` | повідомлення після кожної публікації: скільки цін ↑↓, що з'явилось / закінчилось |
| `newProducts.enabled` | `false` | дозволити створення схвалених нових товарів |
| `newProducts.maxPerRun` | `30` | G6: максимум нових за один запуск |
| `missingInUkrsklad.mode` | `report` | `report`: лише звіт; `out_of_stock`: ставити «немає в наявності» |
| `preorder.enabled` | `false` | товари, що є і в УкрСкладі, і на сайті, з **ціною 0 або залишком 0** → «Передзамовлення»; ціну й кількість не передаємо. **Сайт поки ігнорує цей статус** — не вмикати, доки розробники не додадуть підтримку |
| `onlineSales.enabled` | `true` | товар розкупили на сайті, а в УкрСкладі не провели → передавати 0, доки залишок не зміниться |
| `onlineSales.maxPerRun` | `20` | G7: відмінити, якщо за один запуск таких товарів більше |
| `guards.maxItemPriceChange` | `0.5` | G3: утримати ціну, якщо вона змінилась більш ніж на 50 % |
| `guards.maxChangedShare` | `0.3` | G4: відмінити, якщо змінились ціни більш ніж у 30 % товарів |
| `guards.minOffersRatio` | `0.8` | G2: відмінити, якщо товарів у фіді менше 80 % від минулого разу |
| `guards.minSiteSkuRatio` | `0.5` | G1: відмінити, якщо каталог сайту зменшився більш ніж удвічі |

## Безпека

- До бази лише SELECT у read-only транзакції. Firebird сам відхилить будь-яку спробу запису.
- Закупівельна ціна та інші поля УкрСкладу не вибираються.
- Секрети лише в `.env` на ПК магазину. Токен GitHub має право запису тільки в репозиторій фіду.
- Публічний фід містить лише SKU, ціну, стару ціну, кількість і наявність.

## Розробка

Локальна копія бази в Docker (Firebird 3.0, порт 3053):

```
cd dev && docker compose up -d
docker exec procraft-fb /opt/firebird/bin/gbak -c -user SYSDBA -password masterkey /backup/sklad_backup.fbk /var/lib/firebird/data/sklad.fdb
cd .. && printf 'FB_PASSWORD=masterkey\n' > dev/.env
node src/index.js sync --dry-run --config dev/config.json
npm test
```

`dev/isql.sh < query.sql` виконує SQL у копії бази.

**Мапінг тегів YML** перевірено тестовими імпортами (`scripts/tag-probe.js`, результати в коментарі `src/feed/yml.js`). Сайт читає `vendorCode`/`offer id`, `price`, `oldprice`, `stock_quantity`; наявність рахує із залишку. `<availability>preorder` сайт ігнорує, тому `preorder.enabled` поки не має ефекту.
