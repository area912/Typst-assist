// Dernière modification : 13/12/2026 12:26
/* Logique client : menus, arborescence, éditeur, compilation, zoom et panneaux. */
const $ = s => document.querySelector(s);
const ed = $("#editor"), edwrap = $("#edwrap"), hl = $("#hl"), ln = $("#ln"), curEl = $("#curline"), prev = $("#preview"),
      logEl = $("#log"), listEl = $("#files"), side = $("#files-panel"), measure = $("#measure"),
      compileItems = $("#compile-items"), compileFace = $("#compileface"), railCompile = $("#railcompile"),
      menu = $("#menu"), crumbEl = $("#crumb"), appEl = $("#app");
let files = [], dirs = [], gitSt = null, root = null, sig = "", current = null, main = "main.typ", dirty = false;
let selDir = "", seq = 0, rseq = 0, timer = null, raf = 0, inflight = Promise.resolve(), dragging = null;
const collapsed = new Set();                        // dossiers repliés

const isImage = n => /\.(png|jpe?g|gif|webp|svg)$/i.test(n);
const dirOf = p => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const enc = encodeURIComponent;
const url = (path, name) => `${path}?name=${enc(name)}`;
const clean = p => p.trim().replace(/^\/+|\/+$/g, "");
const withDir = d => (d ? d + "/" : "");

async function api(u, opt) {
  const r = await fetch(u, opt);
  if (!r.ok) throw new Error(await r.text());
  return r;
}
function icon(name, cls = "") {                     // icône indépendante, servie hors-ligne
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), use = document.createElementNS(ns, "use");
  svg.setAttribute("class", "ic " + cls); use.setAttribute("href", "/icons/" + name + ".svg#icon"); svg.append(use); return svg;
}

// ---------- Éditeur : couche colorée, numéros de ligne, ligne courante, parenthèse liée ----------
const LH = 18, PADY = 8;                            // doivent correspondre au CSS (line-height, padding)
let lines = 0, curLine = 1, syncPending = true;
let wrapLines = localStorage.getItem("typst-wrap-lines") !== "0";   // retour à la ligne actif par défaut (Alt+Z)
function syncScroll() {
  hl.scrollTop = ln.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft;
  const nums = [...ln.children];
  const top = nums.slice(0, Math.max(0, curLine - 1)).reduce((n, el) => n + el.offsetHeight, PADY);
  curEl.style.height = (nums[curLine - 1]?.offsetHeight || LH) + "px";
  curEl.style.transform = `translateY(${top - ed.scrollTop}px)`;
}
function syncGutter(text) {
  const rows = text.split("\n"), width = Math.max(0, ed.clientWidth - 64);   // largeur utile du textarea (64 = marges du texte)
  measure.style.width = width + "px";
  const frag = document.createDocumentFragment();
  rows.forEach((line, i) => {
    measure.textContent = line || " ";
    const h = wrapLines ? Math.max(LH, measure.scrollHeight) : LH;
    const n = document.createElement("div"); n.textContent = i + 1; n.style.height = h + "px";
    frag.append(n);
  });
  ln.replaceChildren(frag);
}
function sync() {
  raf = 0; const refreshGutter = syncPending; syncPending = false;
  const t = ed.value, a = ed.selectionStart;
  const marks = a === ed.selectionEnd && document.activeElement === ed ? matchBracket(t, a) : [];
  hl.innerHTML = highlight(t, marks);
  const n = t.split("\n").length;
  if (n !== lines || wrapLines || refreshGutter) { lines = n; syncGutter(t); }
  curLine = t.slice(0, a).split("\n").length;
  syncScroll();
}
const scheduleSync = () => { if (!raf) raf = requestAnimationFrame(sync); };
function onInput() { dirty = true; scheduleSync(); clearTimeout(timer); timer = setTimeout(compile, 400); }
function setWrapLines(on) {
  wrapLines = !!on;
  edwrap.classList.toggle("wrap-lines", wrapLines);
  ed.wrap = wrapLines ? "soft" : "off";
  localStorage.setItem("typst-wrap-lines", wrapLines ? "1" : "0");
  syncPending = true; scheduleSync();
}

ed.addEventListener("input", onInput);
["keyup", "mouseup", "focus", "blur"].forEach(ev => ed.addEventListener(ev, scheduleSync));
document.addEventListener("selectionchange", () => { if (document.activeElement === ed) scheduleSync(); });
ed.addEventListener("scroll", syncScroll);
// Le conteneur bouge quand la grille est redimensionnée ou l’aperçu masqué.
new ResizeObserver(() => { syncPending = true; scheduleSync(); }).observe(edwrap);
setWrapLines(wrapLines);                            // applique l'état mémorisé dès le démarrage (il ne l'était jamais)

