/* Logique client : arborescence (auto-actualisée, glisser-déposer, clic-droit), projets, éditeur, images,
   compilation live, export PDF.
   Dernière modification : 2026-12-09 22:41 UTC */
const $ = s => document.querySelector(s);
const ed = $("#editor"), hl = $("#hl"), prev = $("#preview"), logEl = $("#log"), listEl = $("#files"),
      side = $("aside"), statusEl = $("#status"), menu = $("#menu"), projEl = $("#proj");
let files = [], dirs = [], root = null, sig = "", current = null, main = "main.typ";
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

// ---------- Éditeur : couche colorée + parenthèse liée ----------
function sync() {
  raf = 0;
  const t = ed.value, a = ed.selectionStart;
  const marks = a === ed.selectionEnd && document.activeElement === ed ? matchBracket(t, a) : [];
  hl.innerHTML = highlight(t, marks);
  hl.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft;
}
const scheduleSync = () => { if (!raf) raf = requestAnimationFrame(sync); };
function onInput() { scheduleSync(); clearTimeout(timer); timer = setTimeout(compile, 400); }

ed.addEventListener("input", onInput);
["keyup", "mouseup", "focus", "blur"].forEach(ev => ed.addEventListener(ev, scheduleSync));
document.addEventListener("selectionchange", () => { if (document.activeElement === ed) scheduleSync(); });
ed.addEventListener("scroll", () => { hl.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft; });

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
ed.addEventListener("keydown", e => {
  if (e.key === "Tab") {
    e.preventDefault(); document.execCommand("insertText", false, "  ");
  } else if ((e.ctrlKey || e.metaKey) && e.key === "s") {
    e.preventDefault(); clearTimeout(timer); compile();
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
    root = d.root; projEl.textContent = root.split("/").pop() || root; projEl.title = root;
    current = null; ed.value = ""; sync(); selDir = ""; collapsed.clear(); prev.replaceChildren();
    main = localStorage.getItem("typst-main:" + root) || "main.typ";
  }
  files = d.files; dirs = d.dirs;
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
}

function row(path, isDir, depth) {
  const li = document.createElement("li"), label = document.createElement("span");
  const name = path.split("/").pop(), target = isDir ? path : dirOf(path);
  li.style.paddingLeft = 8 + depth * 14 + "px";
  if (isDir) {
    li.className = "dir" + (path === selDir ? " sel" : "");
    label.textContent = (collapsed.has(path) ? "▸ " : "▾ ") + name;
    li.onclick = () => { collapsed.has(path) ? collapsed.delete(path) : collapsed.add(path); selDir = path; renderTree(); };
  } else if (isImage(path)) {                       // image : miniature, clic = insérer dans l'éditeur
    const th = new Image(); th.className = "th"; th.src = url("/api/raw", path);
    li.append(th); label.textContent = name;
    li.title = "Cliquer pour insérer dans l'éditeur";
    li.onclick = () => current && insertAtCursor(snippet(path));
  } else {
    li.className = path === current ? "active" : "";
    label.textContent = (path === main ? "★ " : "") + name;
    li.onclick = () => openFile(path);
  }
  li.append(label);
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

// ---------- Menu contextuel (clic-droit) ----------
function showMenu(x, y, items) {
  menu.replaceChildren(...items.map(it => {
    if (it === "-") return document.createElement("hr");
    const b = document.createElement("button");
    b.textContent = it[0]; b.onclick = () => { hideMenu(); it[1](); };
    return b;
  }));
  menu.hidden = false;
  menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + "px";
  menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + "px";
}
const hideMenu = () => { menu.hidden = true; };
document.addEventListener("click", hideMenu);
document.addEventListener("contextmenu", e => { if (!e.target.closest("aside")) hideMenu(); });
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
$("#setmain").onclick = () => current && setMain(current);

async function remove(path, isDir) {
  if (!confirm(isDir ? `Supprimer le dossier ${path} et tout son contenu ?` : `Supprimer ${path} ?`)) return;
  clearTimeout(timer); await inflight;             // évite qu'une compilation recrée le fichier
  await api(url("/api/file", path), { method: "DELETE" });
  if (current && (current === path || current.startsWith(path + "/"))) { current = null; ed.value = ""; sync(); }
  if (selDir === path || selDir.startsWith(path + "/")) selDir = "";
  await refresh(); compile();
}

// Déplace/renomme (utilisé par le menu et par le glisser-déposer) puis met à jour l'état local.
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

// ---------- Menu « Fichier » et ouverture de projet ----------
$("#filemenu").onclick = e => {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  showMenu(r.left, r.bottom + 2, [["Ouvrir un projet…", openPicker]]);
};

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
$("#img").onclick = () => $("#imgin").click();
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
$("#pdf").onclick = async () => {
  clearTimeout(timer);
  await compile();                                  // sauvegarde l'état actuel
  location.href = "/api/pdf?main=" + enc(main);
};

// ---------- Démarrage et surveillance du disque ----------
refresh().then(() => { if (main.endsWith(".typ") && files.includes(main)) openFile(main); else compile(); });
setInterval(() => { if (!document.hidden && !dragging) refresh(true).catch(() => {}); }, 2000);
window.addEventListener("focus", () => { if (!dragging) refresh(true).catch(() => {}); });
