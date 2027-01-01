# Installs the Windows build silently, checks it, runs the end-to-end tests
# against the installed app, then uninstalls. Needs administrator rights and a
# machine without Nebula JSON, so it is meant for CI or a clean VM.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$installer = (Get-ChildItem (Join-Path $root 'release/nebula-json-*-windows-x64.exe')).FullName
$uninstallKeys = 'HKLM:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*'
function Get-Entry { Get-ItemProperty $uninstallKeys -ErrorAction SilentlyContinue | Where-Object DisplayName -like 'Nebula JSON*' }
function Get-JsonDefault { (Get-Item 'HKLM:/Software/Classes/.json' -ErrorAction SilentlyContinue)?.GetValue('') }
function Assert($condition, $message) { if (-not $condition) { throw $message } }

Assert (-not (Get-Entry)) 'Nebula JSON is already installed. Use a clean machine.'
$defaultBefore = Get-JsonDefault

$process = Start-Process $installer -ArgumentList '/S', '/allusers' -Wait -PassThru
Assert ($process.ExitCode -eq 0) "Silent install failed: $($process.ExitCode)"
$entry = Get-Entry
Assert $entry 'The uninstall entry is missing.'
Assert ($entry.UninstallString -match '^"([^"]+)"') 'The uninstall command is not quoted.'
$uninstaller = $Matches[1]
$executable = Join-Path (Split-Path $uninstaller) 'nebula-json.exe'
Assert ($executable.StartsWith($env:ProgramFiles)) "Installed outside Program Files: $executable"
Assert (Test-Path $executable) 'The installed executable is missing.'
Assert (Test-Path (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Nebula JSON.lnk')) 'The Start menu shortcut is missing.'
Assert ((Get-Item 'HKLM:/Software/Classes/.json/OpenWithProgids').Property -contains 'NebulaJSON.Document') 'The Open with entry is missing.'
Assert ((Get-JsonDefault) -eq $defaultBefore) 'The installer changed the default JSON app.'

$env:NEBULA_TEST_EXECUTABLE = $executable
pnpm test:e2e
Assert ($LASTEXITCODE -eq 0) 'End-to-end tests failed against the installed app.'

Remove-Item Env:NEBULA_TEST_EXECUTABLE
Start-Process $uninstaller -ArgumentList '/S' -Wait
for ($i = 0; $i -lt 30 -and ((Get-Entry) -or (Test-Path $executable)); $i++) { Start-Sleep 1 }
Assert (-not (Get-Entry)) 'The uninstall entry was left behind.'
Assert (-not (Test-Path $executable)) 'The executable was left behind.'
Assert (-not (Test-Path 'HKLM:/Software/Classes/NebulaJSON.Document')) 'The file type was left behind.'
Assert ((Get-JsonDefault) -eq $defaultBefore) 'Uninstalling changed the default JSON app.'
Write-Output 'PASS: silent install, Open with entry, end-to-end tests, silent uninstall.'
