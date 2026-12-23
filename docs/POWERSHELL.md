# Розгортання лише командами PowerShell

Для ноутбука без редакторів коду. Пояснення кожного кроку — у [DEPLOY.md](DEPLOY.md).

Відкрийте **PowerShell від імені адміністратора**: Пуск → наберіть `PowerShell` → правою кнопкою → «Запуск від імені адміністратора».
Команди копіюйте блоками й вставляйте правою кнопкою миші у вікно PowerShell.

## 1. Node.js

```powershell
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
```
**Закрийте PowerShell і відкрийте знову від імені адміністратора** (щоб з'явилась команда `node`), потім:
```powershell
node -v
```
Має бути `v24` або новіша. Якщо `winget` не знайдено — встановіть Node.js вручну з https://nodejs.org (кнопка LTS) і поверніться сюди.

## 2. Завантаження синхронізатора

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$dir = 'C:\ProcraftSync'
Invoke-WebRequest 'https://github.com/YuraKhalus/syncProcraft/releases/latest/download/procraft-sync.zip' -OutFile "$env:TEMP\procraft-sync.zip" -UseBasicParsing
Expand-Archive "$env:TEMP\procraft-sync.zip" -DestinationPath $dir -Force
cd $dir
npm.cmd ci --omit=dev
```
(`npm.cmd`, а не `npm` — так не заважає політика виконання скриптів Windows.)

## 3. config.json

```powershell
$dir = 'C:\ProcraftSync'
$t = [IO.File]::ReadAllText("$dir\config.example.json")
$t = $t.Replace('"enabled": false, "dailySummary"', '"enabled": true, "dailySummary"')
[IO.File]::WriteAllText("$dir\config.json", $t)
Select-String '"telegram"' "$dir\config.json"
```
Останній рядок має показати `"telegram": { "enabled": true, ...`.

## 4. .env (секрети)

**Варіант А — файл із флешки (простіше).** Розробник кладе на флешку свій `dev/.env` під іменем `procraft.env`. Замініть `E:` на літеру флешки:
```powershell
Copy-Item 'E:\procraft.env' 'C:\ProcraftSync\.env'
Remove-Item 'E:\procraft.env'
```

**Варіант Б — ввести вручну** (токен можна вставити правою кнопкою миші):
```powershell
$gh = Read-Host 'GITHUB_TOKEN'
$tg = Read-Host 'TELEGRAM_BOT_TOKEN'
$chat = Read-Host 'TELEGRAM_CHAT_ID (кілька через кому)'
[IO.File]::WriteAllText('C:\ProcraftSync\.env', "FB_PASSWORD=masterkey`nGITHUB_TOKEN=$gh`nTELEGRAM_BOT_TOKEN=$tg`nTELEGRAM_CHAT_ID=$chat`n")
```

Перевірити, що всі поля заповнені (значення приховано):
```powershell
Get-Content 'C:\ProcraftSync\.env' | ForEach-Object { $_ -replace '=(.{4}).+', '=$1***' }
```

## 5. Отримувачі сповіщень

Кожен власник відкриває в Telegram бота **@procraft_sync_bot** і натискає **Start**. Потім:
```powershell
cd C:\ProcraftSync
node src\index.js telegram-chats
```
Скопіюйте з першої колонки потрібні ID і запишіть усі разом через кому (разом із вашим):
```powershell
$ids = Read-Host 'ID через кому'
$e = [IO.File]::ReadAllText('C:\ProcraftSync\.env') -replace '(?m)^TELEGRAM_CHAT_ID=.*$', "TELEGRAM_CHAT_ID=$ids"
[IO.File]::WriteAllText('C:\ProcraftSync\.env', $e)
```

## 6. Перевірка і пробний запуск

```powershell
cd C:\ProcraftSync
node src\index.js check
```
Мають бути чотири ✔, у кожен чат прийде тестове повідомлення. Далі — пробний запуск без публікації і звіт в Excel:
```powershell
node src\index.js sync --dry-run
Start-Process 'C:\ProcraftSync\out\report.csv'
```
Якщо звіт правильний (і було повідомлення G4 про багато змінених цін):
```powershell
node src\index.js sync --approve
```

## 7. Автозапуск і живлення

```powershell
cd C:\ProcraftSync
powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1
Start-ScheduledTask -TaskName ProcraftSync
powercfg /change standby-timeout-ac 0
```
Через хвилину перевірте (`LastTaskResult` має бути `0`):
```powershell
Get-ScheduledTaskInfo -TaskName ProcraftSync | Select-Object LastRunTime, LastTaskResult, NextRunTime
```

## Корисне потім

Останні 30 рядків журналу:
```powershell
Get-Content (Get-ChildItem 'C:\ProcraftSync\logs\*.log' | Sort-Object LastWriteTime | Select-Object -Last 1) -Tail 30 -Encoding UTF8
```

Прийняти різкі зміни цін після повідомлення ⚠️ / ⛔ G4:
```powershell
cd C:\ProcraftSync
node src\index.js sync --dry-run
Start-Process 'C:\ProcraftSync\out\report.csv'
node src\index.js sync --approve
```

Оновити синхронізатор до нової версії (налаштування, секрети й `state` не чіпає):
```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$new = "$env:TEMP\procraft-new"
Invoke-WebRequest 'https://github.com/YuraKhalus/syncProcraft/releases/latest/download/procraft-sync.zip' -OutFile "$env:TEMP\procraft-sync.zip" -UseBasicParsing
Remove-Item $new -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive "$env:TEMP\procraft-sync.zip" -DestinationPath $new
Copy-Item "$new\src", "$new\scripts", "$new\docs" 'C:\ProcraftSync' -Recurse -Force
Copy-Item "$new\package.json", "$new\package-lock.json", "$new\config.example.json", "$new\README.md" 'C:\ProcraftSync' -Force
cd C:\ProcraftSync
npm.cmd ci --omit=dev
node src\index.js check
powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1
```
Останній рядок оновлює розклад, тому PowerShell має бути запущений **від імені адміністратора**.

Вимкнути автозапуск:
```powershell
cd C:\ProcraftSync
powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1 -Uninstall
```
