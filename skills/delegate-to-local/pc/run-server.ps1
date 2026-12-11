# Run on the home PC over ssh by delegate-local.py / local-claude.py on the Mac: starts Qwen4's llama-server,
# records its pid for stop-server.ps1, and waits. The Mac's guard runs stop-server.ps1 when the session ends,
# because a dropped ssh connection does not stop this process on Windows.
param([string]$ArgLine)
$d = 'C:\AI\qwen4'
& "$PSScriptRoot\stop-server.ps1"  # never two: stop one a lost connection left behind
# Listen only on this PC's tailnet address, looked up here so no address is written in the repo.
$ip = (& 'C:\Program Files\Tailscale\tailscale.exe' ip -4 | Select-Object -First 1)
if (-not $ip) { throw 'no Tailscale address: the server only listens on the tailnet' }
$p = Start-Process -FilePath "$d\llama\llama-server.exe" -ArgumentList "$ArgLine --host $($ip.Trim())" -PassThru -NoNewWindow `
  -RedirectStandardOutput "$d\server.out.log" -RedirectStandardError "$d\server.err.log"
$p.Id | Out-File "$d\server.pid" -Encoding ascii
$p.WaitForExit()
