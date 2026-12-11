# Stops the llama-server that run-server.ps1 started (by its recorded pid), and nothing else.
$f = 'C:\AI\qwen4\server.pid'
if (Test-Path $f) {
  $x = Get-Process -Id ([int](Get-Content $f)) -ErrorAction SilentlyContinue
  if ($x -and $x.ProcessName -eq 'llama-server') { Stop-Process -Id $x.Id -Force }
  Remove-Item $f
}
