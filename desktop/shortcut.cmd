@echo off
setlocal
set "TARIX_DIR=%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $d=$env:TARIX_DIR; $f=Join-Path $d 'Tarixbek.html'; if(!(Test-Path -LiteralPath $f)){throw 'Extract all files first'}; $desktop=[Environment]::GetFolderPath('DesktopDirectory'); $link=Join-Path $desktop 'Tarixbek.lnk'; if(Test-Path -LiteralPath $link){throw 'Tarixbek.lnk already exists'}; $s=(New-Object -ComObject WScript.Shell).CreateShortcut($link); $s.TargetPath=$f; $s.WorkingDirectory=$d; $s.IconLocation=(Join-Path $d 'Tarixbek.ico')+',0'; $s.Save()"
if errorlevel 1 (echo Yorliq yaratilmagan. Tarixbek.html faylini oching.) else (echo Tarixbek yorlig'i ish stoliga qo'yildi.)
pause
