# Packs an electron-packager win32-x64 build as an MSIX for the Microsoft Store.
# The package stays unsigned: the Store signs it during submission.
# Until identity.json holds the Partner Center values, the output is a "-test" package the Store will reject.
param(
  [Parameter(Mandatory)][string]$Tool,   # folder name under Tools/
  [Parameter(Mandatory)][string]$AppDir  # unpacked win32-x64 build
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$toolDir = Join-Path $root "Tools/$Tool"
$AppDir = (Resolve-Path $AppDir).Path
$identity = Get-Content "$PSScriptRoot/identity.json" -Raw | ConvertFrom-Json
$app = $identity.apps.$Tool
if (-not $app) { throw "No entry for $Tool in identity.json" }
$pkg = Get-Content "$toolDir/package.json" -Raw | ConvertFrom-Json
$exe = if ($app.exe) { $app.exe } else { "$($app.displayName).exe" }
if (-not (Test-Path "$AppDir/$exe")) { throw "$exe not found in $AppDir" }

$values = @($identity.publisher, $identity.publisherDisplayName, $app.name)
$filled = @($values | Where-Object { $_ }).Count
if ($filled -in 1, 2) { throw "identity.json is only partly filled in for $Tool" }
$test = $filled -eq 0
$name, $publisher, $publisherName = if ($test) { "Test.$Tool", 'CN=Test', 'Test' } else { $app.name, $identity.publisher, $identity.publisherDisplayName }
if ($test) { Write-Warning "No Partner Center identity for $Tool; building a test package." }

# The Store reserves the fourth version part, which must be 0.
if ($pkg.version -notmatch '^[1-9]\d*\.\d+\.\d+$') { throw "Version $($pkg.version) must be MAJOR.MINOR.PATCH with MAJOR above 0" }
$version = "$($pkg.version).0"

$sdk = Get-ChildItem "${env:ProgramFiles(x86)}/Windows Kits/10/bin/10.*/x64/makeappx.exe" |
  Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
if (-not $sdk) { throw 'Windows SDK (makeappx.exe) not found' }
$makepri = Join-Path $sdk.DirectoryName 'makepri.exe'

$out = Join-Path $toolDir 'dist/store'
$stage = Join-Path $out 'stage'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force "$stage/Assets" | Out-Null
Copy-Item $AppDir "$stage/app" -Recurse

# Use the largest PNG inside the Mac icon as the source, so both platforms share one icon.
$icns = [IO.File]::ReadAllBytes("$toolDir/build/icon.icns")
$png = $null
for ($i = 8; $i -lt $icns.Length; ) {
  $length = ([int]$icns[$i + 4] -shl 24) -bor ([int]$icns[$i + 5] -shl 16) -bor ([int]$icns[$i + 6] -shl 8) -bor [int]$icns[$i + 7]
  if ($length -lt 8) { throw 'Invalid icon.icns' }
  if ($icns[$i + 8] -eq 0x89 -and $icns[$i + 9] -eq 0x50 -and (-not $png -or $length - 8 -gt $png.Length)) {
    $png = [byte[]]$icns[($i + 8)..($i + $length - 1)]
  }
  $i += $length
}
if (-not $png) { throw 'icon.icns holds no PNG image' }
Add-Type -AssemblyName System.Drawing
$source = [Drawing.Image]::FromStream([IO.MemoryStream]::new($png))
function Save-Asset([string]$file, [int]$width, [int]$height, [double]$scale = 1) {
  $side = [Math]::Round([Math]::Min($width, $height) * $scale)
  $bitmap = [Drawing.Bitmap]::new($width, $height)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  $graphics.InterpolationMode = 'HighQualityBicubic'
  $graphics.PixelOffsetMode = 'HighQuality'
  $graphics.DrawImage($source, [int](($width - $side) / 2), [int](($height - $side) / 2), [int]$side, [int]$side)
  $graphics.Dispose()
  $bitmap.Save("$stage/Assets/$file", [Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
}
foreach ($s in 100, 200, 400) {
  Save-Asset "StoreLogo.scale-$s.png" (50 * $s / 100) (50 * $s / 100)
  Save-Asset "Square44x44Logo.scale-$s.png" (44 * $s / 100) (44 * $s / 100)
  Save-Asset "Square150x150Logo.scale-$s.png" (150 * $s / 100) (150 * $s / 100) 0.66
}
foreach ($s in 16, 24, 32, 48, 256) {
  Save-Asset "Square44x44Logo.targetsize-$s.png" $s $s
  Save-Asset "Square44x44Logo.targetsize-${s}_altform-unplated.png" $s $s
}
$source.Dispose()

$x = { param($text) [Security.SecurityElement]::Escape($text) }
$protocol = if ($app.protocol) { @"

      <Extensions>
        <uap:Extension Category="windows.protocol">
          <uap:Protocol Name="$(& $x $app.protocol)"><uap:DisplayName>$(& $x $app.displayName)</uap:DisplayName></uap:Protocol>
        </uap:Extension>
      </Extensions>
"@ }
$manifest = @"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity Name="$(& $x $name)" Publisher="$(& $x $publisher)" Version="$version" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>$(& $x $app.displayName)</DisplayName>
    <PublisherDisplayName>$(& $x $publisherName)</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources><Resource Language="en-us" /></Resources>
  <Applications>
    <Application Id="App" Executable="app\$(& $x $exe)" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="$(& $x $app.displayName)" Description="$(& $x $pkg.description)"
        BackgroundColor="transparent" Square150x150Logo="Assets\Square150x150Logo.png" Square44x44Logo="Assets\Square44x44Logo.png" />$protocol
    </Application>
  </Applications>
  <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
</Package>
"@
[IO.File]::WriteAllText("$stage/AppxManifest.xml", $manifest)

# The resource index is what lets Windows pick the right icon size.
$config = Join-Path $out 'priconfig.xml'
& $makepri createconfig /cf $config /dq en-us /o | Out-Null
if ($LASTEXITCODE) { throw 'makepri createconfig failed' }
# Keep one resources.pri; the default config would split off per-scale files.
$xml = [xml](Get-Content $config -Raw)
if ($xml.resources.packaging) { [void]$xml.resources.RemoveChild($xml.resources.SelectSingleNode('packaging')) }
$xml.Save($config)
& $makepri new /pr $stage /cf $config /mn "$stage/AppxManifest.xml" /of "$stage/resources.pri" /o | Out-Null
if ($LASTEXITCODE) { throw 'makepri new failed' }

$suffix = if ($test) { '-test' }
$msix = Join-Path $out "$($app.displayName -replace ' ', '-')-$version-x64$suffix.msix"
& $sdk.FullName pack /d $stage /p $msix /o | Select-Object -Last 2
if ($LASTEXITCODE) { throw 'makeappx failed' }
Write-Output "Created $msix"
