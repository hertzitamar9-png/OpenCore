param([string]$Root = (Join-Path $env:USERPROFILE 'Documents\MemOnce-Qwen'))
$ErrorActionPreference='Stop'
$env:PYTHONUTF8='1'
New-Item -ItemType Directory -Force $Root | Out-Null
$Source=Join-Path $Root 'source'
if (!(Test-Path "$Source\.git")) { git clone https://github.com/Clare-Nie/MemOnce.git $Source; if($LASTEXITCODE){throw 'Clone failed'} }
git -C $Source checkout --detach c895483c57e2165286ff5e03dba5e191e2aba6a8
if($LASTEXITCODE){throw 'Source checkout failed'}
hf download ClareNie/MemOnce --local-dir "$Root\adapter"
if($LASTEXITCODE){throw 'Adapter download failed'}
if ((Get-FileHash "$Root\adapter\model.safetensors" -Algorithm SHA256).Hash.ToLower() -ne 'f5588a7527bc748f686e26f1a76854ca88bd0061f9733505b8cd23703ebfc927'){throw 'Adapter checksum mismatch'}
hf download Qwen/Qwen3.5-4B --local-dir "$Root\base"
if($LASTEXITCODE){throw 'Base download failed'}
$Py=Join-Path $Root '.venv\Scripts\python.exe'
if(!(Test-Path $Py)){uv venv --python 3.12 "$Root\.venv";if($LASTEXITCODE){throw 'Virtualenv failed'}}
uv pip install --python $Py 'torch==2.11.0' --index-url https://download.pytorch.org/whl/cu128
if($LASTEXITCODE){throw 'CUDA torch install failed'}
uv pip install --python $Py -r "$Source\requirements\posttraining.txt"
if($LASTEXITCODE){throw 'Dependencies failed'}
& $Py (Join-Path $PSScriptRoot 'smoke.py') --root $Root
if($LASTEXITCODE){throw 'MemOnce smoke test failed'}
Write-Host 'MemOnce runtime verified. 10M target remains experimental.'
