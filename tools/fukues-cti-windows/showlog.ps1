# フクエス着信連携の記録（最後の40行）を見る
$LogFile = Join-Path (Join-Path $env:LOCALAPPDATA 'FukuesCTI') 'log.txt'
$running = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*FukuesCTI*bridge.ps1*' }
if ($running) { Write-Host '● 動いています' -ForegroundColor Green } else { Write-Host '● 動いていません（PC を再起動するか、1_setup.bat をやり直してください）' -ForegroundColor Red }
if (Get-Process -Name 'PhoneExperienceHost' -ErrorAction SilentlyContinue) { Write-Host '● スマートフォン連携が動いています' -ForegroundColor Green } else { Write-Host '● スマートフォン連携が動いていません' -ForegroundColor Yellow }
Write-Host ''
if (Test-Path $LogFile) { Get-Content $LogFile -Tail 40 -Encoding UTF8 } else { Write-Host 'まだ記録がありません' }
Write-Host ''
Read-Host 'Enter で閉じます' | Out-Null