// Suggestions légères Typst, filtrées autour du curseur sans dépendance externe.
const HINTS = [
  ...['set','show','let','import','include','image','table','figure','heading','text','page','par','align','grid','rect','circle','link','ref','cite','bibliography','numbering','math','box','block','stack','place','line','path','polygon','ellipse','enum','list','terms','strong','emph','underline','strike','raw','outline','columns','columns','context','if','for','while','break','return','assert','repr','eval','query','metadata','label','footnote','counter','state','measure','layout','read','json','yaml','csv','xml','regex','datetime','duration','calc','str','array','dict','type','repr','sym','lr','mat','vec'].map(x=>({word:x,kind:'# fonction'})),
  ...['width','height','margin','paper','fill','stroke','align','inset','outset','radius','breakable','columns','gutter','caption','label','numbering','lang','region','script','font','size','weight','style','leading','tracking','spacing','baseline','strong','italic','dir','justify','leading','pad','gap','columns','row-gutter','column-gutter','x','y','angle','scale','rotate','opacity','fit','alt','path','format','tight','delim','variant','scope','level','depth'].map(x=>({word:x,kind:'paramètre'})),
  ...['sqrt','root','frac','sum','product','integral','infinity','pi','theta','alpha','beta','gamma','delta','sigma','lambda','arrow','plus.minus','times','dot','hat','vec','mat','cases','floor','ceil','abs','norm','round','trunc','sin','cos','tan','log','ln','exp','mod','and','or','not','forall','exists','in','subset','union','intersect','tilde','cal','bb','op'].map(x=>({word:x,kind:'mathématiques'})),
  ...['strong','emph','underline','strike','smallcaps','super','sub','raw','link','ref','label','footnote','h','l','p'].map(x=>({word:x,kind:'markup'}))
];
const hintBox = document.createElement('div'); hintBox.id='typst-hints'; hintBox.hidden=true; edwrap.append(hintBox);
let hintItems=[], hintIndex=0, hintRange=null;
let hintsOn = localStorage.getItem("typst-hints") === "1";   // autocomplétion : désactivée par défaut
const toggleHints = () => { hintsOn = !hintsOn; localStorage.setItem("typst-hints", hintsOn ? "1" : "0"); hideHints(); };
function hideHints(){ hintBox.hidden=true; hintRange=null; }
function showHints(){
  if(!hintsOn || document.activeElement!==ed || ed.selectionStart!==ed.selectionEnd) return hideHints();
  const pos=ed.selectionStart, before=ed.value.slice(0,pos), m=/(#([\p{L}\w.-]*)|([\p{L}_][\w.-]*))$/u.exec(before);
  if(!m) return hideHints();
  const context=m[1]?.startsWith('#')?'#': m[0].startsWith('#')?'#':'plain';
  const fragment=context==='#'?m[2]:(m[3]||'');
  if(context==='plain' && !/[$,{(\s]$/.test(before.slice(0,-fragment.length))) return hideHints();
  let pool=HINTS;
  if(context==='#') pool=HINTS.filter(x=>x.kind==='# fonction'||x.kind==='markup');
  const q=fragment.toLowerCase(); hintItems=pool.filter(x=>!q||x.word.toLowerCase().startsWith(q)).slice(0,9);
  if(!hintItems.length) return hideHints();
  hintRange={start:pos-fragment.length-(context==='#'?1:0),end:pos}; hintIndex=0;
  hintBox.replaceChildren(...hintItems.map((item,i)=>{const b=document.createElement('button');b.className=i===0?'sel':'';b.type='button';const w=document.createElement('b'),k=document.createElement('small');w.textContent=item.word;k.textContent=item.kind;b.append(w,k);b.onmousedown=e=>e.preventDefault();b.onclick=()=>acceptHint(i);return b;}));
  const editorRect=ed.getBoundingClientRect(), style=getComputedStyle(ed), lineH=parseFloat(style.lineHeight)||18;
  const beforeLine=before.slice(before.lastIndexOf('\n')+1), col=beforeLine.length;
  hintBox.style.left=Math.max(40,Math.min(editorRect.left+70+col*8,innerWidth-230))+'px';
  hintBox.style.top=Math.min(editorRect.top+8+(before.split('\n').length-1)*lineH+lineH,innerHeight-230)+'px'; hintBox.hidden=false;
}
function acceptHint(i=hintIndex){
  const item=hintItems[i]; if(!item||!hintRange)return;
  const prev=ed.value[hintRange.start]==='#'?'#':'';
  const insert=prev+item.word;
  ed.setRangeText(insert,hintRange.start,hintRange.end,'end'); hideHints(); onInput(); ed.focus();
  if(['set','show','let','import','include','image','table','figure','heading','text','page','par','align','grid','rect','circle','link','ref','cite','bibliography'].includes(item.word)){
    if(ed.value[ed.selectionStart]!=='(') ins('()');
  }
}
ed.addEventListener('input',showHints); ed.addEventListener('click',showHints); ed.addEventListener('blur',()=>setTimeout(hideHints,100));


// ---------- Fermeture automatique ----------
const OPEN = { "(": ")", "[": "]", "{": "}", '"': '"' };
const isWord = c => /[\p{L}\p{N}_]/u.test(c || "");
const ins = text => {                               // insertion annulable (Ctrl+Z) si possible
  if (!document.execCommand("insertText", false, text)) {
    ed.setRangeText(text, ed.selectionStart, ed.selectionEnd, "end"); onInput();
  }
};
function autoClose(e) {
  if (e.isComposing || e.metaKey || (e.ctrlKey && !e.altKey)) return false;
  const k = e.key, v = ed.value, s = ed.selectionStart, en = ed.selectionEnd;
  const before = v[s - 1] || "", after = v[en] || "";
  if (k in OPEN && s !== en) {                      // sélection : on l'entoure
    e.preventDefault(); ins(k + v.slice(s, en) + OPEN[k]);
    ed.setSelectionRange(s + 1, en + 1); scheduleSync(); return true;
  }
  if (s !== en) return false;
  if (Object.values(OPEN).includes(k) && after === k) {   // fermante déjà présente : on l'enjambe
    e.preventDefault(); ed.setSelectionRange(s + 1, s + 1); scheduleSync(); return true;
  }
  if (k in OPEN) {                                  // ouvrante : on ajoute la fermante
    const ok = k === '"' ? !isWord(before) && !isWord(after) && before !== "\\"
                         : !after || /[\s)\]}.,;:]/.test(after);
    if (ok) { e.preventDefault(); ins(k + OPEN[k]); ed.setSelectionRange(s + 1, s + 1); scheduleSync(); return true; }
  }
  if (k === "Backspace" && s > 0 && OPEN[before] === after && after) {   // supprime la paire vide
    e.preventDefault(); ed.setSelectionRange(s - 1, s + 1);
    if (!document.execCommand("delete")) { ed.setRangeText("", s - 1, s + 1, "end"); onInput(); }
    return true;
  }
  return false;
}

// ---------- Barre d'outils de l'éditeur (syntaxe Typst) ----------
function wrapSel(a, b) {                            // entoure la sélection
  ed.focus();
  const s = ed.selectionStart, e = ed.selectionEnd, sel = ed.value.slice(s, e);
  ins(a + sel + b); ed.setSelectionRange(s + a.length, s + a.length + sel.length); scheduleSync();
}
function editLines(fn) {                            // transforme chaque ligne touchée par la sélection
  ed.focus();
  const v = ed.value, a = ed.selectionStart;
  const s = a === 0 ? 0 : v.lastIndexOf("\n", a - 1) + 1;
  let e = v.indexOf("\n", ed.selectionEnd); if (e < 0) e = v.length;
  const out = v.slice(s, e).split("\n").map(fn).join("\n");
  ed.setSelectionRange(s, e); ins(out); ed.setSelectionRange(s, s + out.length); scheduleSync();
}
const togglePrefix = p => editLines(l => (l.startsWith(p) ? l.slice(p.length) : p + l));
function toggleComments() {                         // Ctrl+Q : bascule //, annulable et sélection conservée
  const v = ed.value, a = ed.selectionStart, b = ed.selectionEnd;
  const start = a === 0 ? 0 : v.lastIndexOf("\n", a - 1) + 1;
  let end = v.indexOf("\n", b); if (end < 0) end = v.length;
  const lines = v.slice(start, end).split("\n"), remove = lines.every(l => /^\s*\/\//.test(l));
  const starts=[]; let cursor=start;
  for (const line of lines) { starts.push(cursor); cursor += line.length + 1; }
  const changed=lines.map(l => remove ? /^([ \t]*)\/\//.test(l) : l.length>0);
  const out = lines.map((l,i) => remove ? l.replace(/^([ \t]*)\/\//, "$1") : l.replace(/^(?=.)/, "//")).join("\n");
  const shift=pos=>changed.reduce((n,on,i)=>n+(on&&starts[i]<pos?(remove?-2:2):0),0);
  ed.setSelectionRange(start, end); ins(out); ed.setSelectionRange(Math.max(start,a+shift(a)), Math.min(start+out.length,b+shift(b))); scheduleSync();
}
const ACTIONS = {
  bold: () => wrapSel("*", "*"), italic: () => wrapSel("_", "_"), underline: () => wrapSel("#underline[", "]"),
  heading: () => editLines(l => { const n = (/^(=+) /.exec(l) || [])[1]?.length || 0; return n === 0 ? "= " + l : n >= 3 ? l.slice(n + 1) : "=" + l; }),
  bullets: () => togglePrefix("- "), numbers: () => togglePrefix("+ "),
  math: () => wrapSel("$", "$"),
  code: () => (ed.value.slice(ed.selectionStart, ed.selectionEnd).includes("\n") ? wrapSel("```\n", "\n```") : wrapSel("`", "`")),
  ref: () => { ed.focus(); ins("@"); },
};
$("#etb").addEventListener("mousedown", e => e.preventDefault());   // garde le focus et la sélection
$("#etb").addEventListener("click", e => { const b = e.target.closest("button"); if (b && current && ACTIONS[b.dataset.act]) ACTIONS[b.dataset.act](); });

ed.addEventListener("keydown", e => {
  if (typeof hintBox !== "undefined" && !hintBox.hidden) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); hintIndex = (hintIndex + (e.key === "ArrowDown" ? 1 : -1) + hintItems.length) % hintItems.length; [...hintBox.children].forEach((b,i) => b.classList.toggle("sel", i === hintIndex)); return; }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); acceptHint(); return; }
    if (e.key === "Escape") { hideHints(); return; }
  }
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey, k = e.key.toLowerCase();
  if (e.altKey && !e.ctrlKey && !e.metaKey && k === "z") {
    e.preventDefault(); setWrapLines(!wrapLines);
  } else if (e.key === "Tab") {
    e.preventDefault(); document.execCommand("insertText", false, "  ");
  } else if (mod && k === "s") {
    e.preventDefault(); clearTimeout(timer); compile();
  } else if (mod && k === "q") {
    e.preventDefault(); toggleComments();
  } else if (mod && "biu".includes(k) && k.length === 1) {
    e.preventDefault(); ACTIONS[{ b: "bold", i: "italic", u: "underline" }[k]]();
  } else autoClose(e);
});
function insertAtCursor(text) {
  ed.setRangeText(text, ed.selectionStart, ed.selectionEnd, "end"); onInput();
}

