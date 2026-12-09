/* Coloration syntaxique Typst (tokenizer à base de regex, sans dépendance).
   Dernière modification : 2026-12-09 22:15 UTC */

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

// Retourne le HTML coloré du texte (le "\n" final garde la même hauteur que le textarea).
function highlight(text) {
  let out = "", last = 0;
  for (const m of text.matchAll(RE)) {
    const cls = Object.keys(m.groups).find(k => m.groups[k] !== undefined);
    out += esc(text.slice(last, m.index));
    out += cls === "e" ? esc(m[0]) : `<span class="t-${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last)) + "\n";
}
