# Run only in a disposable hosted VM. Never upgrade an existing installation on a user's computer.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Requires a disposable GitHub-hosted Windows VM.'
}
$out = Join-Path $PWD 'package-output'
$manifest = Get-Content -LiteralPath (Join-Path $out 'manifest.json') -Raw | ConvertFrom-Json
$fixture = Join-Path $env:RUNNER_TEMP 'Canvas 测试'
$canary = Join-Path $env:LOCALAPPDATA 'dev.tianyurx.agentcanvas\package-canary'
$script:installedExe = ''
$script:installedNotices = @()

function Get-CanvasProducts {
    Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
        Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq 'Universal Agent Canvas' }
}

function Invoke-CanvasNode {
    & node @args
    if ($LASTEXITCODE -ne 0) { throw 'Canvas diagnostics failed.' }
}

function Invoke-CanvasInstaller([string]$Operation, [string]$Tag) {
    $package = Join-Path $out "$Tag.msi"
    $log = Join-Path $env:RUNNER_TEMP ('canvas-' + [guid]::NewGuid().ToString('N') + '.log')
    $arguments = "$Operation `"$package`" /qn /norestart /L*v `"$log`""
    $result = Start-Process -FilePath 'msiexec.exe' -ArgumentList $arguments -Wait -PassThru
    if ($Tag -eq 'truncated') {
        if ($result.ExitCode -notin @(1619,1620)) { throw "Unexpected invalid MSI status $($result.ExitCode)" }
        Write-Output 'Windows Installer rejected the invalid update.'
    } elseif ($result.ExitCode -ne 0) {
        Select-String -Path $log -Pattern 'Return value 3|^Error [0-9]+' | Select-Object -Last 5
        throw "Windows Installer returned $($result.ExitCode)"
    }
}

function Test-CanvasData {
    Invoke-CanvasNode scripts/package-fixture.mjs verify $fixture
    if ([IO.File]::ReadAllText($canary) -cne 'synthetic user data') { throw 'Local app data changed.' }
}

function Test-CanvasInstall([string]$Tag) {
    $products = @(Get-CanvasProducts)
    $version = if ($Tag -eq 'baseline') { '0.42.20' } else { $manifest.version }
    if ($products.Count -ne 1) { throw "Expected one registered product. Found $($products.Count)." }
    if (([version]$products[0].DisplayVersion).ToString(3) -ne $version) { throw 'Wrong installed version.' }
    $root = Join-Path $env:ProgramFiles 'Universal Agent Canvas'
    $matching = @(Get-ChildItem -LiteralPath $root -File -Recurse -Filter '*.exe')
    if ($matching.Count -ne 1) { throw 'Installed executable identity mismatch.' }
    $script:installedExe = $matching[0].FullName
    Invoke-CanvasNode scripts/packaging/payload.mjs $Tag $script:installedExe
    $script:installedNotices = @()
    foreach ($name in 'THIRD_PARTY_NOTICES.txt','RUST_STANDARD_LIBRARY_NOTICES.html') {
        $found = @(Get-ChildItem -LiteralPath $root -File -Recurse -Filter $name)
        $noticeKey = if ($Tag -eq 'baseline') { "baseline-$name" } else { $name }
        if ($found.Count -ne 1 -or (Get-FileHash -LiteralPath $found[0].FullName).Hash -ne $manifest.files.$noticeKey) {
            throw "Missing or changed $name"
        }
        $script:installedNotices += $found[0].FullName
    }
    Invoke-CanvasNode scripts/package-fixture.mjs check $fixture $script:installedExe
    # Both 0.42.20 and the candidate expect a shared Claude/Codex fixture ID.
    Invoke-CanvasNode scripts/portable-smoke.mjs $script:installedExe
    if ($Tag -eq 'candidate') {
        $licenses = @(Get-ChildItem -LiteralPath $root -File -Recurse -Filter 'WORKFLOW-LICENSES.txt')
        if ($licenses.Count -ne 1 -or (Get-FileHash -LiteralPath $licenses[0].FullName).Hash -ne (Get-FileHash docs/WORKFLOW-LICENSES.txt).Hash) {
            throw 'Workflow license file mismatch.'
        }
        Invoke-CanvasNode scripts/workflow-mcp-check.mjs $script:installedExe
    }
    Test-CanvasData
    Write-Output "Installed $Tag verified"
}

function Remove-CanvasBuild([string]$Tag) {
    Invoke-CanvasInstaller '/x' $Tag
    if (@(Get-CanvasProducts).Count -ne 0) { throw 'Product still registered.' }
    foreach ($file in @($script:installedExe) + $script:installedNotices) {
        if (Test-Path -LiteralPath $file) { throw 'Installed payload remains.' }
    }
    Test-CanvasData
}

if (@(Get-CanvasProducts).Count -ne 0 -or (Test-Path -LiteralPath (Join-Path $env:ProgramFiles 'Universal Agent Canvas'))) {
    throw 'Previous installation detected.'
}
Invoke-CanvasNode scripts/package-fixture.mjs seed $fixture
New-Item -ItemType Directory -Path (Split-Path -Parent $canary) -Force | Out-Null
New-Item -ItemType File -Path $canary -Value 'synthetic user data' | Out-Null
Invoke-CanvasInstaller '/i' 'baseline'
Test-CanvasInstall 'baseline'
[IO.File]::WriteAllBytes((Join-Path $out 'truncated.msi'), [IO.File]::ReadAllBytes((Join-Path $out 'candidate.msi'))[0..63])
Invoke-CanvasInstaller '/i' 'truncated'
Test-CanvasInstall 'baseline'
Invoke-CanvasInstaller '/i' 'candidate'
Test-CanvasInstall 'candidate'
Test-CanvasInstall 'candidate'
Remove-CanvasBuild 'candidate'
Invoke-CanvasInstaller '/i' 'candidate'
Test-CanvasInstall 'candidate'
Remove-CanvasBuild 'candidate'
# The previous version should work after a manual uninstall and reinstall.
Invoke-CanvasInstaller '/i' 'baseline'
Test-CanvasInstall 'baseline'
Remove-CanvasBuild 'baseline'
Write-Output 'MSI baseline, invalid update rejection, upgrade, relaunch, uninstall, clean install, manual rollback and uninstall passed.'
