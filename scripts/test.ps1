$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$project = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
Push-Location -LiteralPath $project
try {
    [void][System.IO.Directory]::CreateDirectory((Join-Path $project 'artifacts'))
    $common = @('/nologo','/utf8output','/codepage:65001','/platform:x64','/target:exe','/warnaserror+')
    foreach ($target in @('GLASS','SPECIAL','CLASSIC','OTHER')) {
        & $compiler @common "/define:$target" "/out:artifacts\$target.exe" 'tests\Product.cs'
        if ($LASTEXITCODE) { throw "Could not compile test fixture $target" }
    }
    & $compiler @common /define:OBSERVER /out:artifacts\CampusLink.NetworkObserver.exe tests\Product.cs
    if ($LASTEXITCODE) {throw 'Observer fixture compilation failed'}
    $files = @('src\Models.cs','src\Inventory.cs','src\Paths.cs','src\WindowsItems.cs','src\Scanner.cs','src\Cleanup.cs')
    & $compiler @common /out:artifacts\read-only.exe /r:System.Runtime.Serialization.dll @files tests\ReadOnly.cs
    if ($LASTEXITCODE) { throw 'Read-only harness compilation failed' }
    & $compiler @common /debug+ /define:TEST /out:artifacts\Safety.exe /r:System.Runtime.Serialization.dll /r:Microsoft.CSharp.dll @files tests\Safety.cs
    if ($LASTEXITCODE) { throw 'Safety harness compilation failed' }
    $base = Join-Path ([System.IO.Path]::GetTempPath()) ('LanCleanerTest-' + [Guid]::NewGuid().ToString('N'))
    if (Test-Path -LiteralPath $base) {throw 'Unexpected temp directory'}
    $protected = Join-Path $base 'We1Link'
    $data = Join-Path $base 'Roaming\岚连 · CDUTYB 专版（液态玻璃版）'
    [void][System.IO.Directory]::CreateDirectory($protected)
    [void][System.IO.Directory]::CreateDirectory($data)
    [System.IO.File]::WriteAllText((Join-Path $protected 'sentinel.txt'),'protected fixture')
    New-Item -ItemType Junction -Path (Join-Path $data 'Cache') -Value $protected | Out-Null
    & .\artifacts\Safety.exe $base
    if ($LASTEXITCODE) { throw 'Safety checks failed' }
} finally {
    Pop-Location
}