// ---------- Arborescence : chargement et actualisation ----------
// poll = true : appel périodique, on ne redessine que si le disque a changé.
async function refresh(poll = false) {
  const id = ++rseq;
  const d = await (await api("/api/files")).json();
  if (id !== rseq) return files;                    // réponse périmée (une action plus récente a eu lieu)
  const s = JSON.stringify(d);
  if (poll && s === sig) return files;
  const changed = s !== sig; sig = s;
  if (d.root !== root) {                            // autre projet : on repart de zéro
    root = d.root;
    current = null; ed.value = ""; sync(); selDir = ""; collapsed.clear(); prev.replaceChildren(); pending = null;
    main = localStorage.getItem("typst-main:" + root) || "main.typ";
  }
  files = d.files; dirs = d.dirs; gitSt = d.git;
  const oldMain = main;
  if (!files.includes(main) && files.length) main = files.find(f => f.endsWith(".typ")) || files[0];
  if (selDir && !dirs.includes(selDir)) selDir = "";
  let gone = false;
  if (current && !files.includes(current)) {        // fichier ouvert supprimé hors de l'IDE
    current = null; ed.value = ""; sync(); gone = true;
  }
  renderTree();
  if (poll && changed && (gone || main !== oldMain)) compile();
  return files;
}

function crumb() {                                  // fil d'Ariane : projet › dossier › fichier
  const parts = [(root || "").split("/").pop() || root || "", ...(current ? current.split("/") : [])].filter(Boolean);
  const out = [icon("folder")];
  parts.forEach((p, i) => {
    if (i) { const s = document.createElement("span"); s.textContent = "›"; out.push(s); }
    const el = document.createElement(i === parts.length - 1 && current ? "b" : "span");
    el.textContent = p; out.push(el);
  });
  crumbEl.replaceChildren(...out); crumbEl.title = root || "";
  const gb = $("#gitbr"), g = gitSt;                 // pastille de branche Git
  gb.hidden = !g?.repo;
  if (g?.repo) gb.textContent = "⎇ " + (g.branch || "détachée " + g.head) +
                                (g.ahead ? " ↑" + g.ahead : "") + (g.behind ? " ↓" + g.behind : "");
}

// ---------- Couleurs Git ----------
// C suivi non modifié (vert), M modifié (bleu), ? non suivi (rouge), ! ignoré (gris)
const GCLS = { C: "g-c", M: "g-m", "?": "g-u", "!": "g-i" };
const GTIP = { C: "Git : à jour", M: "Git : modifié", "?": "Git : non suivi", "!": "Git : ignoré" };
const gst = p => (Object.hasOwn(gitSt.files, p) ? gitSt.files[p] : null);
function gitOf(path, isDir) {
  if (!gitSt?.repo) return "";
  for (let p = path; p; p = dirOf(p)) if (gst(p)) return gst(p);   // lui-même ou un dossier parent
  if (!isDir) return "C";
  const k = files.filter(f => f.startsWith(path + "/")).map(f => gitOf(f, false));   // dossier : résumé du contenu
  return !k.length ? "" : k.includes("M") ? "M" : k.includes("?") ? "?" : k.every(x => x === "!") ? "!" : "C";
}

function renderTree() {
  const mk = () => ({ dirs: Object.create(null), files: [] });
  const tree = mk();
  const node = path => path.split("/").reduce((n, seg) => (n.dirs[seg] ??= mk()), tree);
  dirs.forEach(node);
  files.forEach(f => (dirOf(f) ? node(dirOf(f)) : tree).files.push(f));
  const rows = [];
  (function walk(n, prefix, depth) {                // ligne de saisie, puis dossiers, puis fichiers
    if (pending && pending.dir === prefix.replace(/\/$/, "")) rows.push(editRow(depth));
    for (const name of Object.keys(n.dirs).sort()) {
      const path = prefix + name;
      rows.push(row(path, true, depth));
      if (!collapsed.has(path)) walk(n.dirs[name], path + "/", depth + 1);
    }
    for (const f of n.files.sort()) rows.push(row(f, false, depth));
  })(tree, "", 0);
  rendering = true; listEl.replaceChildren(...rows); rendering = false;
  const inp = listEl.querySelector("li.edit input");   // garde le focus sur la saisie en cours
  if (inp && document.activeElement !== inp) { inp.focus(); inp.setSelectionRange(pending.caret, pending.caret); inp.scrollIntoView({ block: "nearest" }); }
  crumb();
}

