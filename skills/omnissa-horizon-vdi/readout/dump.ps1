# Read-out dump for a git repo in a VDI: paste the one-line form into PowerShell at the repo root.
#   calf                         write and open the calibration file (127 x 40) in Notepad
#   mkn <W> <H> <path> [tag]     dump tracked text files under <path>: ASCII only, a '=== PAGE k/N sha=... ===' row
#                                every H rows, '### <file> lines=N sha=...' per file, long lines split at W as '++++++ ' rows
# Output: $DUMP ($HOME\vdi-readout\rv-dump-<commit><tag>.log). Keep this file ASCII: it is pasted through the clipboard.
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$global:sha = [Security.Cryptography.SHA256]::Create()
function global:hx($s, $n) { -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($s))[0..($n - 1)] | % { $_.ToString('x2') }) }
function global:vis($s) { $b = [Text.StringBuilder]::new(); foreach ($c in $s.ToCharArray()) { $i = [int]$c; if ($i -lt 32 -or $i -gt 126) { [void]$b.Append('[[U+' + $i.ToString('X4') + ']]') } else { [void]$b.Append($c) } }; $b.ToString() }
function global:tail($s) { $m = [regex]::Match($s, ' +$'); if ($m.Success) { $s.Substring(0, $m.Index) + '[[U+0020]]' * $m.Length } else { $s } }
function global:calf { if (-not $DD) { $global:DD = Join-Path $HOME "vdi-readout"; New-Item -ItemType Directory -Force $DD | Out-Null }; $a = -join (32..126 | % { [char]$_ }); $a3 = $a + $a + $a; $L = @('H' * 127); for ($r = 0; $r -lt 38; $r++) { $L += $a3.Substring(($r * 7) % $a.Length, 127) }; $L += 'H' * 127; $f = Join-Path $DD 'calibrate.log'; $L | Set-Content -Encoding utf8 $f; notepad $f }
function global:mkn($W, $H, $P, $tag = '') {
  $D = [Collections.Generic.List[string]]::new()
  $fs = git ls-files $P | ? { $_ -match '\.(tsx|ts|css|html|js|cjs|mjs|json)$' -and $_ -notmatch 'package-lock' }
  foreach ($f in $fs) {
    $t = [IO.File]::ReadAllText((Resolve-Path $f)) -replace "`r`n", "`n"; $lines = $t -split "`n"
    $D.Add("### $f lines=$($lines.Count) sha=$(hx $t 6)")
    foreach ($ln in $lines) { $e = vis $ln; if ($e.Length -le $W) { $D.Add((tail $e)) } else { $D.Add((tail $e.Substring(0, $W))); for ($k = $W; $k -lt $e.Length; $k += $W) { $D.Add('++++++ ' + (tail $e.Substring($k, [Math]::Min($W, $e.Length - $k)))) } } }
  }
  $N = [Math]::Ceiling($D.Count / $H); $O = [Collections.Generic.List[string]]::new()
  for ($k = 1; $k -le $N; $k++) { $rows = $D.GetRange(($k - 1) * $H, [Math]::Min($H, $D.Count - ($k - 1) * $H)); $O.Add("=== PAGE $k/$N sha=$(hx ($rows -join "`n") 6) ==="); $O.AddRange($rows) }
  $O.Add('=== END ===')
  $c = git rev-parse --short HEAD; if (-not $DD) { $global:DD = Join-Path $HOME "vdi-readout"; New-Item -ItemType Directory -Force $DD | Out-Null }; $global:DUMP = Join-Path $DD "rv-dump-$c$tag.log"
  $O | Set-Content -Encoding utf8 $DUMP
  "files=$($fs.Count) rows=$($O.Count) pages=$N commit=$c dump=$DUMP"
}
