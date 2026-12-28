# Оновлення синхронізатора на ноутбуці магазину

Час: ~10 хв. Потрібні: інтернет і права адміністратора Windows.
Налаштування (`config.json`), секрети (`.env`) і пам'ять синхронізатора (`state`) зберігаються.

Команди копіюйте блоками й вставляйте правою кнопкою миші. Переходьте до наступного кроку, коли попередній завершився без червоного тексту.

## Крок 1. PowerShell від імені адміністратора

Пуск → наберіть `PowerShell` → правою кнопкою → **«Запуск від імені адміністратора»** → «Так».
Закрийте Excel, якщо в ньому відкритий звіт синхронізатора.

## Крок 2. Зупинити автозапуск і зробити копію

```powershell
Disable-ScheduledTask -TaskName ProcraftSync
Remove-Item 'C:\ProcraftSync-backup' -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item 'C:\ProcraftSync' 'C:\ProcraftSync-backup' -Recurse
```

## Крок 3. Завантажити нову версію

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$zip = "$env:TEMP\procraft-sync.zip"
$new = "$env:TEMP\procraft-new"
Remove-Item $zip, $new -Recurse -Force -ErrorAction SilentlyContinue
Invoke-WebRequest 'https://github.com/YuraKhalus/syncProcraft/releases/latest/download/procraft-sync.zip' -OutFile $zip -UseBasicParsing
Expand-Archive $zip -DestinationPath $new
Get-ChildItem $new
```
Має з'явитись список, у якому є `src`, `scripts` і `package.json`. Якщо списку немає — перевірте інтернет і повторіть цей крок.

## Крок 4. Встановити

```powershell
Copy-Item "$new\src", "$new\scripts", "$new\docs" 'C:\ProcraftSync' -Recurse -Force
Copy-Item "$new\package.json", "$new\package-lock.json", "$new\config.example.json", "$new\README.md" 'C:\ProcraftSync' -Force
cd C:\ProcraftSync
npm.cmd ci --omit=dev
```

## Крок 5. Додати власника в Telegram

1. Власник відкриває в Telegram бота **@procraft_sync_bot** і натискає **Start**. Без цього бот не може йому писати.
2. Протягом доби після цього виконайте:
   ```powershell
   node src\index.js telegram-chats
   ```
   Ліворуч від імені власника буде його ID (число).
3. Виконайте блок і введіть це число, коли запитає:
   ```powershell
   $id = (Read-Host 'ID власника').Trim()
   $e = [IO.File]::ReadAllText('C:\ProcraftSync\.env') -replace '(?m)^(TELEGRAM_CHAT_ID=[^\r\n]*)', "`$1,$id"
   [IO.File]::WriteAllText('C:\ProcraftSync\.env', $e)
   Select-String '^TELEGRAM_CHAT_ID' 'C:\ProcraftSync\.env'
   ```
   Останній рядок покаже всіх отримувачів через кому. Наявні отримувачі лишаються.

Щоб додати ще когось пізніше, повторіть лише цей крок (спершу `cd C:\ProcraftSync`).

## Крок 6. Перевірити

```powershell
node src\index.js check
```
Має бути чотири ✔, а біля Telegram — «надіслано в 2 чат(и)». Тестове повідомлення прийде і вам, і власнику.

```powershell
node src\index.js sync
```
Перший рядок показує версію. Наприкінці має бути «Опубліковано» або «Фід не змінився». Обидва варіанти нормальні.

## Крок 7. Увімкнути автозапуск

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1
Start-ScheduledTask -TaskName ProcraftSync
Start-Sleep 60
Get-ScheduledTaskInfo -TaskName ProcraftSync | Select-Object LastRunTime, LastTaskResult, NextRunTime
```
Перша команда має написати «кожні 15 хв», а `LastTaskResult` має бути `0`.
**Не пропускайте цей крок:** у кроці 2 автозапуск вимкнено, і без кроку 7 синхронізація не працюватиме.

## Якщо щось пішло не так

Повернути попередню версію (отримувача, доданого в кроці 5, доведеться додати знову):
```powershell
cd C:\
Remove-Item 'C:\ProcraftSync' -Recurse -Force
Copy-Item 'C:\ProcraftSync-backup' 'C:\ProcraftSync' -Recurse
Enable-ScheduledTask -TaskName ProcraftSync
```
