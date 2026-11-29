# フクエス着信連携（W方式）のセットアップ（第2055便）。1_setup.bat から動く
$ErrorActionPreference = 'Stop'

$Dir       = Join-Path $env:LOCALAPPDATA 'FukuesCTI'
$TokenFile = Join-Path $Dir 'token.dat'
$LogFile   = Join-Path $Dir 'log.txt'
$ApiBase   = 'https://fukues.com/api/cti'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.KnownNotificationBindings, Windows.UI.Notifications, ContentType = WindowsRuntime]
$script:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [Type]$t) { $task = $script:asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }

function Get-NotificationAccess {
  $listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
  $access = Await ($listener.RequestAccessAsync()) ([Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus])
  return @{ listener = $listener; access = "$access" }
}

function Test-PhoneLinkRunning {
  return [bool](Get-Process -Name 'PhoneExperienceHost' -ErrorAction SilentlyContinue)
}

function Invoke-Cti([string]$path, [string]$token, $bodyObj) {
  $json = $bodyObj | ConvertTo-Json -Compress
  return Invoke-RestMethod -Method Post -Uri ($ApiBase + $path) -TimeoutSec 8 `
    -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json; charset=utf-8' `
    -Body ([Text.Encoding]::UTF8.GetBytes($json))
}

function Say([string]$m, [string]$c = 'White') { Write-Host $m -ForegroundColor $c }
function Fail([string]$m) { Say ''; Say $m 'Red'; Say ''; Read-Host 'Enter で閉じます' | Out-Null; exit 1 }

Say '=== フクエス着信連携（受付の PC × iPhone）のセットアップ ===' 'Cyan'
Say ''

# 1. スマートフォン連携
$pkg = Get-AppxPackage -Name 'Microsoft.YourPhone' -ErrorAction SilentlyContinue
if (-not $pkg) { Fail '「スマートフォン連携」が入っていません。Microsoft Store から入れて、iPhone とつないでから、もう一度このセットアップを開いてください。' }
if (Test-PhoneLinkRunning) { Say '[OK] スマートフォン連携が動いています' 'Green' }
else { Say '[!] スマートフォン連携が動いていないようです。セットアップのあとで開いて、iPhone とつながっているか確かめてください' 'Yellow' }

# 2. 通知を読む許可
$a = Get-NotificationAccess
if ($a.access -ne 'Allowed') { Fail "通知を読む許可が出ていません（$($a.access)）。Windows の 設定 → プライバシーとセキュリティ → 通知 で、アプリが通知にアクセスすることを許可してから、もう一度開いてください。" }
Say '[OK] 通知を読む許可があります' 'Green'

# 3. トークン
Say ''
Say '運営から受け取った「トークン」を貼り付けて Enter を押してください（画面には出ません。貼り付けは右クリック）'
$sec = Read-Host 'トークン' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $token = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if (-not $token) { Fail 'トークンが空でした。もう一度やり直してください。' }
try { $r = Invoke-Cti '/ping' $token @{ appVersion = 'win-setup'; model = '受付PC（スマートフォン連携）' } }
catch {
  $code = $null; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
  if ($code -eq 401) { Fail 'トークンが違うか、運営で止まっています。運営にご連絡ください。' }
  Fail "フクエスにつながりませんでした（$($_.Exception.Message)）。インターネットにつながっているか確かめてください。"
}
Say "[OK] フクエスにつながりました（端末の名前: $($r.name)）" 'Green'

# 4. ファイルを置く
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*FukuesCTI*bridge.ps1*' } |
  ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Start-Sleep -Milliseconds 500
Copy-Item -Force (Join-Path $PSScriptRoot 'bridge.ps1') (Join-Path $Dir 'bridge.ps1')
Copy-Item -Force (Join-Path $PSScriptRoot 'launch.vbs') (Join-Path $Dir 'launch.vbs')
($sec | ConvertFrom-SecureString) | Set-Content -Path $TokenFile -Encoding ASCII
Say '[OK] この PC に置きました' 'Green'

# 5. 自動で動くようにする（ログオン時＋15分ごとに起こす。動いていれば何もしない）
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"' + (Join-Path $Dir 'launch.vbs') + '"')
$t1 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 3650)
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
$pr = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
try {
  Register-ScheduledTask -TaskName 'FukuesCTI' -Action $action -Trigger @($t1, $t2) -Settings $set -Principal $pr -Description 'フクエス着信連携（iPhone の着信をフクエスCRMへ）' -Force | Out-Null
} catch { Fail "自動で動く設定を作れませんでした（$($_.Exception.Message)）。運営にご連絡ください。" }
Start-ScheduledTask -TaskName 'FukuesCTI'
Say '[OK] 自動で動くようにしました（PC を起動すると、自動で動き出します）' 'Green'

Say ''
Say 'セットアップが終わりました。' 'Cyan'
Say '確かめ方: フクエスCRM を開いたまま、別の電話から受付の iPhone にかけてください。数秒で着信の窓が出れば完了です。'
Say ''
Read-Host 'Enter で閉じます' | Out-Null
