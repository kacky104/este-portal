# フクエス着信連携（W方式）— 受付の Windows PC で動く常駐スクリプト（第2055便・2026-11-29）
#   iPhone の着信を Windows の「スマートフォン連携」の通知から読み、番号をフクエスCRM（POST /api/cti/call）へ送る。
#   ・セットアップ（1_setup.bat）が %LOCALAPPDATA%\FukuesCTI に置き、ログオン時と15分ごとにタスク スケジューラから起こす
#   ・同時に2つは動かない（Mutex）。止まっても15分以内に起こし直される
#   ・10分ごとに /api/cti/ping（CRM と /admin の「動いています」）。スマートフォン連携が動いていないときは送らない＝「止まっているかも」と出る
#   ・トークンは token.dat（この PC のこのユーザーだけが読める形・DPAPI）
$ErrorActionPreference = 'Stop'
$Version = '1.0.2'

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
  # ★ 返事は UTF-8 で読む（Invoke-RestMethod のままだと日本語の名前が文字化けした）
  $resp = Invoke-WebRequest -UseBasicParsing -Method Post -Uri ($ApiBase + $path) -TimeoutSec 8 `
    -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json; charset=utf-8' `
    -Body ([Text.Encoding]::UTF8.GetBytes($json))
  $text = [Text.Encoding]::UTF8.GetString($resp.RawContentStream.ToArray())
  if (-not $text) { return $null }
  return ($text | ConvertFrom-Json)
}

function Log([string]$m) {
  try {
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Move-Item $LogFile ($LogFile + '.old') -Force }
    Add-Content -Path $LogFile -Value ('{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) -Encoding UTF8
  } catch {}
}

$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\FukuesCTIBridge', [ref]$created)
if (-not $created) { exit 0 }

