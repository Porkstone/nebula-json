# Points the Chocolatey package at the published GitHub release that matches
# package.json. The checksum comes from the installer users will download.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$package = Join-Path $root 'packaging/chocolatey'
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$name = "nebula-json-$version-windows-x64.exe"
$url = "https://github.com/Porkstone/nebula-json/releases/download/v$version/$name"

$download = Join-Path ([IO.Path]::GetTempPath()) "$([Guid]::NewGuid())-$name"
try {
  Invoke-WebRequest $url -OutFile $download
  $checksum = (Get-FileHash $download -Algorithm SHA256).Hash.ToLower()
} finally {
  Remove-Item $download -ErrorAction SilentlyContinue
}

function Update-File($path, $replacements) {
  $text = Get-Content $path -Raw
  foreach ($pattern in $replacements.Keys) {
    if ($text -notmatch $pattern) { throw "$path does not contain $pattern" }
    $text = $text -replace $pattern, $replacements[$pattern]
  }
  Set-Content $path $text -NoNewline -Encoding utf8
}

Update-File (Join-Path $package 'nebula-json.nuspec') @{
  '<version>[^<]+</version>' = "<version>$version</version>"
  'nebula-json@v[^/]+/'      = "nebula-json@v$version/"
  'blob/v[^/]+/LICENSE'      = "blob/v$version/LICENSE"
  'releases/tag/v[^<]+<'     = "releases/tag/v$version<"
}
Update-File (Join-Path $package 'tools/chocolateyinstall.ps1') @{
  "url64bit(\s+)= '[^']+'"   = "url64bit`$1= '$url'"
  "checksum64(\s+)= '[^']+'" = "checksum64`$1= '$checksum'"
}
Write-Output "Chocolatey package updated to $version ($checksum)"
