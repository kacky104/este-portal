# フクエス着信連携を、この PC から外す（第2055便）
$ErrorActionPreference = 'Continue'
$Dir = Join-Path $env:LOCALAPPDATA 'FukuesCTI'
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*FukuesCTI*bridge.ps1*' } |
  ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch {} }
Unregister-ScheduledTask -TaskName 'FukuesCTI' -Confirm:$false -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500
Remove-Item -Recurse -Force $Dir -ErrorAction SilentlyContinue
Write-Host 'フクエス着信連携を外しました。' -ForegroundColor Cyan
Read-Host 'Enter で閉じます' | Out-Null
