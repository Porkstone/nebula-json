$ErrorActionPreference = 'Stop'

[array]$entries = Get-UninstallRegistryKey -SoftwareName 'Nebula JSON*'
if ($entries.Count -eq 0) {
  Write-Warning 'Nebula JSON has already been uninstalled.'
  return
}
if ($entries.Count -gt 1) {
  throw "Found $($entries.Count) matching programs, so nothing was uninstalled."
}

$uninstaller = $entries[0].UninstallString
if ($uninstaller -match '^"([^"]+)"') { $uninstaller = $Matches[1] }

$packageArgs = @{
  packageName    = $env:ChocolateyPackageName
  fileType       = 'exe'
  file           = $uninstaller
  silentArgs     = '/S /allusers'
  validExitCodes = @(0, 1605, 1614, 1641, 3010)
}
Uninstall-ChocolateyPackage @packageArgs
