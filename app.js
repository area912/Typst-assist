/* Logique client : arborescence, éditeur (couleurs, parenthèses), images, compilation live, export PDF.
   Dernière modification : 2026-12-09 22:27 UTC */
const $ = s => document.querySelector(s);
const ed = $("#editor"), hl = $("#hl"), prev = $("#preview"), logEl = $("#log"),
      listEl = $("#files"), statusEl = $("#status");
let files = [], dirs = [], current = null, main = localStorage.getItem("typst-main") || "main.typ";
let selDir = "", seq = 0, timer = null, raf = 0, inflight = Promise.resolve();
const collapsed = new Set();                        // dossiers repliés

const isImage = n => /\.(png|jpe?g|gif|webp|svg)$/i.test(n);
const dirOf = p => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const enc = encodeURIComponent;
const url = (path, name) => `${path}?name=${enc(name)}`;
const clean = p => p.trim().replace(/^\/+|\/+$/g, "");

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

// ---------- Arborescence ----------
async function refresh() {
  const d = await (await api("/api/files")).json();
  files = d.files; dirs = d.dirs;
  if (!files.includes(main) && files.length) main = files.find(f => f.endsWith(".typ")) || files[0];
  renderTree();
  return files;
}

function renderTree() {
  const mk = () => ({ dirs: Object.create(null), files: [] });
  const root = mk();
  const node = path => path.split("/").reduce((n, seg) => (n.dirs[seg] ??= mk()), root);
  dirs.forEach(node);
  files.forEach(f => (dirOf(f) ? node(dirOf(f)) : root).files.push(f));
  const rows = [];
  (function walk(n, prefix, depth) {                // dossiers d'abord, puis fichiers
    for (const name of Object.keys(n.dirs).sort()) {
      const path = prefix + name;
      rows.push(row(path, true, depth));
      if (!collapsed.has(path)) walk(n.dirs[name], path + "/", depth + 1);
    }
    for (const f of n.files.sort()) rows.push(row(f, false, depth));
  })(root, "", 0);
  listEl.replaceChildren(...rows);
}

function row(path, isDir, depth) {
  const li = document.createElement("li"), label = document.createElement("span");
  const name = path.split("/").pop();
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
  for (const [txt, title, fn] of [["✎", "Renommer / déplacer", () => rename(path)],
                                  ["✕", "Supprimer", () => remove(path, isDir)]]) {
    const b = document.createElement("button");
    b.className = "act"; b.textContent = txt; b.title = title;
    b.onclick = e => { e.stopPropagation(); fn(); };
    li.append(b);
  }
  return li;
}

async function openFile(name) {
  try {
    ed.value = await (await api(url("/api/file", name))).text();
    current = name; selDir = dirOf(name); sync(); refresh(); compile();
  } catch (e) { alert("Impossible d'ouvrir ce fichier : " + e.message); }
}

$("#new").onclick = async () => {
  const name = clean(prompt("Chemin du fichier (ex. chapitres/intro.typ)", selDir ? selDir + "/" : "") || "");
  if (!name) return;
  if (!files.includes(name)) await api(url("/api/file", name), { method: "PUT", body: "" });   // pas d'écrasement
  await refresh(); openFile(name);
};
$("#newdir").onclick = async () => {
  const name = clean(prompt("Nom du dossier (ex. chapitres/annexes)", selDir ? selDir + "/" : "") || "");
  if (!name) return;
  await api(url("/api/mkdir", name), { method: "POST" });
  selDir = name; collapsed.delete(name); refresh();
};
$("#setmain").onclick = () => {
  if (!current) return;
  main = current; localStorage.setItem("typst-main", main); refresh(); compile();
};

async function remove(path, isDir) {
  if (!confirm(isDir ? `Supprimer le dossier ${path} et tout son contenu ?` : `Supprimer ${path} ?`)) return;
  clearTimeout(timer); await inflight;             // évite qu'une compilation recrée le fichier
  await api(url("/api/file", path), { method: "DELETE" });
  if (current && (current === path || current.startsWith(path + "/"))) { current = null; ed.value = ""; sync(); }
  if (selDir === path || selDir.startsWith(path + "/")) selDir = "";
  await refresh(); compile();
}

async function rename(path) {
  const to = clean(prompt("Nouveau chemin (peut changer de dossier)", path) || "");
  if (!to || to === path) return;
  clearTimeout(timer); await inflight;
  try { await api(`/api/move?from=${enc(path)}&to=${enc(to)}`, { method: "POST" }); }
  catch (e) { return alert(e.message); }
  const remap = p => (p === path ? to : p.startsWith(path + "/") ? to + p.slice(path.length) : p);
  current = current && remap(current); main = remap(main); selDir = remap(selDir);
  localStorage.setItem("typst-main", main);
  for (const c of [...collapsed]) if (remap(c) !== c) { collapsed.delete(c); collapsed.add(remap(c)); }
  await refresh(); compile();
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
$("#img").onclick = () => $("#imgin").click();
$("#imgin").onchange = e => { uploadAll([...e.target.files]); e.target.value = ""; };
ed.addEventListener("dragover", e => e.preventDefault());
ed.addEventListener("drop", e => {                  // glisser-déposer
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

// ---------- Démarrage ----------
refresh().then(f => { if (f.includes(main)) openFile(main); });
