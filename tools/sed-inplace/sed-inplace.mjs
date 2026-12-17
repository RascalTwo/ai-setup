// sed-inplace: Claude Code PreToolUse hook (Bash), macOS only. Denies GNU-style in-place sed (`sed -i 's/a/b/' f`,
// `sed -i -e …`, `--in-place`): BSD sed reads the next word as a backup suffix, so the call fails (or leaves an `f-e`
// file) and the rest of the chain never runs. The BSD forms that work stay allowed: `sed -i '' …`, `sed -i .bak …`,
// `sed -i.bak …`. Quoted text (`ssh pc "sed -i …"`) and heredoc bodies are not the command line, so they pass.
import { readFileSync } from "node:fs";

// Unquoted words and separators, with quoted spans kept as single opaque words (`quoted` marks them).
function words(command) {
  const out = [];
  let cur = "", quoted = false, inWord = false;
  const end = () => { if (inWord) out.push({ text: cur, quoted }); cur = ""; quoted = false; inWord = false; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "'" || c === '"') {
      const close = c === "'" ? command.indexOf("'", i + 1) : command.slice(i + 1).search(/(?<!\\)"/) + i + 1;
      const stop = close > i ? close : command.length;
      cur += command.slice(i + 1, stop); quoted = true; inWord = true; i = stop;
    } else if (c === "\\" && i + 1 < command.length) { cur += command[++i]; inWord = true; }
    else if (/\s/.test(c)) { end(); if (c === "\n") out.push({ text: ";", sep: true }); }
    else if (";&|(){}`".includes(c)) { end(); out.push({ text: c, sep: true }); }
    else { cur += c; inWord = true; }
  }
  end();
  return out;
}

const PREFIX = new Set(["sudo", "then", "do", "else", "time", "xargs", "-exec", "command", "env", "!"]);

export function gnuInPlace(command) {
  command = command
    .replace(/\\\n/g, " ")
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, "$3");
  const w = words(command);
  for (let i = 0; i < w.length; i++) {
    const t = w[i];
    if (t.sep || t.quoted || !/^(?:\/usr\/bin\/|\/bin\/)?sed$/.test(t.text)) continue;
    // `sed` must be in command position: after a separator, an env assignment or a prefix word.
    let j = i - 1;
    while (j >= 0 && !w[j].sep && (PREFIX.has(w[j].text) || /^\w+=/.test(w[j].text) || /^-/.test(w[j].text))) j--;
    if (j >= 0 && !w[j].sep) continue;
    for (let k = i + 1; k < w.length && !w[k].sep; k++) {
      const a = w[k];
      if (a.quoted || !a.text.startsWith("-")) continue;
      if (a.text === "--in-place" || a.text.startsWith("--in-place=")) return true;
      if (/^-[a-zA-Z]*i$/.test(a.text)) {
        const next = w[k + 1];
        // BSD needs a suffix word: '' (empty, quoted) or one starting with a dot.
        const bsd = next && !next.sep && ((next.quoted && next.text === "") || next.text.startsWith("."));
        if (!bsd) return true;
      }
    }
  }
  return false;
}

if (import.meta.main && (process.platform === "darwin" || process.env.SED_INPLACE_ANY_OS)) {
  const command = JSON.parse(readFileSync(0, "utf8")).tool_input?.command ?? "";
  if (gnuInPlace(command))
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason:
          "Blocked: GNU-style in-place sed on macOS (BSD sed reads the next word as a backup suffix). " +
          "Use the Edit tool, or the BSD form `sed -i '' 's/a/b/' file`. Nothing in this command ran, so rerun its other steps.",
      },
    }));
}
