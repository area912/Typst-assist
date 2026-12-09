/* Logique client : fichiers, éditeur coloré, images, compilation live, export PDF.
   Dernière modification : 2026-12-09 22:15 UTC */
const $ = s => document.querySelector(s);
const ed = $("#editor"), hl = $("#hl"), prev = $("#preview"), logEl = $("#log"),
      listEl = $("#files"), statusEl = $("#status");
let files = [], current = null, main = localStorage.getItem("typst-main") || "main.typ";
let seq = 0, timer = null;

const isImage = n => /\.(png|jpe?g|gif|webp|svg)$/i.test(n);
const url = (path, name) => `${path}?name=${encodeURIComponent(name)}`;

async function api(u, opt) {
  const r = await fetch(u, opt);
  if (!r.ok) throw new Error(await r.text());
  return r;
}

// ---------- Éditeur ----------
function sync() {                                   // met à jour la couche colorée
  hl.innerHTML = highlight(ed.value);
  hl.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft;
}
function onInput() { sync(); clearTimeout(timer); timer = setTimeout(compile, 400); }
function insertAtCursor(text) {
  ed.setRangeText(text, ed.selectionStart, ed.selectionEnd, "end");
  onInput();
}
ed.addEventListener("input", onInput);
ed.addEventListener("scroll", () => { hl.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft; });
ed.addEventListener("keydown", e => {
  if (e.key === "Tab") {
    e.preventDefault();
    document.execCommand("insertText", false, "  ");
  } else if ((e.ctrlKey || e.metaKey) && e.key === "s") {
    e.preventDefault(); clearTimeout(timer); compile();
  }
});

// ---------- Fichiers ----------
async function refresh() {
  files = await (await api("/api/files")).json();
  if (!files.includes(main) && files.length) main = files.find(f => f.endsWith(".typ")) || files[0];
  listEl.replaceChildren(...files.map(name => {
    const li = document.createElement("li");
    li.className = name === current ? "active" : "";
    const label = document.createElement("span");
    label.textContent = (name === main ? "★ " : "") + name;
    if (isImage(name)) {                            // image : miniature, clic = insérer dans l'éditeur
      const th = new Image(); th.className = "th"; th.src = url("/api/raw", name);
      li.append(th);
      li.title = "Cliquer pour insérer dans l'éditeur";
      li.onclick = () => current && insertAtCursor(snippet(name));
    } else {
      li.onclick = () => openFile(name);
    }
    const del = document.createElement("button");
    del.className = "del"; del.textContent = "✕"; del.title = "Supprimer";
    del.onclick = async e => {
      e.stopPropagation();
      if (!confirm(`Supprimer ${name} ?`)) return;
      await api(url("/api/file", name), { method: "DELETE" });
      if (current === name) { current = null; ed.value = ""; sync(); }
      refresh();
    };
    li.prepend(label); li.append(del);
    if (isImage(name)) li.prepend(li.querySelector(".th"));
    return li;
  }));
  return files;
}

async function openFile(name) {
  try {
    ed.value = await (await api(url("/api/file", name))).text();
    current = name; sync(); refresh(); compile();
  } catch (e) { alert("Impossible d'ouvrir ce fichier : " + e.message); }
}

$("#new").onclick = async () => {
  const name = prompt("Nom du fichier (ex. chapitre.typ)");
  if (!name) return;
  await api(url("/api/file", name), { method: "PUT", body: "" });
  await refresh(); openFile(name);
};
$("#setmain").onclick = () => {
  if (!current) return;
  main = current; localStorage.setItem("typst-main", main); refresh(); compile();
};

// ---------- Images ----------
const snippet = path => `#image("/${path}", width: 80%)\n`;   // chemin depuis la racine du projet

async function uploadImage(file, fallbackName) {
  let base = (file.name || fallbackName).replace(/[^\w.\-]+/g, "_");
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
async function compile() {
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
  location.href = "/api/pdf?main=" + encodeURIComponent(main);
};

// ---------- Démarrage ----------
refresh().then(f => { if (f.includes(main)) openFile(main); });