// ---------- Création en ligne (fichier / dossier) sans pop-up ----------
let pending = null, rendering = false;              // pending : { dir, kind, value, caret }
function startInline(dir, kind, value, caret) {
  if (!root) return;
  if (dir) collapsed.delete(dir);
  pending = { dir, kind, value, caret }; renderTree();
}
function editRow(depth) {
  const li = document.createElement("li"), inp = document.createElement("input");
  li.className = "edit"; li.style.paddingLeft = 14 + depth * 16 + "px";
  inp.value = pending.value; inp.spellcheck = false;
  inp.placeholder = pending.kind === "file" ? "nom.typ" : "nom du dossier";
  li.append(icon(pending.kind === "file" ? "file" : "folder"), inp);
  li.onclick = li.oncontextmenu = e => e.stopPropagation();
  inp.oninput = () => { pending.value = inp.value; pending.caret = inp.selectionStart; inp.classList.remove("bad"); inp.title = ""; };
  inp.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); commitInline(inp); }
    else if (e.key === "Escape") { e.preventDefault(); cancelInline(); }
  };
  inp.onblur = () => { if (pending && !pending.busy && !rendering) commitInline(inp, true); };   // clic ailleurs = valider
  return li;
}
function cancelInline() { pending = null; renderTree(); }
async function commitInline(inp, fromBlur = false) {
  const p = pending; if (!p || p.busy) return;
  const v = clean(inp.value);
  if (!v || /^\.typ$/i.test(v)) return cancelInline();         // rien saisi
  const path = withDir(p.dir) + v;
  if (files.includes(path) || dirs.includes(path)) {
    if (fromBlur) { cancelInline(); toast("« " + path + " » existe déjà"); }
    else { inp.classList.add("bad"); inp.title = "Ce nom existe déjà"; }
    return;
  }
  p.busy = true;
  try {
    if (p.kind === "file") await api(url("/api/file", path), { method: "PUT", body: "" });
    else await api(url("/api/mkdir", path), { method: "POST" });
  } catch (e) { pending = null; renderTree(); return showError(e.message, "Création impossible"); }
  pending = null;
  if (p.kind === "dir") { selDir = path; collapsed.delete(path); }
  await refresh();
  if (p.kind === "file") openFile(path);
}

function row(path, isDir, depth) {
  const li = document.createElement("li"), label = document.createElement("span");
  const name = path.split("/").pop(), target = isDir ? path : dirOf(path);
  li.style.paddingLeft = 14 + depth * 16 + "px";
  label.textContent = name;
  const gs = gitOf(path, isDir);
  if (gs) { label.className = GCLS[gs]; label.title = GTIP[gs]; }
  if (isDir) {
    li.className = "dir" + (path === selDir ? " sel" : "");
    li.append(icon(collapsed.has(path) ? "folder" : "folder-open"), label);
    li.onclick = () => { collapsed.has(path) ? collapsed.delete(path) : collapsed.add(path); selDir = path; renderTree(); };
  } else if (isImage(path)) {                       // image : miniature, clic = insérer dans l'éditeur
    const th = new Image(); th.className = "th"; th.draggable = false; th.src = url("/api/raw", path);
    li.append(th, label);
    li.title = "Cliquer pour insérer dans l'éditeur";
    li.onclick = () => current && insertAtCursor(snippet(path));
  } else {
    li.className = path === current ? "active" : "";
    li.append(icon("file"), label);
    li.onclick = () => openFile(path);
    if (path.endsWith(".typ")) {                    // œil = fichier principal (compilé)
      const isMain = path === main, eye = document.createElement("span");
      eye.className = "eyebtn" + (isMain ? " on" : "");
      eye.title = isMain ? "Fichier principal (compilé)" : "Définir comme fichier principal";
      eye.append(icon(isMain ? "eye" : "eye-off"));
      eye.onclick = e => { e.stopPropagation(); setMain(path); };
      li.append(eye);
    }
  }
  // Glisser-déposer : on peut déposer sur un dossier (ou sur un fichier = son dossier)
  li.draggable = true;
  li.ondragstart = e => { dragging = path; e.dataTransfer.setData("application/x-typst-path", path); e.dataTransfer.effectAllowed = "move"; };
  li.ondragend = () => { dragging = null; clearOver(); };
  li.ondragover = e => { if (!canDrop(target)) return; e.preventDefault(); e.stopPropagation(); li.classList.add("over"); };
  li.ondragleave = e => { if (!li.contains(e.relatedTarget)) li.classList.remove("over"); };
  li.ondrop = e => dropOn(e, target);
  li.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); showMenu(e.clientX, e.clientY, menuFor(path, isDir)); };
  return li;
}

// ---------- Glisser-déposer ----------
const destOf = (src, tdir) => withDir(tdir) + src.split("/").pop();
const canDrop = tdir => dragging && destOf(dragging, tdir) !== dragging && tdir !== dragging && !tdir.startsWith(dragging + "/");
const clearOver = () => document.querySelectorAll(".over").forEach(el => el.classList.remove("over"));
async function dropOn(e, tdir) {
  e.preventDefault(); e.stopPropagation(); clearOver();
  if (!canDrop(tdir)) return;
  const src = dragging; dragging = null;
  collapsed.delete(tdir);
  await movePath(src, destOf(src, tdir));
}
side.ondragover = e => { if (!canDrop("")) return; e.preventDefault(); side.classList.add("over"); };   // zone vide = racine
side.ondragleave = e => { if (!side.contains(e.relatedTarget)) side.classList.remove("over"); };
side.ondrop = e => dropOn(e, "");
// Évite que le navigateur ouvre un fichier lâché en dehors de l'éditeur
window.addEventListener("dragover", e => e.preventDefault());
window.addEventListener("drop", e => e.preventDefault());

// ---------- Message bref (statut Git, projet…) ----------
let toastTimer = 0;
function toast(msg, ms = 3000) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ---------- Dialogues d’erreur et fermeture ----------
function showError(message, title = "Erreur") {
  $("#errtitle").textContent = title; $("#errmsg").textContent = String(message);
  const d = $("#errdlg"); if (!d.open) d.showModal();
}
function askConfirm(title, text) {
  return new Promise(resolve => {
    const d = $("#confirmdlg"); $("#confirmtitle").textContent = title; $("#confirmtext").textContent = text;
    const yes = $("#confirmyes"), no = $("#confirmno");
    const done = value => { d.close(); yes.onclick = no.onclick = null; resolve(value); };
    yes.onclick = () => done(true); no.onclick = () => done(false); d.showModal();
  });
}
async function quitApplication() {
  if (dirty && !confirm("Des modifications ne sont pas encore enregistrées. Quitter quand même ?")) return;
  try { await fetch("/api/quit", { method: "POST" }); } catch (_) { /* le serveur ferme la connexion */ }
  window.close();
  setTimeout(() => { document.title = "Fermer l’onglet"; document.body.innerHTML = "<main style=\"margin:15vh auto;max-width:38rem;padding:2rem;font:16px system-ui;text-align:center\"><h1>Vous pouvez fermer cet onglet</h1></main>"; }, 300);
}
$("#previewToggle").onclick = () => {
  const hidden = appEl.classList.toggle("preview-hidden");
  $("#previewToggle").setAttribute("aria-pressed", String(hidden));
  const label = hidden ? "Afficher l’aperçu PDF" : "Masquer l’aperçu PDF";
  $("#previewToggle").title = label;
  $("#previewToggle").setAttribute("aria-label", label);
  $("#previewToggle use").setAttribute("href", hidden ? "/icons/eye.svg#icon" : "/icons/eye-off.svg#icon");
  requestAnimationFrame(() => { syncPending = true; scheduleSync(); });
};

