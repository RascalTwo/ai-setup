// json-capture: Claude Code PreToolUse hook (Bash). Denies `producer | python -c '...json.load(sys.stdin)...'`:
// when the producer prints anything but JSON (an error page, "not logged in", nothing), the parse error
// replaces the output that explained it. AGENTS.md §9 says capture first; this makes it hold.
// `cat`, `echo` and `printf` as the producer, and redirected files, stay allowed: nothing is lost there.
import { readFileSync } from "node:fs";

export function lossy(command) {
  command = command
    .replace(/\\\n/g, " ")
    // Heredoc bodies are data (a file being written), not the command line.
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, "<<_");
  if (!/json\.loads?\(\s*(sys\.stdin|open\(0\))/.test(command)) return false;
  // Drop quoted text so pipes and semicolons inside arguments don't count.
  const bare = command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "_");
  return [...bare.matchAll(/(?<!\|)\|(?!\|)&?\s*(?:\S*\/)?python[\d.]*(?![\w-])/g)].some((pipe) => {
    const pipeline = bare.slice(0, pipe.index).split(/;|\n|\(|\{|&&|\|\||(?<![>|])&(?![\d>])/).pop();
    const producer = pipeline.trim().replace(/^(?:(?:do|then|else|time)\s+|\w+=\S*\s+)+/, "").split(/\s+/)[0];
    return !["cat", "echo", "printf"].includes(producer);
  });
}

if (import.meta.main) {
  const command = JSON.parse(readFileSync(0, "utf8")).tool_input?.command ?? "";
  if (lossy(command))
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason:
          "Don't pipe a command straight into json.load: if it prints anything but JSON, the real output is lost. " +
          "Capture it, then parse the file: f=~/.agents/state/<tool>/out.json; mkdir -p \"${f%/*}\"; " +
          "<command> >\"$f\" 2>\"$f.err\"; rc=$?; if [ $rc -eq 0 ]; then python3 -c '...' <\"$f\" || head -c 500 \"$f\"; " +
          "else echo \"exit $rc\"; head -c 500 \"$f.err\" \"$f\"; fi",
      },
    }));
}
