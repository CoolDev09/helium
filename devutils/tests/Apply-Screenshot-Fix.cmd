@echo off
setlocal
rem Update one matching installation only. Keep a backup alongside the original.
set "HE_PATCH_DIR=%~dp0"
powershell.exe -NoProfile -Command ^
 "$ErrorActionPreference='Stop';" ^
 "function Get-HeliumResourceDigest([string]$path) { $sha=[Security.Cryptography.SHA256]::Create(); try { [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($path))).Replace('-','') } finally { $sha.Dispose() } };" ^
 "$source=Join-Path $env:HE_PATCH_DIR 'resources.pak';" ^
 "$root=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'imput\Helium\Application';" ^
 "$pak=Join-Path $root '0.23.4.1\resources.pak';" ^
 "$old='22116558103ad45abd80c8f04ff7db05080396beb654150380bfbfdde7eefa3e';" ^
 "$new='PACKAGE_DIGEST';" ^
 "if ((Get-HeliumResourceDigest $source) -ne $new) { throw 'Invalid update file.' };" ^
 "$installed=(Get-HeliumResourceDigest $pak);" ^
 "if ($installed -eq $new) { Write-Host 'This fix is already installed.'; exit 0 };" ^
 "if ($installed -ne $old) { throw 'Only the original Helium build 8 is supported. No files changed.' };" ^
 "if (Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $root 'chrome.exe') }) { throw 'Close all Helium windows and try again.' };" ^
 "$backup=$pak+'.before-screenshot-fix';" ^
 "if (Test-Path -LiteralPath $backup) { throw 'A backup already exists. No files changed.' };" ^
 "$stage=$pak+'.'+[guid]::NewGuid().ToString('N');" ^
 "[IO.File]::Copy($source,$stage);" ^
 "if ((Get-HeliumResourceDigest $stage) -ne $new) { throw 'Copy failed.' };" ^
 "[IO.File]::Replace($stage,$pak,$backup);" ^
 "Write-Host 'Updated Helium. Reopen it and press Alt+Shift+S on a web page.'; Write-Host 'Backup saved at' $backup"
set "rc=%errorlevel%"
if not defined CI pause
exit /b %rc%
