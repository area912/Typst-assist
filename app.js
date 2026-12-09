const $ = s => document.querySelector(s);
const ed = $("#editor"), prev = $("#preview"), logEl = $("#log"), listEl = $("#files"), statusEl = $("#status");
let current = null, main = localStorage.getItem("typst-main") || "main.typ";
let seq = 0, timer = null;

async function api(url, opt) {
  const r = await fetch(url, opt);
  if (!r.ok) throw new Error(await r.text());
  return r;
}

// ---------- Fichiers ----------
async function refresh() {
  const files = await (await api("/api/files")).json();
  if (!files.includes(main) && files.length) main = files.find(f => f.endsWith(".typ")) || files[0];
  listEl.replaceChildren(...files.map(name => {
    const li = document.createElement("li");
    li.className = name === current ? "active" : "";
    li.innerHTML = `<span></span><button class="del" title="Supprimer">✕</button>`;
    li.firstChild.textContent = (name === main ? "★ " : "") + name;
    li.onclick = () => openFile(name);
    li.querySelector(".del").onclick = async e => {
      e.stopPropagation();
      if (!confirm(`Supprimer ${name} ?`)) return;
      await api("/api/file?name=" + encodeURIComponent(name), { method: "DELETE" });
      if (current === name) { current = null; ed.value = ""; }
      refresh();
    };
    return li;
  }));
  return files;
}

async function openFile(name) {
  try {
    ed.value = await (await api("/api/file?name=" + encodeURIComponent(name))).text();
    current = name;
    refresh();
    compile();
  } catch (e) { alert("Impossible d'ouvrir ce fichier : " + e.message); }
}

$("#new").onclick = async () => {
  const name = prompt("Nom du fichier (ex. chapitre.typ)");
  if (!name) return;
  await api("/api/file?name=" + encodeURIComponent(name), { method: "PUT", body: "" });
  await refresh();
  openFile(name);
};

$("#setmain").onclick = () => {
  if (!current) return;
  main = current;
  localStorage.setItem("typst-main", main);
  refresh();
  compile();
};

// ---------- Compilation ----------
async function compile() {
  const id = ++seq;
  statusEl.textContent = "Compilation…";
  try {
    const r = await (await api("/api/compile", {
      method: "POST",
      body: JSON.stringify({ main, file: current, content: current ? ed.value : null }),
    })).json();
    if (id !== seq) return;                       // réponse obsolète
    logEl.hidden = !r.log.trim();
    logEl.textContent = r.log;
    logEl.className = r.ok ? "warn" : "";
    statusEl.textContent = r.ok ? "✓ OK" : "✗ Erreur";
    if (r.ok) {                                   // en cas d'erreur, on garde l'aperçu précédent
      prev.querySelectorAll("img").forEach(i => URL.revokeObjectURL(i.src));
      prev.replaceChildren(...r.pages.map(svg => {
        const img = new Image();
        img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        return img;
      }));
    }
  } catch (e) {
    statusEl.textContent = "✗ " + e.message;
  }
}

ed.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(compile, 400); });
ed.addEventListener("keydown", e => {
  if (e.key === "Tab") {
    e.preventDefault();
    document.execCommand("insertText", false, "  ");
  } else if ((e.ctrlKey || e.metaKey) && e.key === "s") {
    e.preventDefault();
    clearTimeout(timer);
    compile();
  }
});

// ---------- Export ----------
$("#pdf").onclick = async () => {
  clearTimeout(timer);
  await compile();                                // sauvegarde l'état actuel
  location.href = "/api/pdf?main=" + encodeURIComponent(main);
};

// ---------- Démarrage ----------
refresh().then(files => { if (files.includes(main)) openFile(main); });