function Read-Token {
  $enc = (Get-Content $TokenFile -Raw).Trim()
  $sec = ConvertTo-SecureString $enc
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

try { $token = Read-Token } catch { Log "トークンを読めません。1_setup.bat をやり直してください（$($_.Exception.Message)）"; exit 1 }

# ★ 第2055便の続き（11/29 の試し）: 着信の通知は「スマートフォン連携」ではなく「電話」アプリの名前で来ることがある（下に「スマートフォン連携 経由」）
$callApps = @('スマートフォン連携', 'Phone Link', '電話', 'Phone')
function Test-CallApp([string]$name) { foreach ($c in $callApps) { if ($name.StartsWith($c)) { return $true } }; return $false }
function Hide-Digits([string]$s) { return ($s -replace '\d(?=(?:[\s\-]*\d){4})', '*') }   # 記録には下4桁だけ残す
$wIncoming = '着信'; $wMissed = '不在'; $wHidden = '非通知'; $wPay = '公衆'

Log "起動しました（版 $Version）"
$start = [DateTimeOffset]::Now
$seen = @{}
$lastPing = [DateTime]::MinValue
$listener = $null
$lastPhoneLinkWarn = [DateTime]::MinValue

while ($true) {
  try {
    if ($null -eq $listener) {
      $a = Get-NotificationAccess
      if ($a.access -ne 'Allowed') {
        Log "通知を読む許可がありません（$($a.access)）。Windows の 設定 → プライバシーとセキュリティ → 通知 を確認してください。1分後にもう一度試します"
        Start-Sleep -Seconds 60; continue
      }
      $listener = $a.listener
    }

    # 生存確認（10分ごと）。スマートフォン連携が動いていないときは送らない
    if (((Get-Date) - $lastPing).TotalMinutes -ge 10) {
      if (Test-PhoneLinkRunning) {
        try {
          $null = Invoke-Cti '/ping' $token @{ appVersion = "win-$Version"; model = '受付PC（スマートフォン連携）' }
          $lastPing = Get-Date
        } catch {
          $code = $null; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
          if ($code -eq 401) { Log 'フクエスに断られました（トークンが違うか、運営で停止中）。10分後にもう一度試します' } else { Log "生存確認を送れませんでした: $($_.Exception.Message)" }
          $lastPing = Get-Date
        }
      } elseif (((Get-Date) - $lastPhoneLinkWarn).TotalMinutes -ge 30) {
        Log 'スマートフォン連携が動いていません。スマートフォン連携を開いて、iPhone とつながっているか確かめてください'
        $lastPhoneLinkWarn = Get-Date
      }
    }

    $list = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) ([System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]])
    foreach ($n in $list) {
      if ($seen.ContainsKey($n.Id)) { continue }
      $seen[$n.Id] = Get-Date
      if ($n.CreationTime -lt $start) { continue }
      $app = [string]$n.AppInfo.DisplayInfo.DisplayName
      $texts = @()
      $b = $n.Notification.Visual.GetBinding([Windows.UI.Notifications.KnownNotificationBindings]::ToastGeneric)
      if ($b) { foreach ($t in $b.GetTextElements()) { $texts += [string]$t.Text } }
      $all = $texts -join ' | '
      if (-not (Test-CallApp $app)) {
        if ($all -match $wIncoming) { Log ("着信らしい通知を見送りました（アプリ: {0}）: {1}" -f $app, (Hide-Digits $all)) }
        continue
      }
      if ($all -notmatch $wIncoming -or $all -match $wMissed) {
        Log ("電話の通知（着信ではないので送りません・アプリ: {0}）: {1}" -f $app, (Hide-Digits $all))
        continue
      }

      $phone = $null; $hidden = $null
      foreach ($t in $texts) {
        $d = ($t -replace '[\s\-\(\)]', '')
        if ($d -match '^\+?\d{10,13}$') { $phone = $d; break }
      }
      if (-not $phone) {
        if ($all -match $wPay) { $hidden = 'payphone' } elseif ($all -match $wHidden) { $hidden = 'withheld' } else { $hidden = 'unknown' }
        if ($hidden -eq 'unknown') { Log "番号を読めませんでした（iPhone の「連絡先を同期」がオンで、名前で出ているのかもしれません）: $all" }
      }
      $body = @{ phone = $phone; hidden = $hidden; rangAt = $n.CreationTime.ToString('o'); eventId = ('win-{0}-{1}' -f $n.Id, $n.CreationTime.ToUnixTimeMilliseconds()) }
      $sent = $false
      for ($i = 1; $i -le 3 -and -not $sent; $i++) {
        try { $null = Invoke-Cti '/call' $token $body; $sent = $true; $lastPing = Get-Date }
        catch { if ($i -lt 3) { Start-Sleep -Milliseconds 800 } else { Log "着信を送れませんでした（$phone）: $($_.Exception.Message)" } }
      }
      if ($sent) { Log ('着信を送りました: ' + ($(if ($phone) { $phone } else { $hidden }))) }
      # ★ 第2056便: 読み終えた着信の知らせは PC の画面から片づける（「PC で承諾する」を押し間違えないように・カッキーさん 11/29）。
      #   電話そのものには触らない（iPhone は鳴り続ける）。片づけられなくても着信の送信には影響しない
      # ★ 第2059便: keep.txt があるときは片づけない（ほかの CTI ソフトが同じ知らせを読んでいるお店用・3_keep_on.bat で切り替え）
      if (-not (Test-Path (Join-Path $Dir 'keep.txt'))) { try { $listener.RemoveNotification($n.Id) } catch { Log "着信の知らせを片づけられませんでした: $($_.Exception.Message)" } }
    }

    if ($seen.Count -gt 500) {
      $old = @($seen.Keys | Where-Object { ((Get-Date) - $seen[$_]).TotalHours -gt 2 })
      foreach ($k in $old) { $seen.Remove($k) }
    }
  } catch {
    Log "読み取りでつまずきました（5秒後に続けます）: $($_.Exception.Message)"
    $listener = $null
    Start-Sleep -Seconds 5
  }
  Start-Sleep -Milliseconds 300
}
