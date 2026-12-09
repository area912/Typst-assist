/* Coloration syntaxique Typst + appariement des parenthèses (sans dépendance).
   Dernière modification : 2026-12-09 22:27 UTC */

// Chaque groupe nommé correspond à une classe CSS "t-<groupe>". L'ordre = priorité.
const RE = new RegExp([
  /(?<e>\\[\s\S])/,                                              // caractère échappé (\$, \#…)
  /(?<c>\/\*[\s\S]*?(?:\*\/|(?![\s\S]))|\/\/[^\n]*)/,             // commentaires
  /(?<r>```[\s\S]*?(?:```|(?![\s\S]))|`[^`\n]*`)/,                // blocs de code brut
  /(?<m>\$[^$]*(?:\$|(?![\s\S])))/,                              // mathématiques
  /(?<s>"(?:[^"\\\n]|\\.)*")/,                                    // chaînes
  /(?<h>^=+[ \t].*$)/,                                            // titres
  /(?<k>#(?:set|show|let|import|include|if|else|for|while|return|break|continue|context|in|not|and|or|as)\b)/,
  /(?<f>#[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)/,                 // fonctions / variables
  /(?<l><[A-Za-z_][\w:.-]*>|@[A-Za-z_][\w:.-]*)/,                 // labels et références
  /(?<b>\*[^*\n]+\*)/,                                            // gras
  /(?<i>(?<!\w)_[^_\n]+_(?!\w))/,                                 // italique
  /(?<n>\b\d+(?:\.\d+)?(?:pt|cm|mm|in|em|fr|deg|rad)\b|\b\d+(?:\.\d+)?%)/, // nombres avec unité
].map(r => r.source).join("|"), "gm");

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Découpe le texte en jetons {s, e, cls}. Le résultat est mis en cache (le curseur bouge souvent, pas le texte).
let cache = { text: null, toks: [] };
function tokens(text) {
  if (cache.text !== text) {
    const toks = [];
    for (const m of text.matchAll(RE)) {
      const cls = Object.keys(m.groups).find(k => m.groups[k] !== undefined);
      toks.push({ s: m.index, e: m.index + m[0].length, cls });
    }
    cache = { text, toks };
  }
  return cache.toks;
}

// Texte échappé de [s, e) avec les caractères "marqués" (parenthèses) entourés d'un <span>.
function put(text, s, e, marks) {
  let out = "", p = s;
  for (const m of marks) if (m.i >= s && m.i < e) {
    out += esc(text.slice(p, m.i)) + `<span class="${m.cls}">${esc(text[m.i])}</span>`;
    p = m.i + 1;
  }
  return out + esc(text.slice(p, e));
}

// HTML coloré. Le "\n" final garde la même hauteur que le textarea.
function highlight(text, marks = []) {
  marks = [...marks].sort((a, b) => a.i - b.i);
  let out = "", last = 0;
  for (const t of tokens(text)) {
    out += put(text, last, t.s, marks);
    const inner = put(text, t.s, t.e, marks);
    out += t.cls === "e" ? inner : `<span class="t-${t.cls}">${inner}</span>`;
    last = t.e;
  }
  return out + put(text, last, text.length, marks) + "\n";
}

// Parenthèse liée à celle située juste avant (ou après) le curseur.
// Retourne les marques à afficher : paire trouvée (t-br) ou parenthèse orpheline (t-bad).
const PAIRS = { "(": ")", "[": "]", "{": "}" }, CLOSE = { ")": "(", "]": "[", "}": "{" };
function matchBracket(text, caret) {
  const skip = new Uint8Array(text.length);               // commentaires, code brut, chaînes, échappements
  for (const t of tokens(text)) if ("cres".includes(t.cls)) skip.fill(1, t.s, t.e);
  for (const i of [caret - 1, caret]) {
    const ch = text[i];
    if (i < 0 || !ch || skip[i] || !(ch in PAIRS || ch in CLOSE)) continue;
    const fwd = ch in PAIRS, other = fwd ? PAIRS[ch] : CLOSE[ch];
    let depth = 0;
    for (let j = i; j >= 0 && j < text.length; j += fwd ? 1 : -1) {
      if (skip[j]) continue;
      if (text[j] === ch) depth++;
      else if (text[j] === other && --depth === 0) return [{ i, cls: "t-br" }, { i: j, cls: "t-br" }];
    }
    return [{ i, cls: "t-bad" }];
  }
  return [];
}
