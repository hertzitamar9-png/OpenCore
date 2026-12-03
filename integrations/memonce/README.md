# MemOnce Qwen 3.5 4B — experimental 10M memory profile

This runtime uses the original frozen Qwen3.5-4B and the official MemOnce adapter. It keeps historical learned memory blocks and retrieval keys in CPU RAM, and transfers only selected blocks back to the GPU. It does not write memory blocks or prompt logs to SSD. Windows paging and OpenCore's ordinary chat database are outside this guarantee.

The 10,000,000-token setting is a research target, **not** a validated dense-attention window. Short turns may consume disproportionate memory. The current bounded pool evicts oldest blocks when its block or byte budget is reached; it does not implement lossless recursive compression. Long-range recall, speed, and reasoning at 10M tokens have not been established. The API is text-only, greedy decoding, no tool calls, and emits a single completed SSE chunk for streaming clients.

## Local use on Windows

The runtime expects a local directory at `%USERPROFILE%\Documents\MemOnce-Qwen` (override via OPENCORE_MEMONCE_HOME), with:
- source: https://github.com/Clare-Nie/MemOnce, commit c895483c57e2165286ff5e03dba5e191e2aba6a8
- base: Qwen/Qwen3.5-4B from Hugging Face
- adapter: ClareNie/MemOnce, official model.safetensors SHA256 f5588a7527bc748f686e26f1a76854ca88bd0061f9733505b8cd23703ebfc927
- .venv: Python 3.12 with CUDA torch and upstream requirements/posttraining.txt installed

Run `setup.ps1` to prepare the runtime and perform the smoke checks. A marker is created only after successful short-memory and older-block recall. The OpenCore profile is available after installation of the app build containing the integration and successful smoke checks. Do not run the separate API service while starting the same model in the app: each model instance requires GPU memory.

For a standalone service (use the same Python virtualenv):
```powershell
& "$env:USERPROFILE\Documents\MemOnce-Qwen\.venv\Scripts\python.exe" -u integrations\memonce\server.py --port 18791
```
Local endpoint: http://127.0.0.1:18791/v1; model ID: memonce-qwen35-4b-10m-experimental. No API key; loopback only. POST /reset or stop the process to clear compressed context. Other applications on the same machine can access the local endpoint, so do not expose the port.

## Initial test on RTX 4070 (12 GB VRAM), 32 GB RAM

The official adapter loaded with its expected checksum. The short recall test returned OMEGA-912. A separate test with 22 intervening records retrieved block zero and returned AZURE-817. The 23-block CPU pool reported 7,583,744 bytes (~322 KiB per block). This is not a 10M-token benchmark. No performance claim for long prompts is made. Base weights and dependencies are stored on disk; the compressed context pool is not.

Upstream: https://github.com/Clare-Nie/MemOnce (Apache-2.0). Base model: https://huggingface.co/Qwen/Qwen3.5-4B. No model weights, local paths containing personal data, or credentials are included in this repository.
