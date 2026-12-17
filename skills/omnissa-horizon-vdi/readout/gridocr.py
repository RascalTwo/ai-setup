#!/usr/bin/env -S uv run --quiet --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "pillow"]
# ///
"""Exact OCR for a terminal we control: a fixed grid of cells in one known font.

  calibrate <cal.png> <model.npz>        learn the grid and one template per character from the `cal` screen
  read <model.npz> <outdir> <page.png>...  each page -> <outdir>/<stem>.txt (one grid row per line) + low-confidence cells
  build <outdir-of-txt> <mirror-dir>     rebuild files from pages and prove every line and file by fingerprint

The `cal` screen (pages3.ps1): row 0 and row 45 are 187 full blocks; rows 1..44 are a block, 185 characters
of CHARSET rotated by 7 per row, and a block. Matching is Pearson correlation against every template,
allowing a 1-pixel shift; space is a cell with no ink.
"""
import hashlib, json, os, re, sys
import numpy as np
from PIL import Image

CHARSET = ''.join(chr(c) for c in range(32, 127))   # printable ASCII only: a glyph missing from the font is drawn by a fallback font at a different width
COLS_FULL, CAL_ROWS = 187, 46

def gray(path):
    return np.asarray(Image.open(path).convert('L'), dtype=np.float32)

def runs(mask):
    """Start/end index pairs of True runs in a 1-D bool array."""
    d = np.diff(np.concatenate([[0], mask.astype(np.int8), [0]]))
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))

