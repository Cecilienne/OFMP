"""Install the pinned portable compiler; no administrator or global PATH changes."""
from pathlib import Path
import subprocess, urllib.request, zipfile, sys, os
root = Path(__file__).resolve().parents[2]
sdk = root / '.tools' / 'emsdk'
if not sdk.exists():
    subprocess.run(['git', 'clone', '--depth', '1', '--branch', '3.1.74', 'https://github.com/emscripten-core/emsdk.git', str(sdk)], check=True)
elif not (sdk / 'upstream' / 'emscripten' / 'emcc.py').exists():
    subprocess.run(['git', '-C', str(sdk), 'fetch', '--depth', '1', 'origin', 'tag', '3.1.74'], check=True)
    subprocess.run(['git', '-C', str(sdk), 'checkout', '3.1.74'], check=True)
# Stream binary bytes directly. Some Windows PowerShell download paths have
# produced truncated SDK archives; validate the complete zip before extraction.
if sys.platform == 'win32' and not (sdk / 'upstream' / 'emscripten' / 'emcc.py').exists():
    commit = 'c2655005234810c7c42e02a18e4696554abe0352'
    archive = sdk / 'downloads' / (commit + '-wasm-binaries.zip')
    archive.parent.mkdir(parents=True, exist_ok=True)
    if not archive.exists() or not zipfile.is_zipfile(archive):
        url = f'https://storage.googleapis.com/webassembly/emscripten-releases-builds/win/{commit}/wasm-binaries.zip?ofmp-pinned=3.1.74'
        total = 526799589
        start = archive.stat().st_size if archive.exists() else 0
        if start >= total: archive.unlink(); start = 0
        while start < total:
            end = min(total - 1, start + 64 * 1024 * 1024 - 1)
            request = urllib.request.Request(url + f'&offset={start}', headers={'Range': f'bytes={start}-{end}'})
            with urllib.request.urlopen(request) as response, archive.open('ab') as out:
                if response.status != 206: raise RuntimeError('Server did not honor the compiler download range')
                while chunk := response.read(1024 * 1024): out.write(chunk)
            current = archive.stat().st_size
            if current <= start: raise RuntimeError('Compiler download made no progress')
            start = current
            print(f'Compiler download: {start}/{total}', flush=True)
        if not zipfile.is_zipfile(archive): raise RuntimeError('Compiler download is incomplete')
    # Preserve the validated archive because emsdk otherwise deletes downloads.
    subprocess.run([sys.executable, str(sdk / 'emsdk.py'), 'install', '3.1.74'], check=True, env={**os.environ, 'EMSDK_KEEP_DOWNLOADS':'1'})
else:
    subprocess.run([sys.executable, str(sdk / 'emsdk.py'), 'install', '3.1.74'], check=True)
subprocess.run([sys.executable, str(sdk / 'emsdk.py'), 'activate', '3.1.74'], check=True)
