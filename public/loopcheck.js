// ── Loops in C/C++ that hang the program ─────────────────────────────────────
// Finds loops that never end, or that keep the board busy with waiting: for the warnings
// (lib/nodes.js) and the check when a code window closes (app.js). It only speaks up
// when it is sure: a loop that calls a function of your own may be ended by it.
//
// code: C++ without comments and texts (blanked, so places stay). o.waits: delay() keeps
// only this node waiting (ESP32). → [{ at, text }]
function loopProblems(code, o = {}) {
  const out = [];
  const close = (i, open, end) => {
    let depth = 0;
    for (; i < code.length; i++)
      if (code[i] === open) depth++;
      else if (code[i] === end && !--depth) return i;
    return -1;
  };
  const skip = (i) => {
    while (/\s/.test(code[i] || "")) i++;
    return i;
  };
  // The statement at i: [start, end) of its text.
  const statement = (i) => {
    i = skip(i);
    if (code[i] === "{") return [i, close(i, "{", "}") + 1];
    // (a nested loop or if without braces: up to its first ; at depth 0)
    let depth = 0;
    for (let k = i; k < code.length; k++) {
      if (code[k] === "(") depth++;
      else if (code[k] === ")") depth--;
      else if (code[k] === "{") {
        const end = close(k, "{", "}") + 1;
        if (!end) return [i, code.length];
        if (!code.startsWith("else", skip(end))) return [i, end];
        k = end - 1;
      }
      else if (code[k] === ";" && !depth) return [i, k + 1];
    }
    return [i, code.length];
  };
  const doEnds = new Set(); // the while of a do … while
  for (const m of code.matchAll(/\b(while|for|do)\b/g)) {
    const kind = m[1];
    if (doEnds.has(m.index)) continue;
    let cond = "", step = "", body = "", first = "";
    if (kind === "do") {
      const [a, b] = statement(m.index + 2);
      const w = skip(b);
      if (!code.startsWith("while", w)) continue;
      doEnds.add(w);
      const p = skip(w + 5);
      const q = close(p, "(", ")");
      if (code[p] !== "(" || q < 0) continue;
      body = code.slice(a, b);
      cond = code.slice(p + 1, q);
    } else {
      const p = skip(m.index + kind.length);
      const q = close(p, "(", ")");
      if (code[p] !== "(" || q < 0) continue;
      const [a, b] = statement(q + 1);
      body = code.slice(a, b);
      cond = code.slice(p + 1, q);
      if (kind === "for") {
        const parts = cond.split(";");
        if (parts.length !== 3) continue; // for (x : list)
        [first, cond, step] = parts;
      }
    }
    const say = (text) => out.push({ at: m.index, text });
    if (/\b(break|return|goto)\b/.test(body)) continue; // it has a way out
    const c = cond.replace(/\s+/g, "");
    const waits = !!o.waits && /\bdelay\s*\(/.test(body);
    if (c === "" || c === "true" || /^[1-9]\d*$/.test(c)) {
      say(
        waits
          ? "this loop never ends: values that arrive at this box are never handled. Leave the loop out: loop() is repeated by itself."
          : "this loop never ends: the whole board hangs here (WiFi, MQTT and every other box). Leave the loop out: loop() is repeated by itself.",
      );
      continue;
    }
    const all = body + ";" + step;
    // What a function of your own does is not known here.
    const known = /^(if|for|while|switch|return|sizeof|send|message|error|delay|delayMicroseconds|yield|millis|micros|abs|fabs|min|max|constrain|map|round|floor|ceil|sqrt|pow|sin|cos|random|String|int|float|double|long|bool|isnan|timerOn|timerDone|every|startTimer|stopTimer|bitRead|jsonText|jsonNumber|fileAppend|fileWrite)$/;
    const calls = [...(cond + ";" + all).matchAll(/(\.\s*)?\b([A-Za-z_]\w*)\s*\(/g)].filter((x) => !x[1]).map((x) => x[2]);
    if (calls.some((name) => !known.test(name))) continue;
    const inCond = [...cond.matchAll(/(\.\s*)?\b([A-Za-z_]\w*)\b(?!\s*\()/g)].filter((x) => !x[1]).map((x) => x[2]);
    const names = [...new Set(inCond)].filter((x) => !/^(true|false|HIGH|LOW|NAN|NULL|nullptr|int|unsigned|long|float|double|bool|char|const|String|static_cast)$/.test(x));
    if (/\b(millis|micros)\s*\(/.test(cond)) {
      if (!waits && !/^\W*\(?\s*(?:false)\b/.test(cond))
        say(`this loop keeps the board busy while it waits: nothing else runs meanwhile. Use every() or startTimer() instead${o.waits ? ", or delay(): with that only this box waits" : ""}.`);
      continue;
    }
    if (/\b(random|timerOn|timerDone|every)\s*\(/.test(cond)) continue; // changes by itself
    const changes = (x) =>
      new RegExp(`\\b${x}\\b\\s*(?:\\[[^\\]]*\\]\\s*|\\.\\s*\\w+\\s*)?(?:\\+\\+|--|<<=|>>=|[-+*/%&|^]?=(?!=))|(?:\\+\\+|--|&)\\s*${x}\\b|>>\\s*${x}\\b|\\b${x}\\s*\\.\\s*(?:trim|remove|replace|concat|toUpperCase|toLowerCase|setCharAt|clear|pop\\w*|push\\w*|erase|read\\w*)\\s*\\(`).test(all + ";" + cond);
    const one = /^\s*(\w+)\s*(<=?|>=?)\s*(\w+)\s*$/.exec(cond);
    if (kind === "for" && one) {
      const up = new RegExp(`\\b${one[1]}\\s*(\\+\\+|\\+=)|\\+\\+\\s*${one[1]}\\b`).test(step);
      const down = new RegExp(`\\b${one[1]}\\s*(--|-=)|--\\s*${one[1]}\\b`).test(step);
      const inBody = new RegExp(`\\b${one[1]}\\b\\s*(?:\\+\\+|--|[-+*/%]?=(?!=))|(?:\\+\\+|--)\\s*${one[1]}\\b`).test(body);
      if (!inBody && ((one[2][0] === "<" && down && !up) || (one[2][0] === ">" && up && !down))) {
        say(`${one[1]} counts the wrong way here, so it does not reach ${one[3]}: ${one[2][0] === "<" ? `write ${one[1]}++` : `write ${one[1]}--`}.`);
        continue;
      }
      if (!inBody && up && one[2][0] === "<" && /\b(byte|uint8_t|unsigned\s+char)\b/.test(first) && Number(one[3]) > 255) {
        say(`a byte goes no further than 255, so ${one[1]} never reaches ${one[3]} and the loop never ends. Write int ${one[1]}.`);
        continue;
      }
    }
    if (!names.length || names.some(changes)) continue;
    if (waits && names.some((x) => (o.shared || []).includes(x))) continue; // another box may change it meanwhile
    say(
      `nothing inside this loop changes ${names.slice(0, 3).join(" or ")}, so once it begins it never ends. ${(o.inputs || []).some((x) => names.includes(x)) ? "An input gets its next value only after this code has finished: use if instead of while" : "Use if instead of while, or change it inside the loop"}.`,
    );
  }
  return out;
}
if (typeof module !== "undefined") module.exports = { loopProblems };