// ---------- Menu déroulant (barre de menus + clic-droit) ----------
let topOpen = null;
function showMenu(x, y, items) {
  menu.replaceChildren(...items.map(it => {
    if (it === "-") return document.createElement("hr");
    const b = document.createElement("button");
    b.textContent = it[0];
    if (it[1]) b.onclick = () => { hideMenu(); it[1](); }; else b.disabled = true;   // sans action = information
    return b;
  }));
  menu.hidden = false;
  menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + "px";
  menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + "px";
}
function hideMenu() {
  menu.hidden = true; topOpen = null;
  document.querySelectorAll("#tmenu .on").forEach(b => b.classList.remove("on"));
}
document.addEventListener("click", hideMenu);
document.addEventListener("contextmenu", e => { if (!e.target.closest("#files-panel")) hideMenu(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") hideMenu(); });
window.addEventListener("blur", hideMenu);
window.addEventListener("resize", hideMenu);

function menuFor(path, isDir) {
  const common = ["-", ["Renommer / déplacer…", () => rename(path)], ["Supprimer", () => remove(path, isDir)]];
  if (isDir) return [["Nouveau fichier ici…", () => newFile(path)], ["Nouveau dossier ici…", () => newDir(path)], ...common];
  if (isImage(path)) return [...(current ? [["Insérer dans l'éditeur", () => insertAtCursor(snippet(path))]] : []), ...common];
  return [["Ouvrir", () => openFile(path)],
          ...(gitSt?.repo && gst(path) === "M" ? [["Annuler les modifications", () => gitRestoreFile(path)]] : []),
          ...(path.endsWith(".typ") ? [["Définir comme fichier principal", () => setMain(path)]] : []), ...common];
}
side.oncontextmenu = e => {                         // clic-droit dans la zone vide = racine du projet
  e.preventDefault();
  showMenu(e.clientX, e.clientY, [["Nouveau fichier…", () => newFile("")], ["Nouveau dossier…", () => newDir("")]]);
};

// Menus de la barre du haut
const cmd = c => { ed.focus(); document.execCommand(c); };
const filesOn = () => !appEl.classList.contains("nofiles");
const TOP = {
  file: () => [["Nouveau projet…", () => openPicker("new")], ["Ouvrir un projet…", () => openPicker()], "-", ["Sauvegarder le fichier courant", saveCurrent], ["Tout sauvegarder", saveAll], [(localStorage.getItem("typst-autosave") !== "off" ? "✓ " : "    ") + "Sauvegarde automatique (15 min)", toggleAutosave], "-", ["Nouveau fichier…", () => newFile(selDir)],
               ["Nouveau dossier…", () => newDir(selDir)], ["Importer des images…", () => $("#imgin").click()],
               "-", ["Exporter en PDF", exportPdf], "-", ["Quitter l’application", quitApplication]],
  edit: () => [["Annuler", () => cmd("undo")], ["Rétablir", () => cmd("redo")], "-",
               ["Tout sélectionner", () => { ed.focus(); ed.select(); }]],
  view: () => [[(filesOn() && appEl.dataset.side === "files" ? "✓ " : "    ") + "Arborescence", toggleFiles],
               [(wrapLines ? "✓ " : "    ") + "Retour à la ligne  (Alt+Z)", () => setWrapLines(!wrapLines)],
               [(hintsOn ? "✓ " : "    ") + "Autocomplétion", toggleHints], "-", ["Zoom avant", () => zoomBy(.1)],
               ["Zoom arrière", () => zoomBy(-.1)], ["Zoom 100 %", () => setZoom(1)]],
  help: () => [["Raccourcis et astuces", () => $("#help").showModal()], ["Tutoriel Typst (nouvel onglet)", () => window.open("https://typst.app/docs/tutorial/", "_blank", "noopener")]],
};
function openTop(btn) {
  const r = btn.getBoundingClientRect();
  showMenu(r.left, r.bottom + 2, TOP[btn.dataset.m]());
  topOpen = btn;
  document.querySelectorAll("#tmenu button").forEach(b => b.classList.toggle("on", b === btn));
}
document.querySelectorAll("#tmenu button").forEach(b => {
  b.onclick = e => { e.stopPropagation(); topOpen === b && !menu.hidden ? hideMenu() : openTop(b); };
  b.onmouseenter = () => { if (topOpen && !menu.hidden && topOpen !== b) openTop(b); };   // survol = change de menu
});

// ---------- Rail, panneaux redimensionnables, zoom ----------
// La colonne latérale affiche soit l'arborescence ("files"), soit l'assistant ("ai").
function setSide(name, visible) {
  appEl.dataset.side = name; appEl.classList.toggle("nofiles", !visible);
  localStorage.setItem("typst-nofiles", visible ? "" : "1");
  document.querySelectorAll("#rail [data-side]").forEach(b => b.classList.toggle("on", visible && b.dataset.side === name));
}
const showSide = name => setSide(name, !(filesOn() && appEl.dataset.side === name));   // re-clic = masquer
const toggleFiles = () => showSide("files");
setSide("files", !localStorage.getItem("typst-nofiles"));
$("#railfiles").onclick = toggleFiles;
$("#railcompile").onclick = () => showSide("compile");
$("#railhelp").onclick = () => $("#help").showModal();


const sizes = { wf: +localStorage.getItem("typst-wf") || 260, wp: +localStorage.getItem("typst-wp") || Math.round(innerWidth * 0.4) };
const applySizes = () => { for (const k in sizes) document.documentElement.style.setProperty("--" + k, sizes[k] + "px"); };
function dragGrip(grip, key, sign, min, max) {
  grip.onpointerdown = e => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX, v0 = sizes[key];
    grip.onpointermove = ev => { sizes[key] = Math.max(min, Math.min(max(), v0 + sign * (ev.clientX - x0))); applySizes(); };
    grip.onpointerup = () => { grip.onpointermove = grip.onpointerup = null; localStorage.setItem("typst-" + key, sizes[key]); };
  };
}
dragGrip($("#grip1"), "wf", 1, 250, () => Math.min(520, innerWidth - 56 - 10 - 280 - 10 - 240));
dragGrip($("#grip2"), "wp", -1, 240, () => Math.max(240, innerWidth - 56 - (filesOn() ? Math.max(250, sizes.wf) : 0) - 280 - 20));
applySizes();

let zoom = 1;
function setZoom(z, point = null) {
  const rect = prev.getBoundingClientRect(), style = getComputedStyle(prev);
  const padX = parseFloat(style.paddingLeft) || 0, padY = parseFloat(style.paddingTop) || 0;
  const localX = point ? point.x - rect.left : prev.clientWidth / 2;
  const localY = point ? point.y - rect.top : prev.clientHeight / 2;
  const oldOriginX = padX + Math.max(0, (prev.clientWidth - 2 * padX) * (1 - zoom) / 2);
  const baseX = (prev.scrollLeft + localX - oldOriginX) / zoom;
  const baseY = (prev.scrollTop + localY - padY) / zoom;
  zoom = Math.max(.3, Math.min(3, Math.round(z * 100) / 100));
  prev.style.setProperty("--zoom", zoom); $("#zval").textContent = Math.round(zoom * 100) + "%";
  localStorage.setItem("typst-zoom", zoom);
  const newOriginX = padX + Math.max(0, (prev.clientWidth - 2 * padX) * (1 - zoom) / 2);
  prev.scrollLeft = baseX * zoom + newOriginX - localX;
  prev.scrollTop = baseY * zoom + padY - localY;
}
const zoomBy = (d, point = null) => setZoom(zoom + d, point);
$("#zin").onclick = () => zoomBy(.1); $("#zout").onclick = () => zoomBy(-.1); $("#zval").onclick = () => setZoom(1);
prev.addEventListener("wheel", e => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? .1 : -.1, { x: e.clientX, y: e.clientY }); } }, { passive: false });
setZoom(+localStorage.getItem("typst-zoom") || 1);

