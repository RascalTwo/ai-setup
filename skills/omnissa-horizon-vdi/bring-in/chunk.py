# Cuts a file into base64 chunks (76-char lines) for pasting into the VDI. Chunk i is LIMIT - i chars,
# so a stale paste (the previous chunk again) never adds the expected count. Prints the running counts.
import base64, sys, pathlib
LIMIT = 1048575  # Horizon native client paste cap, measured 2026-12-06: 1,048,576 in, 1,048,575 out
src = pathlib.Path(sys.argv[1]); out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
raw = base64.b64encode(src.read_bytes()).decode()
b64 = '\n'.join(raw[i:i+76] for i in range(0, len(raw), 76)) + '\n'
pos, n = 0, 0
while pos < len(b64):
    end = min(len(b64), pos + LIMIT - n)
    (out / f'{n:03d}.txt').write_text(b64[pos:end]); print(n, end - pos, end)
    pos, n = end, n + 1
print('total', len(b64))
