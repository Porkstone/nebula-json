$ErrorActionPreference = 'Stop'

if (-not (Get-OSArchitectureWidth -Compare 64) -or $env:ChocolateyForceX86 -eq 'true') {
  throw 'Nebula JSON requires 64-bit Windows.'
}

$packageArgs = @{
  packageName    = $env:ChocolateyPackageName
  fileType       = 'exe'
  url64bit       = 'https://github.com/Porkstone/nebula-json/releases/download/v1.0.0/nebula-json-1.0.0-windows-x64.exe'
  checksum64     = 'efcb82cea14d7e61cf3e5c8d2da3c8a776dd59c271ef2c74dbd78610058d500a'
  checksumType64 = 'sha256'
  silentArgs     = '/S /allusers'
  validExitCodes = @(0, 1641, 3010)
  softwareName   = 'Nebula JSON*'
}

Install-ChocolateyPackage @packageArgs
