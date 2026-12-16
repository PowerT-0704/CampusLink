param([switch]$VisualChecks)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$project = Split-Path -Parent $PSScriptRoot
$fx = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $fx 'csc.exe'
Push-Location -LiteralPath $project
try {
    foreach ($name in @('artifacts','release')) { [void][IO.Directory]::CreateDirectory((Join-Path $project $name)) }
    $common = @('/nologo','/utf8output','/codepage:65001','/platform:x64','/optimize+','/warnaserror+','/r:System.Xaml.dll',
        "/r:$fx\WPF\WindowsBase.dll","/r:$fx\WPF\PresentationCore.dll","/r:$fx\WPF\PresentationFramework.dll")
    & $compiler @common /target:exe /out:artifacts\IconBuilder.exe scripts\Icon.cs
    if ($LASTEXITCODE) {throw 'Icon builder compilation failed'}
    & .\artifacts\IconBuilder.exe
    if ($LASTEXITCODE) {throw 'Icon generation failed'}
    $options = @('/win32manifest:assets\app.manifest','/win32icon:artifacts\cleaner.ico','/r:System.Runtime.Serialization.dll',
        '/resource:assets\Icon.xaml,LanCleaner.Icon.xaml','/resource:assets\Mascot.xaml,LanCleaner.Mascot.xaml',
        '/resource:assets\Window.xaml,LanCleaner.Window.xaml')
    $target = 'CampusLink-Cleaner-1.0.0.exe'
    $file = Join-Path (Join-Path $project 'release') $target
    & $compiler @common @options /target:winexe "/out:$file" 'src\*.cs'
    if ($LASTEXITCODE) {throw 'Application compilation failed'}
    $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$file.sha256",($hash+'  '+$target+[Environment]::NewLine),[Text.Encoding]::ASCII)
    if ((Get-Content -LiteralPath "$file.sha256" -Raw).Split(' ')[0] -ne (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash) {throw 'Checksum mismatch'}
    Write-Host "$target  $hash"
    if ($VisualChecks) {
        & (Join-Path $PSScriptRoot 'test.ps1')
        & $compiler @common @options /target:exe /define:TEST /out:artifacts\Visual.exe /main:LanCleaner.Visual /r:Microsoft.CSharp.dll 'src\*.cs' tests\Visual.cs tests\Safety.cs
        if ($LASTEXITCODE) {throw 'Visual harness compilation failed'}
        & .\artifacts\Visual.exe
        if ($LASTEXITCODE) {throw 'Visual checks failed'}
        & .\artifacts\Visual.exe --release-preview
        if ($LASTEXITCODE) {throw 'Read-only release preview failed'}
    }
} finally { Pop-Location }
