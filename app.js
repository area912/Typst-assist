/* Dernière modification : 10/12/2026 19:49 */
/* Logique client : menus, arborescence, éditeur, compilation, zoom et panneaux. */
const $ = s => document.querySelector(s);
const ed = $("#editor"), hl = $("#hl"), ln = $("#ln"), curEl = $("#curline"), prev = $("#preview"),
      logEl = $("#log"), listEl = $("#files"), side = $("#files-panel"), statusEl = $("#status"),
      menu = $("#menu"), crumbEl = $("#crumb"), appEl = $("#app");
let files = [], dirs = [], gitSt = null, root = null, sig = "", current = null, main = "main.typ";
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
function icon(name, cls = "") {                     // icône du sprite défini dans index.html
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), u = document.createElementNS(ns, "use");
  s.setAttribute("class", "ic " + cls); u.setAttribute("href", "#i-" + name); s.append(u);
  return s;
}

// ---------- Éditeur : couche colorée, numéros de ligne, ligne courante, parenthèse liée ----------
const LH = 18, PADY = 8;                            // doivent correspondre au CSS (line-height, padding)
let lines = 0, curLine = 1;
let wrapLines = localStorage.getItem("typst-wrap-lines") === "1";
function syncScroll() {
  hl.scrollTop = ln.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft;
  curEl.style.transform = `translateY(${PADY + (curLine - 1) * LH - ed.scrollTop}px)`;
}
function sync() {
  raf = 0;
  const t = ed.value, a = ed.selectionStart;
  const marks = a === ed.selectionEnd && document.activeElement === ed ? matchBracket(t, a) : [];
  hl.innerHTML = highlight(t, marks);
  const n = t.split("\n").length;
  if (n !== lines) { lines = n; ln.textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n"); }
  curLine = t.slice(0, a).split("\n").length;
  syncScroll();
}
const scheduleSync = () => { if (!raf) raf = requestAnimationFrame(sync); };
function onInput() { scheduleSync(); clearTimeout(timer); timer = setTimeout(compile, 400); }
function setWrapLines(on) {
  wrapLines = !!on;
  $("#edwrap").classList.toggle("wrap-lines", wrapLines);
  const button = $("#wrapToggle");
  button.setAttribute("aria-pressed", String(wrapLines));
  button.textContent = wrapLines ? "↵ Retour ✓" : "↵ Retour";
  localStorage.setItem("typst-wrap-lines", wrapLines ? "1" : "0");
  scheduleSync();
}
$("#wrapToggle").onclick = () => setWrapLines(!wrapLines);
setWrapLines(wrapLines);

ed.addEventListener("input", onInput);
["keyup", "mouseup", "focus", "blur"].forEach(ev => ed.addEventListener(ev, scheduleSync));
document.addEventListener("selectionchange", () => { if (document.activeElement === ed) scheduleSync(); });
ed.addEventListener("scroll", syncScroll);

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
const ACTIONS = {
  bold: () => wrapSel("*", "*"), italic: () => wrapSel("_", "_"), underline: () => wrapSel("#underline[", "]"),
  heading: () => editLines(l => { const n = (/^(=+) /.exec(l) || [])[1]?.length || 0; return n === 0 ? "= " + l : n >= 3 ? l.slice(n + 1) : "=" + l; }),
  bullets: () => togglePrefix("- "), numbers: () => togglePrefix("+ "),
  math: () => wrapSel("$", "$"),
  code: () => (ed.value.slice(ed.selectionStart, ed.selectionEnd).includes("\n") ? wrapSel("```\n", "\n```") : wrapSel("`", "`")),
  ref: () => { ed.focus(); ins("@"); },
};
$("#etb").addEventListener("mousedown", e => e.preventDefault());   // garde le focus et la sélection
$("#etb").addEventListener("click", e => { const b = e.target.closest("button"); if (b && current) ACTIONS[b.dataset.act](); });

ed.addEventListener("keydown", e => {
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey, k = e.key.toLowerCase();
  if (e.altKey && !e.ctrlKey && !e.metaKey && k === "z") {
    e.preventDefault(); setWrapLines(!wrapLines);
  } else if (e.key === "Tab") {
    e.preventDefault(); document.execCommand("insertText", false, "  ");
  } else if (mod && k === "s") {
    e.preventDefault(); clearTimeout(timer); compile();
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
    current = null; ed.value = ""; sync(); selDir = ""; collapsed.clear(); prev.replaceChildren();
    main = localStorage.getItem("typst-main:" + root) || "main.typ";
  }
  files = d.files; dirs = d.dirs; gitSt = d.git;
  const oldMain = main;
  if (!files.includes(main) && files.length) main = files.find(f => f.endsWith(".typ")) || files[0];
  if (selDir && !dirs.includes(selDir)) selDir = "";
  let gone = false;
  if (current && !files.includes(current)) {        // fichier ouvert supprimé hors de l'IDE
    current = null; ed.value = ""; sync(); gone = true;
    statusEl.textContent = "Fichier supprimé sur le disque";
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
  (function walk(n, prefix, depth) {                // dossiers d'abord, puis fichiers
    for (const name of Object.keys(n.dirs).sort()) {
      const path = prefix + name;
      rows.push(row(path, true, depth));
      if (!collapsed.has(path)) walk(n.dirs[name], path + "/", depth + 1);
    }
    for (const f of n.files.sort()) rows.push(row(f, false, depth));
  })(tree, "", 0);
  listEl.replaceChildren(...rows);
  crumb();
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
  file: () => [["Ouvrir un projet…", openPicker], "-", ["Nouveau fichier…", () => newFile(selDir)],
               ["Nouveau dossier…", () => newDir(selDir)], ["Importer des images…", () => $("#imgin").click()],
               "-", ["Exporter en PDF", exportPdf]],
  edit: () => [["Annuler", () => cmd("undo")], ["Rétablir", () => cmd("redo")], "-",
               ["Tout sélectionner", () => { ed.focus(); ed.select(); }]],
  view: () => [[(filesOn() && appEl.dataset.side === "files" ? "✓ " : "    ") + "Arborescence", toggleFiles], "-", ["Zoom avant", () => zoomBy(.1)],
               ["Zoom arrière", () => zoomBy(-.1)], ["Zoom 100 %", () => setZoom(1)]],
  help: () => [["Raccourcis et astuces", () => $("#help").showModal()]],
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
$("#railhelp").onclick = () => $("#help").showModal();
$("#back").onclick = () => openPicker();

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
    ed.value = await (await api(url("/api/file", name))).text();
    current = name; selDir = dirOf(name); sync(); refresh(); compile();
  } catch (e) { alert("Impossible d'ouvrir ce fichier : " + e.message); }
}

async function newFile(dir) {
  const name = clean(prompt("Chemin du fichier (ex. chapitres/intro.typ)", withDir(dir)) || "");
  if (!name) return;
  if (!files.includes(name)) await api(url("/api/file", name), { method: "PUT", body: "" });   // pas d'écrasement
  await refresh(); openFile(name);
}
async function newDir(dir) {
  const name = clean(prompt("Nom du dossier (ex. chapitres/annexes)", withDir(dir)) || "");
  if (!name) return;
  await api(url("/api/mkdir", name), { method: "POST" });
  selDir = name; collapsed.delete(name); refresh();
}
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
                                  ["Importer des images…", () => $("#imgin").click()], "-", ["Ouvrir un projet…", openPicker]]);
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
  catch (e) { alert(e.message); return; }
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