// ---------- Actions sur les fichiers ----------
async function openFile(name) {
  try {
    if (current && current !== name && dirty) { clearTimeout(timer); await compile(); }
    ed.value = await (await api(url("/api/file", name))).text();
    current = name; dirty = false; selDir = dirOf(name); sync(); refresh(); compile();
  } catch (e) { showError("Impossible d’ouvrir ce fichier : " + e.message); }
}

const newFile = dir => startInline(dir, "file", ".typ", 0);   // « .typ » présaisi, curseur avant l'extension
const newDir = dir => startInline(dir, "dir", "", 0);
function setMain(path) {
  main = path; localStorage.setItem("typst-main:" + root, main); refresh(); compile();
}
$("#new").onclick = () => newFile(selDir);
$("#newdir").onclick = () => newDir(selDir);
$("#imgbtn").onclick = () => $("#imgin").click();
$("#more").onclick = e => {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [["Nouveau fichier…", () => newFile(selDir)], ["Nouveau dossier…", () => newDir(selDir)],
                                  ["Importer des images…", () => $("#imgin").click()], "-",
                                  ["Nouveau projet…", () => openPicker("new")], ["Ouvrir un projet…", () => openPicker()]]);
};

async function remove(path, isDir) {
  if (!confirm(isDir ? `Supprimer le dossier ${path} et tout son contenu ?` : `Supprimer ${path} ?`)) return;
  clearTimeout(timer); await inflight;             // évite qu'une compilation recrée le fichier
  await api(url("/api/file", path), { method: "DELETE" });
  if (current && (current === path || current.startsWith(path + "/"))) { current = null; ed.value = ""; sync(); }
  if (selDir === path || selDir.startsWith(path + "/")) selDir = "";
  await refresh(); compile();
}

// Déplace/renomme (menu et glisser-déposer) puis met à jour l'état local.
async function movePath(path, to) {
  clearTimeout(timer); await inflight;
  try { await api(`/api/move?from=${enc(path)}&to=${enc(to)}`, { method: "POST" }); }
  catch (e) { showError(e.message, "Déplacement impossible"); return; }
  const remap = p => (p === path ? to : p.startsWith(path + "/") ? to + p.slice(path.length) : p);
  current = current && remap(current); main = remap(main); selDir = remap(selDir);
  localStorage.setItem("typst-main:" + root, main);
  for (const c of [...collapsed]) if (remap(c) !== c) { collapsed.delete(c); collapsed.add(remap(c)); }
  await refresh(); compile();
}
async function rename(path) {
  const to = clean(prompt("Nouveau chemin (peut changer de dossier)", path) || "");
  if (to && to !== path) await movePath(path, to);
}

// ---------- Accueil : projets récents et épinglés ----------
const HOME_RECENT = "typst-recent-projects", HOME_PINNED = "typst-pinned-projects";
const homeEl = $("#home-screen");
function readHomeList(key) {
  try { const value = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(value) ? value.filter(x => typeof x === "string") : []; }
  catch (_) { return []; }
}
function homeLabel(path) { return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path; }
function recordHomeRecent(path) {
  if (!path) return;
  const recent = [path, ...readHomeList(HOME_RECENT).filter(x => x !== path)].slice(0, 20);
  localStorage.setItem(HOME_RECENT, JSON.stringify(recent)); renderHome();
}
function toggleHomePin(path) {
  const pins = readHomeList(HOME_PINNED), next = pins.includes(path) ? pins.filter(x => x !== path) : [path, ...pins];
  localStorage.setItem(HOME_PINNED, JSON.stringify(next)); renderHome();
}
function projectCard(path, pinned) {
  const card = document.createElement("article"); card.className = "home-card"; card.tabIndex = 0;
  const mark = document.createElement("span"); mark.className = "home-card-icon"; mark.textContent = "▤";
  const info = document.createElement("span"); info.className = "home-card-info";
  const name = document.createElement("b"); name.textContent = homeLabel(path);
  const location = document.createElement("small"); location.textContent = path;
  info.append(name, location);
  const pin = document.createElement("button"); pin.className = "home-pin"; pin.type = "button"; pin.title = pinned ? "Désépingler" : "Épingler"; pin.setAttribute("aria-label", pin.title); pin.textContent = pinned ? "★" : "☆";
  pin.onclick = e => { e.stopPropagation(); toggleHomePin(path); };
  card.append(mark, info, pin); card.onclick = () => openHomeProject(path);
  card.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openHomeProject(path); } };
  return card;
}
function renderHome() {
  if (!homeEl) return;
  const pins = readHomeList(HOME_PINNED), recent = readHomeList(HOME_RECENT).filter(path => !pins.includes(path));
  const pinnedHost = $("#home-pinned"), recentHost = $("#home-recent");
  pinnedHost.replaceChildren(); recentHost.replaceChildren();
  if (pins.length) {
    const title = document.createElement("h3"); title.className = "home-grid-title"; title.textContent = "ÉPINGLÉS"; pinnedHost.append(title);
    pins.forEach(path => pinnedHost.append(projectCard(path, true)));
  }
  if (recent.length) {
    const title = document.createElement("h3"); title.className = "home-grid-title"; title.textContent = "RÉCEMMENT OUVERTS"; recentHost.append(title);
    recent.forEach(path => recentHost.append(projectCard(path, false)));
  }
  $("#home-count").textContent = `${pins.length + recent.length} projet${pins.length + recent.length === 1 ? "" : "s"}`;
  $("#home-empty").hidden = pins.length + recent.length > 0;
}
function showHome() { renderHome(); homeEl.hidden = false; }
async function openHomeProject(path) {
  try { await switchProject("/api/open-path", { path }); homeEl.hidden = true; }
  catch (e) { showError(e.message, "Ouverture du projet impossible"); }
}
$("#home-open").onclick = () => openPicker();
$("#home-back").onclick = async () => {
  try { if (current && dirty) await saveCurrent(); showHome(); }
  catch (e) { showError(e.message, "Enregistrement impossible"); }
};

