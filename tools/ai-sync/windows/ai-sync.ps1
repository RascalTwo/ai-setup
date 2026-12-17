# The home PC's side of ai-sync: runs the shared sync/ai-sync.ts, which syncs the repos with the
# NAS hub both ways and re-runs install.ts when ai-setup moved. Runs from the "ai-setup sync"
# scheduled task (registered by register-task.ps1). Log: ~/.agents/state/ai-sync.log.

param([switch]$Force)   # re-run the installer (and externals) even if nothing changed

$ts = Join-Path $PSScriptRoot '..\ai-sync.ts'
$node = 'C:\Program Files\nodejs\node.exe'
if ($Force) { & $node $ts --force } else { & $node $ts }