// ---------- Ouverture de projet ----------
const dlg = $("#picker"), pickList = $("#picklist"), pickPath = $("#pickpath"), pickErr = $("#pickerr");
let pickCur = "";
function openPicker() { dlg.showModal(); browse(root || ""); }
async function browse(path) {
  try {
    const d = await (await api("/api/browse?path=" + enc(path))).json();
    pickCur = d.path; pickPath.value = d.path; pickErr.textContent = "";
    const entry = (txt, p, typ) => {
      const li = document.createElement("li");
      li.textContent = txt; li.className = typ ? "typ" : ""; li.onclick = () => browse(p);
      return li;
    };
    pickList.replaceChildren(...(d.parent ? [entry("⬑ ..", d.parent)] : []),
                             ...d.dirs.map(x => entry("📁 " + x.name, x.path, x.typst)));
    $("#pickopen").textContent = d.typst ? "Ouvrir ce projet" : "Ouvrir ce dossier";
  } catch (e) { pickErr.textContent = e.message; }
}
pickPath.onkeydown = e => { if (e.key === "Enter") browse(pickPath.value); };
$("#pickcancel").onclick = () => dlg.close();
$("#pickopen").onclick = async () => {
  try {
    clearTimeout(timer); if (current) await compile();    // sauvegarde avant de quitter le projet
    await api("/api/open?path=" + enc(pickCur), { method: "POST" });
  } catch (e) { pickErr.textContent = e.message; return; }
  dlg.close();
  await refresh();                                        // détecte le changement de projet
  if (main.endsWith(".typ") && files.includes(main)) openFile(main); else compile();
};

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
function compile() { const p = doCompile(); inflight = p; return p; }
async function doCompile() {
  const id = ++seq;
  statusEl.textContent = "Compilation…";
  try {
    const r = await (await api("/api/compile", {
      method: "POST",
      body: JSON.stringify({ main, file: current, content: current ? ed.value : null }),
    })).json();
    if (id !== seq) return;                         // réponse obsolète
    logEl.hidden = !r.log.trim();
    logEl.textContent = r.log;
    logEl.className = r.ok ? "warn" : "";
    statusEl.textContent = r.ok ? "✓ OK" : "✗ Erreur";
    if (r.ok) {                                     // en cas d'erreur, on garde l'aperçu précédent
      prev.querySelectorAll("img").forEach(i => URL.revokeObjectURL(i.src));
      prev.replaceChildren(...r.pages.map(svg => {
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        return img;
      }));
    }
  } catch (e) { statusEl.textContent = "✗ " + e.message; }
}

// ---------- Export ----------
async function exportPdf() {
  clearTimeout(timer);
  await compile();                                  // sauvegarde l'état actuel
  location.href = "/api/pdf?main=" + enc(main);
}
$("#pdf").onclick = exportPdf;

// ---------- Démarrage et surveillance du disque ----------
refresh().then(() => { if (main.endsWith(".typ") && files.includes(main)) openFile(main); else compile(); });
setInterval(() => { if (!document.hidden && !dragging) refresh(true).catch(() => {}); }, 2000);
window.addEventListener("focus", () => { if (!dragging) refresh(true).catch(() => {}); });
