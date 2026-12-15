# Test only. No registration, certificate import, submission or public MSIX.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Isolated GitHub runner required' }
$work = New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString()))
$base = 'https://github.com/tianyurx/agent-canvas/releases/download/v0.42.16-ea.1'
$name = 'Agent-Canvas-0.42.16-Windows-x64'
$key = (Resolve-Path 'docs/signing/agent-canvas-release.gpg').Path
function Confirm-Digest([string]$file, [string]$sha) {
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $sha) { throw "Digest mismatch for $file" }
}
Confirm-Digest $key 'c65fc1882d098e991adb371dc4993f790186648a8474edfd73f51a0c264ce475'
$gpg = @('C:\Program Files\Git\usr\bin\gpg.exe', 'C:\Program Files (x86)\GnuPG\bin\gpg.exe',
    'C:\Program Files\GnuPG\bin\gpg.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
if (!$gpg) { $gpg = (Get-Command gpg.exe).Source }
# Git for Windows ships an MSYS gpg. Relative paths also work with native GnuPG.
New-Item -ItemType Directory -Path "$work\gnupg" | Out-Null
Copy-Item -LiteralPath $key -Destination "$work\release.gpg"
function Confirm-Signature([string]$file) {
    $leaf = Split-Path -Leaf $file
    Invoke-WebRequest "$base/$leaf.asc" -OutFile "$file.asc"
    Push-Location $work.FullName
    try {
        $local = (Resolve-Path -LiteralPath $file -Relative).Replace('\','/')
        & $gpg --no-options --batch --homedir ./gnupg --no-default-keyring --keyring ./release.gpg --verify "$local.asc" $local
        if ($LASTEXITCODE) { throw "OpenPGP validation failed for $leaf" }
    } finally {
        Pop-Location
    }
}
$zip = "$work\$name.zip"
Invoke-WebRequest "$base/$name.zip" -OutFile $zip
Confirm-Digest $zip 'b0203ae65e758d3b57d225ba918a2df5085a584eed7eab8c34078b01e734c311'
Confirm-Signature $zip
Expand-Archive $zip -DestinationPath $work.FullName
$msi = "$work\$name\$name.msi"
Confirm-Digest $msi '73381cea27be20346a4acb582f5418ec11667d2bd2290e1d85fb7a622a04b2e3'
Confirm-Signature $msi
Write-Host "MSI Authenticode status: $((Get-AuthenticodeSignature $msi).Status)"
$result = Start-Process msiexec.exe -ArgumentList ('/a "' + $msi + '" /qn /norestart TARGETDIR="' + $work.FullName + '\image"') -Wait -PassThru
if ($result.ExitCode) { throw "Administrative extraction failed: $($result.ExitCode)" }
$exe = @(Get-ChildItem "$work\image" -Recurse -Filter universal-agent-canvas.exe)
if ($exe.Count -ne 1) { throw 'Unexpected MSI content' }
$expected = '5492433fa2a57fec1ab3b9b1d127cdda4204f7e29b17c10a7c2b17cc5b9562d9'
Confirm-Digest $exe[0].FullName $expected
$stage = New-Item -ItemType Directory -Path "$work\stage"
Copy-Item ($exe[0].DirectoryName + '\*') $stage.FullName -Recurse -Exclude '*.msi'
foreach ($part in 'LICENSE','NOTICE','PRIVACY.md','notices') {
    Copy-Item -LiteralPath "$work\$name\$part" -Destination $stage.FullName -Recurse -Force
}
New-Item -ItemType Directory -Path "$stage\Assets" | Out-Null
Add-Type -AssemblyName System.Drawing
$icon = [Drawing.Image]::FromFile((Resolve-Path 'src-tauri/icons/icon.png').Path)
foreach ($size in 44,50,150) {
    $bmp = [Drawing.Bitmap]::new($icon, $size, $size)
    $bmp.Save("$stage\Assets\Logo$size.png", [Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}
$icon.Dispose()
@'
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap rescap">
 <Identity Name="AgentCanvas.PackagingTest" Publisher="CN=Agent Canvas Packaging Test" Version="0.42.16.0" ProcessorArchitecture="x64"/>
 <Properties>
  <DisplayName>Agent Canvas</DisplayName><PublisherDisplayName>Packaging test</PublisherDisplayName>
  <Logo>Assets\Logo50.png</Logo>
 </Properties>
 <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/></Dependencies>
 <Resources><Resource Language="en-us"/><Resource Language="zh-cn"/></Resources>
 <Applications>
  <Application Id="Canvas" Executable="universal-agent-canvas.exe" EntryPoint="Windows.FullTrustApplication">
   <uap:VisualElements DisplayName="Agent Canvas" Description="Review coding agent sessions and handoffs" BackgroundColor="transparent"
    Square150x150Logo="Assets\Logo150.png" Square44x44Logo="Assets\Logo44.png"/>
  </Application>
 </Applications>
 <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>
'@ | Set-Content -Encoding utf8NoBOM "$stage\AppxManifest.xml"
$tool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\MakeAppx.exe' |
    Sort-Object FullName -Descending | Select-Object -First 1
if (!$tool) { throw 'Missing Windows SDK' }
& $tool.FullName pack /d $stage.FullName /p "$work\test.msix" /o
if ($LASTEXITCODE) { throw 'MakeAppx pack failed' }
& $tool.FullName unpack /p "$work\test.msix" /d "$work\unpacked" /o
if ($LASTEXITCODE) { throw 'MakeAppx unpack failed' }
$binary = "$work\unpacked\universal-agent-canvas.exe"
Confirm-Digest $binary $expected
node scripts/portable-smoke.mjs $binary
if ($LASTEXITCODE) { throw 'Unpacked binary smoke test failed' }
Write-Host 'OpenPGP and MakeAppx checks passed. No package was registered or submitted.'