// ---------- Navigateur de dossiers côté serveur (aucun téléversement) ----------
let pickMode = "open";                             // "open" = ouvrir un dossier, "new" = créer un projet dedans
let browsePath = "", browseFolders = [], browseVisible = [], browseRecent = [], browsePlaces = [], browseIndex = -1;
const pathEsc = p => encodeURIComponent(p);
function renderCrumbs(path) {
  const host = $("#path-crumbs"), parts = path.split(/[\\/]/).filter(Boolean), sep = path.includes("\\") ? "\\" : "/";
  const rootPart = path.startsWith("/") ? "/" : (parts.shift() || "") + sep;
  const nodes = [];
  const rootBtn = document.createElement("button"); rootBtn.textContent = rootPart; rootBtn.onclick = () => browseTo(rootPart); nodes.push(rootBtn);
  let cur = rootPart;
  for (const part of parts) { cur = cur === rootPart ? cur + part : cur.replace(/[\\/]$/, "") + sep + part; const crumbPath=cur; const b=document.createElement("button"); b.textContent=part; b.onclick=()=>browseTo(crumbPath); nodes.push(document.createTextNode(" / "),b); }
  host.replaceChildren(...nodes); $("#projectpath").value = path;
}
function renderFolders() {
  const host=$("#folder-list"), q=$("#folder-search").value.trim().toLocaleLowerCase();
  const items=browseVisible=browseFolders.filter(x=>x.name.toLocaleLowerCase().includes(q));
  $("#folder-count").textContent=`${items.length} dossier${items.length===1?"":"s"}`;
  if (!items.length) { host.innerHTML='<div class="browser-empty">Aucun dossier correspondant</div>'; browseIndex=-1; return; }
  host.replaceChildren(...items.map((it,i)=>{const b=document.createElement("button");b.type="button";b.className="folder-card"+(browseIndex===i?" selected":"");b.setAttribute("role","option");b.setAttribute("aria-selected",String(browseIndex===i));b.innerHTML='<span class="folder-glyph">▰</span><span class="folder-name"></span><span class="folder-chevron">›</span>';b.querySelector('.folder-name').textContent=it.name;b.onclick=()=>{browseIndex=i;host.querySelectorAll(".folder-card").forEach((node,j)=>{node.classList.toggle("selected",j===i);node.setAttribute("aria-selected",String(j===i));});};b.ondblclick=()=>browseTo(it.path);return b;}));
}
async function browseTo(path) {
  try {
    const hidden=$("#show-hidden").checked, data=await (await api(`/api/browse?path=${pathEsc(path)}&hidden=${hidden?1:0}`)).json();
    browsePath=data.path; browseFolders=data.folders; browseIndex=-1; renderCrumbs(data.path); renderFolders();
    $("#browser-status").textContent=data.truncated?"Liste limitée aux 5 000 premiers dossiers":pickMode==="new"?"Le projet sera créé dans ce dossier":"Double-cliquez pour parcourir · Entrée pour ouvrir";
    $("#projectpath").hidden=true;
    $(".browser-content")?.scrollTo(0,0);
  } catch(e) { $("#browser-status").textContent=e.message; }
}
function renderPlaces() {
  const host=$("#places"), groups=[["Emplacements",browsePlaces],["Récents",browseRecent]];
  host.replaceChildren(...groups.flatMap(([label,items])=>{const h=document.createElement("div");h.className="place-group-title";h.textContent=label;return [h,...items.map(x=>{const b=document.createElement("button");b.className="place-item"+(browsePath===x.path?" active":"");b.innerHTML=`<span>${x.icon==="recent"?"◷":x.icon==="drive"?"▣":"⌂"}</span>`;const t=document.createElement("span");t.textContent=x.label;b.append(t);b.title=x.path;b.onclick=()=>browseTo(x.path);return b;})];}));
}
async function openPicker(mode = "open") {
  pickMode = mode; const isNew = mode === "new";
  $("#projecttitle").textContent = isNew ? "Nouveau projet" : "Ouvrir un dossier";
  $("#projectopen").textContent = isNew ? "Créer le projet" : "Ouvrir ce dossier";
  $("#newproj").hidden = !isNew; $("#newprojname").value = "";
  try { const data=await (await api("/api/places")).json(); browsePlaces=data.places; browseRecent=data.recent; renderPlaces();
    const initial=root||browsePlaces.find(x=>x.id==="home")?.path||"/"; $("#folder-search").value=""; $("#show-hidden").checked=false; $("#projectdlg").showModal(); await browseTo(initial); $(isNew ? "#newprojname" : "#folder-search").focus();
  } catch(e) { showError(e.message,"Ouverture du navigateur impossible"); }
}
$("#projectcancel").onclick=()=>$("#projectdlg").close();
$("#folder-search").oninput=()=>{browseIndex=-1;renderFolders();};
$("#show-hidden").onchange=()=>browseTo(browsePath);
$("#path-edit").onclick=()=>{const x=$("#projectpath");x.hidden=false;x.focus();x.select();};
$("#path-go").onclick=()=>browseTo($("#projectpath").value.trim());
$("#projectpath").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();browseTo(e.currentTarget.value.trim());}};
$("#folder-list").tabIndex=0;
$("#folder-list").onkeydown=e=>{if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();e.stopPropagation();browseIndex=Math.max(0,Math.min(browseFolders.length-1,browseIndex+(e.key==="ArrowDown"?1:-1)));renderFolders();$("#folder-list").children[browseIndex]?.focus();}else if(e.key==="Enter"){e.preventDefault();const f=browseVisible[browseIndex];if(f)browseTo(f.path);else openSelected();}else if(e.key==="Backspace"){e.preventDefault();browseTo(browsePath.replace(/[\\/][^\\/]+[\\/]?$/,"")||"/");}};
async function openSelected(){
  const path=$("#projectpath").value.trim()||browsePath; if(!path) return;
  if (pickMode === "new") {                         // crée <dossier courant>/<nom> avec un main.typ
    const name = $("#newprojname").value.trim();
    if (!name) { $("#browser-status").textContent = "Indiquez le nom du projet."; return $("#newprojname").focus(); }
    try { await switchProject("/api/new-project", { parent: path, name }); $("#projectdlg").close(); toast("Projet « " + name + " » créé"); }
    catch (e) { $("#browser-status").textContent = e.message; }
    return;
  }
  try{$("#projectdlg").close();await switchProject("/api/open-path",{path});}catch(e){showError(e.message,"Ouverture du projet impossible");}
}
$("#projectopen").onclick=openSelected;
$("#projectdlg").onkeydown=e=>{if(e.key==="Enter"&&e.target!==$("#projectpath")){e.preventDefault();const focused=document.activeElement?.closest(".folder-card");if(focused){browseTo(browseVisible[[...$("#folder-list").children].indexOf(focused)].path);}else openSelected();}else if(e.key==="ArrowDown"&&document.activeElement!==$("#folder-list")){ $("#folder-list").focus(); }};
async function switchProject(urlPath, body) {
  clearTimeout(timer); if (current && dirty) await compile();
  await api(urlPath, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  current = null; dirty = false; sig = ""; await refresh();
  if (main.endsWith(".typ") && files.includes(main)) await openFile(main); else await compile();
  recordHomeRecent(root);
  homeEl.hidden = true;
  await gitReload?.(false).catch(() => {});
}

// ---------- Images ----------
const snippet = path => `#image("/${path}", width: 80%)\n`;   // chemin depuis la racine du projet

async function uploadImage(file, fallbackName) {
  const base = (file.name || fallbackName).replace(/[^\w.\-]+/g, "_");
  let path = "images/" + base;
  if (files.includes(path)) path = "images/" + Date.now() + "-" + base;   // évite d'écraser
  await api(url("/api/file", path), { method: "PUT", body: file });
  await refresh();
  if (current) insertAtCursor(snippet(path));
}
async function uploadAll(list) {
  for (const f of list) if (f.type.startsWith("image/")) {
    const ext = f.type.split("/")[1].replace("jpeg", "jpg").replace("svg+xml", "svg");
    await uploadImage(f, `capture-${Date.now()}.${ext}`);
  }
}
$("#imgin").onchange = e => { uploadAll([...e.target.files]); e.target.value = ""; };
ed.addEventListener("dragover", e => e.preventDefault());
ed.addEventListener("drop", e => {                  // glisser-déposer d'images depuis le bureau
  if (!e.dataTransfer.files.length) return;
  e.preventDefault(); uploadAll([...e.dataTransfer.files]);
});
ed.addEventListener("paste", e => {                 // coller une capture d'écran
  const imgs = [...e.clipboardData.files].filter(f => f.type.startsWith("image/"));
  if (imgs.length) { e.preventDefault(); uploadAll(imgs); }
});

// ---------- Compilation ----------
function renderCompileResult(ok, log, fallback = "") {
  const text = String(log || fallback || "").trim();
  const blocks = text ? text.split(/(?=^(?:error|warning):)/im).map(x => x.trim()).filter(Boolean) : [];
  const hasErrors = !ok;
  railCompile.classList.toggle("has-errors", hasErrors);
  compileFace.setAttribute("href", hasErrors ? "/icons/bothered.svg#icon" : "/icons/serene.svg#icon");
  const label = hasErrors ? "Compilation : erreurs détectées" : blocks.length ? "Compilation : avertissements" : "Compilation : aucune erreur";
  railCompile.title = label; railCompile.setAttribute("aria-label", label);
  compileItems.replaceChildren();
  if (!blocks.length && ok) {
    const li = document.createElement("li"); li.className = "compile-ok"; li.textContent = "Aucune erreur";
    compileItems.append(li); return;
  }
  if (!blocks.length) blocks.push(fallback || "Erreur de compilation (aucun détail fourni)");
  for (const block of blocks) {
    const li = document.createElement("li");
    li.className = /^warning:/i.test(block) ? "compile-warning" : "compile-error";
    li.textContent = block;
    const loc = block.match(/(?:^|\s)([^\s:]+(?:\/[^\s:]+)*\.typ):(\d+)(?::\d+)?/m);
    if (loc) { li.dataset.file = loc[1]; li.dataset.line = loc[2]; li.title = "Cliquer pour aller à la ligne " + loc[2]; }
    compileItems.append(li);
  }
}
compileItems.onclick = e => {
  const item = e.target.closest("li[data-line]");
  if (!item || !current) return;
  const sameFile = item.dataset.file === current || item.dataset.file.endsWith("/" + current) || item.dataset.file.split("/").pop() === current.split("/").pop();
  if (!sameFile) return;
  const line = Math.max(1, Number(item.dataset.line));
  const lines = ed.value.split("\n"), start = lines.slice(0, line - 1).reduce((n, part) => n + part.length + 1, 0);
  ed.focus(); ed.setSelectionRange(start, start + (lines[line - 1] || "").length);
  ed.scrollTop = (line - 1) * 18;
};
function compile() { const p = doCompile(); inflight = p; return p; }
async function doCompile() {
  const id = ++seq;
  try {
    const r = await (await api("/api/compile", {
      method: "POST",
      body: JSON.stringify({ main, file: current, content: current ? ed.value : null }),
    })).json();
    if (id !== seq) return;                         // réponse obsolète
    logEl.hidden = true;
    logEl.textContent = r.log;
    logEl.className = r.ok ? "warn" : "";
    renderCompileResult(r.ok, r.log);
    if (r.ok) {                                     // en cas d'erreur, on garde l'aperçu précédent
      prev.querySelectorAll("img").forEach(i => URL.revokeObjectURL(i.src));
      prev.replaceChildren(...r.pages.map(svg => {
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        return img;
      }));
    }
  } catch (e) { if (id !== seq) return; renderCompileResult(false, "", e.message); }
}

// Sauvegarde explicite et automatique : la compilation écrit l'éditeur courant.
async function saveCurrent() { if (!current) return; clearTimeout(timer); await compile(); dirty = false; }
async function saveAll() {
  if (current) await saveCurrent();
  else await inflight;
  // Les fichiers hors éditeur sont déjà persistés par les opérations de l'IDE.
}
let autosaveHandle = null;
function toggleAutosave() {
  const enabled = localStorage.getItem("typst-autosave") !== "off";
  localStorage.setItem("typst-autosave", enabled ? "off" : "on"); setupAutosave();
}
function setupAutosave() {
  clearInterval(autosaveHandle);
  if (localStorage.getItem("typst-autosave") === "off") return;
  autosaveHandle = setInterval(() => { if (dirty && current) saveCurrent().catch(e => showError(e.message, "Sauvegarde automatique")); }, 15 * 60 * 1000);
}
setupAutosave();
async function gitRestoreFile(path) {
  if (!await askConfirm("Annuler les modifications", `Restaurer « ${path} » à la version du dernier commit ? Cette action est irréversible.`)) return;
  try {
    clearTimeout(timer); if (current === path && dirty) await compile();
    await api(`/api/git/restore?path=${enc(path)}`, { method: "POST" });
    if (current === path) { ed.value = await (await api(url("/api/file", path))).text(); dirty = false; sync(); }
    await refresh(); await compile();
  } catch (e) { showError(e.message, "Restauration Git impossible"); }
}

// ---------- Export ----------
async function exportPdf() {
  clearTimeout(timer);
  try {
    const name = (main.split("/").pop() || "document").replace(/\.typ$/i, "") + ".pdf";
    let savePromise = null;
    if (window.showSaveFilePicker) {
      savePromise = showSaveFilePicker({ suggestedName: name, types: [{ description: "Document PDF", accept: { "application/pdf": [".pdf"] } }] });
      savePromise.catch(() => {});
    }
    await compile();
    let response;
    try { response = await api("/api/pdf?main=" + enc(main)); }
    catch (e) { renderCompileResult(false, e.message); return; }
    const blob = await response.blob();
    if (savePromise) {
      try { const handle = await savePromise, stream = await handle.createWritable(); await stream.write(blob); await stream.close(); return; }
      catch (e) { if (e.name === "AbortError") return; throw e; }
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) {
    showError(e.message, "Export PDF impossible");
  }
}
$("#pdf").onclick = exportPdf;

// ---------- Démarrage et surveillance du disque ----------
refresh().then(() => { recordHomeRecent(root); showHome(); });
setInterval(() => { if (!document.hidden && !dragging && !pending && !document.body.classList.contains("ai-generating")) refresh(true).catch(() => {}); }, 2000);
window.addEventListener("focus", () => { if (!dragging && !pending) refresh(true).catch(() => {}); });
window.addEventListener("unhandledrejection", e => showError(e.reason?.message || String(e.reason), "Erreur"));
