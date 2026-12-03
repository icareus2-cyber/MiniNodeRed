// What C/C++ node code may not do to the PC that compiles it. A guest of a deployed
// server can compile code, so it must not read that server's files: by the
// preprocessor (#include, %:include, #include_next, #embed …) or the assembler
// (asm .incbin, also through token pasting or a section name). The code is read here
// as the compiler reads it: lines joined at a backslash, comments, strings, raw
// strings and digit separators. Anything this reader could see differently from the
// compiler (an unclosed comment or quote) is refused.
const DIRECTIVES = new Set("define undef if ifdef ifndef elif else endif error warning pragma".split(" "));
const PRAGMAS = /^\s*(once|GCC\s+(diagnostic|optimize|push_options|pop_options|unroll))\b/;
const NAMES = {
  asm: "assembly",
  __asm: "assembly",
  __asm__: "assembly",
  __attribute__: "compiler attributes",
  __attribute: "compiler attributes",
  gnu: "compiler attributes",
  __gnu__: "compiler attributes",
  _Pragma: "_Pragma",
  __has_include: "reading files",
  __has_include_next: "reading files",
  __has_embed: "reading files",
};

// The code with comments, strings and characters blanked out, or { problem }.
function scan(source) {
  const text = source.replace(/\r\n?/g, "\n").replace(/\\[ \t\f\v]*\n/g, "");
  let out = "";
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i, i + 24);
    if (rest.startsWith("//")) {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end;
      continue;
    }
    if (rest.startsWith("/*")) {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return { problem: "a /* comment is not closed with */" };
      out += " ";
      i = end + 2;
      continue;
    }
    // Names and numbers (1'000 has separators, not characters), with a string's prefix.
    const word = /^(?:\.?[0-9](?:'?[A-Za-z0-9_.]|[eEpP][+-])*|[A-Za-z_$][A-Za-z0-9_$]*)/.exec(text.slice(i, i + 4096))?.[0];
    if (word) {
      if (text[i + word.length] === '"' && /^(?:u8|u|U|L)?R$/.test(word)) {
        const open = /^"([^()\\\s"]{0,16})\(/.exec(text.slice(i + word.length, i + word.length + 20));
        const end = open ? text.indexOf(`)${open[1]}"`, i + word.length + open[0].length) : -1;
        if (end < 0) return { problem: "a raw string is not closed" };
        out += '""';
        i = end + open[1].length + 2;
        continue;
      }
      out += word;
      i += word.length;
      continue;
    }
    const c = text[i];
    if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < text.length && text[k] !== c && text[k] !== "\n") k += text[k] === "\\" ? 2 : 1;
      if (text[k] !== c) return { problem: `a ${c} quote is not closed on its line` };
      out += c + c;
      i = k + 1;
      continue;
    }
    out += c;
    i++;
  }
  return { code: out };
}

// Why this code may not be compiled here, or "".
function unsafe(source) {
  const text = String(source ?? "");
  if (/\?\?[=/]/.test(text)) return "trigraphs (??= and ??/) are not supported";
  // A joined line inside a raw string is not joined by the compiler.
  if (/R"/.test(text) && /\\[ \t\f\v]*\r?\n/.test(text)) return 'raw strings (R"…") and lines ending in \\ cannot be used together';
  const { code, problem } = scan(text);
  if (problem) return problem;
  if (/##|%:%:/.test(code)) return "## (joining names in a macro) is not supported";
  if (/\\/.test(code)) return "unexpected \\ outside a string";
  for (const line of code.split("\n")) {
    const m = /^\s*(?:#|%:)\s*([A-Za-z_]*)(.*)$/.exec(line);
    if (!m || (!m[1] && !m[2].trim())) continue;
    if (!DIRECTIVES.has(m[1]))
      return `#${m[1]} is not supported inside a node (the libraries Microflow includes are available)`;
    if (m[1] === "pragma" && !PRAGMAS.test(m[2])) return "this #pragma is not supported inside a node";
  }
  for (const [name] of code.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g))
    if (Object.hasOwn(NAMES, name)) return `${name} (${NAMES[name]}) is not supported inside a node`;
  return "";
}
module.exports = { unsafe, scan };