def calibrate(cal_png, model):
    g = gray(cal_png)
    ink = g < (g.min() + g.max()) / 2
    rowfrac = ink.mean(axis=1)
    # block rows end before the window's right edge; the title/tab bar runs edge to edge
    full = [r for r in runs(rowfrac > 0.6) if np.where(ink[(r[0] + r[1]) // 2])[0].max() < ink.shape[1] - 20]
    top, bot = full[0], full[-1]
    y0, y1 = top[0], bot[1]
    ch = (y1 - y0) / CAL_ROWS
    band = ink[int(y0 + ch * 2):int(y1 - ch * 2)]
    colfrac = band.mean(axis=0)
    cols = runs(colfrac > 0.9)
    x0, x1 = cols[0][0], cols[-1][1]
    cw = (x1 - x0) / COLS_FULL
    tw, th = int(round(cw)), int(round(ch))
    sums = {c: np.zeros((th, tw), np.float64) for c in CHARSET}; counts = {c: 0 for c in CHARSET}
    a3 = CHARSET * 3
    for r in range(1, 45):
        s = a3[((r - 1) * 7) % len(CHARSET):][:185]
        for i, c in enumerate(s):
            col = i + 1
            cell = crop(g, x0 + col * cw, y0 + r * ch, tw, th)
            sums[c] += cell; counts[c] += 1
    tmpl = np.stack([sums[c] / counts[c] for c in CHARSET])
    np.savez(model, tmpl=tmpl, geom=np.array([x0, y0, cw, ch]), chars=np.array(list(CHARSET)))
    print(f'grid x0={x0} y0={y0} cell={cw:.3f}x{ch:.3f} px  templates={len(CHARSET)} (min samples {min(counts.values())})')
    # self-check: re-read the calibration rows
    txt, low = read_grid(g, tmpl, np.array([x0, y0, cw, ch]), list(CHARSET), rows=range(1, 45), cols=range(1, 186))
    bad = sum(1 for r, line in zip(range(1, 45), txt) for i, c in enumerate(line.ljust(185)) if c != a3[((r - 1) * 7) % len(CHARSET):][:185][i])
    print(f'self-check on calibration rows: {bad} wrong cells of {44 * 185}, low-confidence {len(low)}')

def calibrate_h(cal_png, model, ncols=127, nrows=40):
    """Calibrate from a file framed by rows of 'H' (first and last row), CHARSET rotated by 7 per row between.
    For editors whose font lacks the block glyph (Notepad + Consolas/OCR A). Also finds how many rows fit above the status bar."""
    g = gray(cal_png)
    ink = g < (g.min() + g.max()) / 2
    # H crossbar rows: a pixel row with ~ncols ink runs of equal width
    cand = []
    for y in range(ink.shape[0]):
        xr = runs(ink[y])
        if len(xr) >= ncols - 2 and len(xr) <= ncols + 2:
            w = [e - s for s, e in xr]
            if np.std(w) < 1.5 and np.median(w) > 6: cand.append((y, xr))
    groups = []
    for y, xr in cand:
        if groups and y - groups[-1][-1][0] <= 3: groups[-1].append((y, xr))
        else: groups.append([(y, xr)])
    def stem_extent(group):
        y, xr = group[len(group) // 2]
        x = xr[0][0] + 1
        top = y
        while top > 0 and ink[top - 1, x]: top -= 1
        bot = y
        while bot < ink.shape[0] - 1 and ink[bot + 1, x]: bot += 1
        return top, bot + 1, xr
    ya, yae, xr = stem_extent(groups[0])
    yb, _, _ = stem_extent(groups[-1])
    ch = (yb - ya) / (nrows - 1)
    xs = [s for s, _ in xr]; w = float(np.median([e - s for s, e in xr]))
    cw = (xs[-1] - xs[0]) / (ncols - 1)
    caph = yae - ya
    x0 = xs[0] - (cw - w) / 2
    y0 = ya - (ch - caph) / 2
    # status bar: first pixel row below the last H row + one cell that has ink after a blank gap
    rowink = ink.sum(axis=1) > 0
    y = int(yb + ch)
    while y < ink.shape[0] and not rowink[y]: y += 1
    status = y
    vis_rows = int((status - 4 - y0) // ch)
    vis_cols = int((g.shape[1] - 40 - x0) // cw)
    tw, th = int(round(cw)), int(round(ch))
    sums = {c: np.zeros((th, tw), np.float64) for c in CHARSET}; counts = {c: 0 for c in CHARSET}
    a3 = CHARSET * 3
    for r in range(1, nrows - 1):
        s = a3[((r - 1) * 7) % len(CHARSET):][:ncols]
        for i, c in enumerate(s):
            sums[c] += crop(g, x0 + i * cw, y0 + r * ch, tw, th); counts[c] += 1
    tmpl = np.stack([sums[c] / counts[c] for c in CHARSET])
    geom = np.array([x0, y0, cw, ch])
    phase0 = row_phase(g, y0, y0 + (nrows - 2) * ch, ch)  # notepad-loop measures each screen's shift against this
    np.savez(model, tmpl=tmpl, geom=geom, chars=np.array(list(CHARSET)), vis=np.array([vis_rows, vis_cols]), phase0=np.array(phase0))
    print(f'grid x0={x0:.1f} y0={y0:.1f} cell={cw:.3f}x{ch:.3f} px  visible {vis_rows} rows x {vis_cols} cols  templates={len(CHARSET)} (min samples {min(counts.values())})')
    txt, low = read_grid(g, tmpl, geom, list(CHARSET), rows=range(1, nrows - 1), cols=range(ncols))
    bad = [(r, i, c, a3[((r - 1) * 7) % len(CHARSET):][:ncols][i]) for r, line in zip(range(1, nrows - 1), txt) for i, c in enumerate(line.ljust(ncols)) if c != a3[((r - 1) * 7) % len(CHARSET):][:ncols][i]]
    print(f'self-check on calibration rows: {len(bad)} wrong cells of {(nrows - 2) * ncols}, low-confidence {len(low)}')
    if bad: print('  e.g.', bad[:10])

def row_phase(g, y_top, y_bot, ch):
    """Offset (0..ch) of the blank band between text rows: the pixel phase whose rows carry the least ink."""
    ink = (g < (g.min() + g.max()) / 2).sum(axis=1).astype(np.float64)
    c = int(round(ch)); seg = ink[int(y_top):int(y_bot)]
    n = (len(seg) // c) * c
    return int(np.argmin(seg[:n].reshape(-1, c).sum(axis=0))) + int(y_top) % c if n else 0

def notepad_loop(model, stream_path, max_screens=400, target_rows=20):
    """Read a file open in maximized Notepad top to bottom by wheel-scrolling and stitching exact overlaps.
    Appends to <stream_path> (resumable: an existing stream is the starting point, its tail must appear on screen)."""
    import subprocess, time
    m = np.load(model); tmpl, geom, chars = m['tmpl'], m['geom'], list(m['chars']); vis_rows, vis_cols = (int(v) for v in m['vis'])
    vis_rows -= 1                                       # the last row is partly under the status bar
    x0c, y0c, cw, ch = (float(v) for v in geom)
    phase0 = int(m['phase0']) if 'phase0' in m else None
    tools = os.path.dirname(os.path.abspath(__file__)); base = os.path.dirname(tools)
    win = subprocess.run([os.path.join(tools, 'winid')], capture_output=True, text=True).stdout.strip()
    def front():
        for _ in range(3):  # retry: a transient miss must not stop a long read
            r = subprocess.run([os.path.join(tools, 'frontapp')], capture_output=True, text=True)
            if r.stdout.strip().startswith('com.omnissa.horizon'): return True
            time.sleep(1)
        print('  front app:', r.stdout.strip() or '(none)'); return False
    def screen(i):
        png = os.path.join(base, 'shots', f'np{i:04d}.png')
        subprocess.run(['screencapture', '-x', '-o', '-l', win, png], check=True)
        gi = gray(png)
        top, bot = y0c, y0c + vis_rows * ch
        d = (row_phase(gi, top, bot, ch) - phase0) % ch
        d = d - ch if d > ch / 2 else d                    # shift of the text vs the calibrated grid, in pixels
        T = norm(tmpl.reshape(len(chars), -1)); th, tw = tmpl.shape[1:]
        def score(dd):
            tot, n = 0.0, 0
            for r in range(2, min(vis_rows - 2, 30), 3):
                for c in range(0, vis_cols, 2):
                    cell = crop(gi, x0c + c * cw, y0c + dd + r * ch, tw, th)
                    if cell.shape != (th, tw) or cell.std() < 6: continue
                    tot += float((norm(cell.reshape(1, -1)) @ T.T).max()); n += 1
            return tot / n if n else 0
        d = max((d + e for e in range(-3, 4)), key=score)
        g2 = np.array(geom, dtype=np.float64); g2[1] = y0c + d
        r0 = 1 if d < -2 else 0                             # top row partly scrolled out of view
        rows_fit = int((bot - (y0c + d)) // ch)              # rows wholly above the bottom edge
        txt, _ = read_grid(gi, tmpl, g2, chars, rows=range(r0, rows_fit - 1), cols=range(vis_cols))  # bottom row may sit under the status bar
        return txt
    stream = open(stream_path, encoding='utf-8').read().split('\n') if os.path.exists(stream_path) and os.path.getsize(stream_path) else []
    lines_per_row, scroll = 1 / 3, -10
    last, stalls = None, 0
    for i in range(max_screens):
        if not front(): print(f'STOP: Horizon not frontmost at screen {i}'); return 4
        S = screen(i)
        if not stream:
            if not S[0].startswith('=== PAGE 1/'): print('STOP: first screen is not the top of the dump:', S[0][:60]); return 5
            stream = list(S); new = len(S)
        elif S == last:
            stalls += 1
            if stalls >= 3: print('STOP: screen did not move after 3 scrolls'); return 6
            new = 0
        else:
            stalls = 0
            k = next((k for k in range(min(len(stream), len(S)), 0, -1) if stream[-k:] == S[:k]), 0)
            for retry in range(3):  # scroll animation still moving, or a transient on screen: look again
                if k >= 5: break
                time.sleep(1.0); S = screen(i)
                k = next((k for k in range(min(len(stream), len(S)), 0, -1) if stream[-k:] == S[:k]), 0)
            rewinds = 0
            while k < 5 and rewinds < 12:  # jumped past the stream's end: back up until its tail is on screen
                subprocess.run([os.path.join(tools, 'vdi-scroll'), '3'], capture_output=True); time.sleep(1.2)
                S = screen(i); rewinds += 1
                k = next((k for k in range(min(len(stream), len(S)), 0, -1) if stream[-k:] == S[:k]), 0)
            if rewinds: print(f'  rewound {rewinds}x', flush=True)
            if k < 5:
                print(f'STOP: screen {i} does not overlap the stream (overlap {k})')
                print('  stream tail:', [x[:50] for x in stream[-3:]]); print('  screen head:', [x[:50] for x in S[:3]]); return 7
            new = len(S) - k; stream += S[k:]
            if new: lines_per_row = 0.7 * lines_per_row + 0.3 * (abs(scroll) / new)
        open(stream_path, 'w', encoding='utf-8').write('\n'.join(stream))
        print(f'screen {i}: +{new} rows, stream {len(stream)}', flush=True)
        if any(l.startswith('=== END ===') for l in S): print('DONE: reached END'); return 0
        last = S
        scroll = -max(1, round(target_rows * lines_per_row)) if new else scroll
        subprocess.run([os.path.join(tools, 'vdi-scroll'), str(scroll)], capture_output=True)
        time.sleep(1.2)
    print('STOP: max screens'); return 8

def crop(g, x, y, w, h):
    xi, yi = int(round(x)), int(round(y))
    return g[yi:yi + h, xi:xi + w].astype(np.float64)

def norm(v):
    v = v - v.mean(axis=-1, keepdims=True)
    n = np.linalg.norm(v, axis=-1, keepdims=True); n[n == 0] = 1
    return v / n

def read_grid(g, tmpl, geom, chars, rows, cols):
    x0, y0, cw, ch = geom
    th, tw = tmpl.shape[1:]
    T = norm(tmpl.reshape(len(chars), -1))
    space = chars.index(' ')
    blank_std = 6.0
    out, low = [], []
    for r in rows:
        line = []
        for c in cols:
            best, second, bi = -2, -2, space
            base = crop(g, x0 + c * cw, y0 + r * ch, tw, th)
            if base.shape != (th, tw) or base.std() < blank_std:
                line.append(' '); continue
            cands = []
            for dy in (-2, -1, 0, 1, 2):
                for dx in (-1, 0, 1):
                    cell = crop(g, x0 + c * cw + dx, y0 + r * ch + dy, tw, th)
                    if cell.shape == (th, tw): cands.append(cell.reshape(-1))
            S = norm(np.stack(cands)) @ T.T            # shifts x chars
            per = S.max(axis=0)
            order = np.argsort(per)[::-1]
            bi, best, second = order[0], per[order[0]], per[order[1]]
            if best - second < 0.04 or best < 0.75: low.append((r, c, chars[bi], chars[order[1]], round(float(best), 3), round(float(second), 3)))
            line.append(chars[bi])
        out.append(''.join(line).rstrip())
    return out, low

def read(model, outdir, pages):
    m = np.load(model); tmpl, geom, chars = m['tmpl'], m['geom'], list(m['chars'])
    os.makedirs(outdir, exist_ok=True)
    allow = {}
    for p in pages:
        g = gray(p)
        x0, y0, cw, ch = geom
        nrows = int((g.shape[0] - y0) // ch); ncols = int((g.shape[1] - x0) // cw)
        txt, low = read_grid(g, tmpl, geom, chars, rows=range(nrows), cols=range(min(ncols, 188)))
        stem = os.path.splitext(os.path.basename(p))[0]
        open(os.path.join(outdir, stem + '.txt'), 'w', encoding='utf-8').write('\n'.join(txt) + '\n')
        if low: json.dump(low, open(os.path.join(outdir, stem + '.low.json'), 'w'))
        hdr = next((l for l in txt if l.startswith('=== PAGE')), '?')
        print(stem, hdr, 'low-confidence cells:', len(low))

def h(s, n): return hashlib.sha256(s.encode('utf-8')).hexdigest()[:n]

def decode(s):
    s = s.replace('·', ' ').replace('»', '\t')
    return re.sub(r'\[\[U\+([0-9A-F]{4})\]\]', lambda m: chr(int(m.group(1), 16)), s)

def build(src, mirror):
    """Rows (one file, or a directory of p###.txt in order) -> files.
    Pages are split by their '=== PAGE k/N sha=... ===' rows and proven by that sha; files by their own."""
    if os.path.isdir(src):
        lines = []
        for f in sorted(f for f in os.listdir(src) if re.fullmatch(r'p\d{3}\.txt', f)):
            lines += open(os.path.join(src, f), encoding='utf-8').read().splitlines()
    else:
        lines = open(src, encoding='utf-8').read().splitlines()
    pages, cur, seen = [], None, set()
    for l in lines:
        m = re.match(r'=== PAGE (\d+)/(\d+) sha=([0-9a-f]{12}) ===$', l)
        if m:
            k = int(m.group(1))
            cur = None if k in seen else {'k': k, 'n': int(m.group(2)), 'sha': m.group(3), 'rows': []}
            if cur: pages.append(cur); seen.add(k)
            continue
        if l.startswith('=== END'): cur = None; continue
        if cur is not None: cur['rows'].append(l)
    total = pages[0]['n'] if pages else 0
    missing = sorted(set(range(1, total + 1)) - seen)
    bad = [p['k'] for p in pages if h('\n'.join(p['rows']), 12) != p['sha']]
    rows = [r for p in sorted(pages, key=lambda p: p['k']) for r in p['rows']]
    files, curf = [], None
    for l in rows:
        m = re.match(r'### (\S+) lines=(\d+) sha=([0-9a-f]{12})$', l)
        if m:
            curf = {'path': m.group(1), 'n': int(m.group(2)), 'sha': m.group(3), 'lines': []}; files.append(curf)
        elif curf is None: continue
        elif l.startswith('++++++ ') and curf['lines']: curf['lines'][-1] += decode(l[7:])
        else: curf['lines'].append(decode(l))
    report = []
    for fl in files:
        text = '\n'.join(fl['lines'])
        exact = len(fl['lines']) == fl['n'] and h(text, 12) == fl['sha']
        p = os.path.join(mirror, fl['path']); os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, 'w', encoding='utf-8', newline='').write(text)
        report.append({'path': fl['path'], 'exact': exact, 'sha12': fl['sha'], 'lines': fl['n'], 'read_lines': len(fl['lines'])})
    json.dump({'pages_total': total, 'pages_missing': missing, 'pages_bad': bad, 'files': report}, open(os.path.join(mirror, 'report.json'), 'w'), indent=1)
    ex = sum(r['exact'] for r in report)
    print(f'pages {len(pages)}/{total}  missing {missing[:10]}  bad {bad[:10]}  files {len(report)}  exact {ex}  not exact {len(report) - ex}')
    for r in report:
        if not r['exact']: print('  NOT EXACT', r['path'], f"read {r['read_lines']}/{r['lines']} lines")

if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'calibrate': calibrate(sys.argv[2], sys.argv[3])
    elif cmd == 'calibrate-h': calibrate_h(sys.argv[2], sys.argv[3])
    elif cmd == 'notepad-loop': sys.exit(notepad_loop(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 400))
    elif cmd == 'read': read(sys.argv[2], sys.argv[3], sys.argv[4:])
    elif cmd == 'build': build(sys.argv[2], sys.argv[3])
