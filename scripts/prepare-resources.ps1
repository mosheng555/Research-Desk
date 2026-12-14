param([string]$EmbeddingBase = 'https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/75c43b0')

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path $PSScriptRoot -Parent)

function Get-VerifiedFile([string]$Uri, [string]$Target, [string]$Sha) {
    if ((Test-Path -LiteralPath $Target) -and (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash -eq $Sha) { return }
    $download = $Target + '.download'
    curl.exe --fail --silent --show-error --location --retry 2 --connect-timeout 20 --max-time 360 -o $download $Uri
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $Uri" }
    if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $Sha) { throw "SHA-256 mismatch: $Target" }
    Move-Item -LiteralPath $download -Destination $Target -Force
}

New-Item -ItemType Directory -Force -Path '.cache/runtime', '.local-data/embedding' | Out-Null
Get-VerifiedFile 'https://api.nuget.org/v3-flatcontainer/python/3.11.9/python.3.11.9.nupkg' '.cache/runtime/python-nuget.zip' '9283876D58C017E0E846F95B490DA3BCA0FC0A6EE1134B2870677CFB7EEC3C67'
Expand-Archive -LiteralPath '.cache/runtime/python-nuget.zip' -DestinationPath '.cache/runtime/python-nuget' -Force
Get-VerifiedFile "$EmbeddingBase/tokenizer.json" '.local-data/embedding/tokenizer.json' '48CEA5D44424912A6FD1EA647BF4FE50B55AB8B1E5879C3275F80E339E8FAE26'
Get-VerifiedFile "$EmbeddingBase/onnx/model_int8.onnx" '.local-data/embedding/model_int8.onnx' 'B9837C19CE154FF0726D398EE77ABBC03A7FAF0476C6F93016C84E531BE7EBB5'

python -m pip install --target .local-data/python --cache-dir .cache/pip -r resources/requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Python dependencies could not be installed' }

$electronVersion = node -p "require('electron/package.json').version"
if ($LASTEXITCODE -ne 0) { throw 'Run npm ci before this script' }
$electronArchive = "electron-v${electronVersion}-win32-x64.zip"
$electronHash = (Get-Content -Raw -LiteralPath 'node_modules/electron/checksums.json' | ConvertFrom-Json).$electronArchive
if (-not $electronHash) { throw 'Electron checksum missing' }
if (-not (Test-Path -LiteralPath 'node_modules/electron/dist/electron.exe')) {
    Get-VerifiedFile "https://github.com/electron/electron/releases/download/v$electronVersion/$electronArchive" '.cache/runtime/electron.zip' $electronHash
    Expand-Archive -LiteralPath '.cache/runtime/electron.zip' -DestinationPath 'node_modules/electron/dist' -Force
    Set-Content -LiteralPath 'node_modules/electron/path.txt' -Encoding ascii -NoNewline -Value 'electron.exe'
}
