/* Dernière modification : 2026-12-10 23:12 */
/* Assistant IA local : menu, discussion et configuration. */
const aiMsgs = $("#aimsgs"), aiIn = $("#aiin"), aiStat = $("#aistat"), aiCfg = $("#aicfg");
let ai = { conf: null, models: {}, exists: {}, state: "off", error: "", llama_ok: false };
let chat = [], aiBusy = false, cfPaths = {}, cfModel = "";
const STATES = { off: "Modèle déchargé", loading: "Chargement…", ready: "Prêt", error: "Erreur" };

// ---------- État ----------
async function aiFetch(u = "/api/ai/config", opt) {          // lit (ou modifie) l'état côté serveur
  Object.assign(ai, await (await api(u, opt)).json());
  aiRender();
}
function aiRender() {
  const on = !!ai.conf?.enabled;
  const railAi = $("#railai");
  railAi.hidden = !on;
  railAi.classList.toggle("ai-active", on && ai.state === "ready");
  railAi.title = on && ai.state === "ready" ? "Assistant IA — llama-server actif" : "Assistant IA";
  if (!on && appEl.dataset.side === "ai") setSide("files", filesOn());
  aiStat.textContent = STATES[ai.state] + (ai.conf ? " · " + ai.models[ai.conf.model] : "");
  aiStat.className = "pill " + ai.state;
  aiStat.title = ai.error || "";
}
const post = body => ({ method: "POST", body: JSON.stringify(body) });

async function aiToggle() {                                   // menu AI › Enable
  await aiFetch("/api/ai/config", post({ enabled: !ai.conf.enabled }));
  if (ai.conf.enabled) setSide("ai", true);
}
async function aiLoad() {
  ai.state = "loading"; aiRender();
  try { await aiFetch("/api/ai/load", { method: "POST" }); }
  catch (e) { await aiFetch(); showError(e.message, "Erreur de l’assistant"); }
}
const aiUnload = () => aiFetch("/api/ai/unload", { method: "POST" });

TOP.ai = () => {                                              // menu déroulant « AI » de la barre du haut
  const on = ai.conf?.enabled, up = ai.state === "ready" || ai.state === "loading";
  return [[(on ? "✓ " : "    ") + "Enable", aiToggle], ["Configuration…", aiOpenCfg],
          ...(on ? ["-", ["Ouvrir l'assistant", () => setSide("ai", true)],
                    [up ? "Décharger le modèle" : "Charger le modèle", up ? aiUnload : aiLoad],
                    ["Expliquer l'erreur de compilation", aiExplain]] : [])];
};
$("#railai").onclick = () => showSide("ai");

// ---------- Discussion ----------
function addMsg(cls, text) {
  const d = document.createElement("div");
  d.className = "msg " + cls; d.textContent = text;
  aiMsgs.append(d); aiMsgs.scrollTop = aiMsgs.scrollHeight;
  return d;
}
function codeBlock(code) {                                    // bloc de code + boutons Insérer / Copier
  const box = document.createElement("div"), pre = document.createElement("pre"), bar = document.createElement("div");
  box.className = "code"; bar.className = "bar";
  pre.innerHTML = highlight(code);                            // même coloration que l'éditeur
  const btn = (t, fn) => { const b = document.createElement("button"); b.textContent = t; b.onclick = fn; return b; };
  bar.append(btn("Copier", () => navigator.clipboard.writeText(code)),
             btn("Insérer", () => current ? insertAtCursor(code + "\n") : showError("Ouvrez d’abord un fichier.", "Insertion impossible")));
  box.append(pre, bar);
  return box;
}
function fill(el, text) {                                     // texte simple + blocs ```code```
  el.classList.remove("wait"); el.replaceChildren();
  const para = t => { if (t.trim()) { const p = document.createElement("div"); p.className = "p"; p.textContent = t.trim(); el.append(p); } };
  let last = 0;
  for (const m of text.matchAll(/```(?:file:([^\s\n]+)|([\w-]*))\n([\s\S]*?)(?:```|$)/g)) {
    para(text.slice(last, m.index));
    const code = m[3].replace(/\n$/, "");
    if (m[1] && $("#aiwrite").checked) {
      const box = document.createElement("div"), bar = document.createElement("div"), pre = document.createElement("pre");
      box.className = "code"; bar.className = "bar"; pre.textContent = code;
      const b = document.createElement("button"); b.textContent = "Écriture autorisée"; b.disabled = true; bar.append(b); box.append(pre, bar); el.append(box);
    } else el.append(codeBlock(code));
    last = m.index + m[0].length;
  }
  para(text.slice(last));
  aiMsgs.scrollTop = aiMsgs.scrollHeight;
}
function excerpt() {                                          // fichier ouvert, tronqué autour du curseur
  const max = Math.round((ai.conf?.ctx || 4096) * 1.2), v = ed.value;
  if (v.length <= max) return v;
  const s = Math.max(0, Math.min(ed.selectionStart - max / 2, v.length - max));
  return "[…]\n" + v.slice(s, s + max) + "\n[…]";
}
async function aiSend(q = aiIn.value) {
  q = q.trim();
  if (!q || aiBusy) return;
  aiIn.value = "";
  const writeInstruction = $("#aiwrite").checked ? "\n\nSi une modification de fichier est demandée, réponds avec un ou plusieurs blocs exactement au format \`\`\`file:chemin/relatif.ext puis le contenu complet puis \`\`\`. Les chemins sont relatifs au projet; aucun texte avant le chemin dans l'en-tête." : "";
  const content = ($( "#aictx").checked && current
    ? `Fichier ouvert (${current}) :\n\`\`\`typst\n${excerpt()}\n\`\`\`\n\nQuestion : ${q}` : q) + writeInstruction;
  addMsg("u", q);
  const out = addMsg("a wait", ai.state === "ready" ? "Réflexion…" : "Chargement du modèle puis réflexion…");
  aiBusy = $("#aisend").disabled = true;
  try {
    const r = await (await api("/api/ai/chat", post({ messages: [...chat.slice(-4), { role: "user", content }] }))).json();
    let answer = r.answer || "(réponse vide)";
    if ($("#aiwrite").checked) {
      const blocks = [...answer.matchAll(/```file:([^\s\n]+)\n([\s\S]*?)(?:```|$)/g)].map(m => ({ path: m[1], content: m[2].replace(/\n$/, "") }));
      if (blocks.length) {
        const result = await (await api("/api/ai/write", post({ files: blocks }))).json();
        await refresh();
        if (current && result.files.includes(current)) { ed.value = await (await api(url("/api/file", current))).text(); dirty = false; sync(); }
        if (current) compile();
        answer += "\n\nFichiers créés/modifiés : " + result.files.join(", ");
      }
    }
    chat.push({ role: "user", content: q }, { role: "assistant", content: r.answer });   // historique sans le fichier
    fill(out, answer);
  } catch (e) { out.className = "msg a err"; out.textContent = "Échec de la requête."; showError(e.message, "Erreur de l’assistant"); }
  aiBusy = $("#aisend").disabled = false;
  aiFetch().catch(() => {});
}
function aiExplain() {                                        // envoie le journal de compilation
  if (logEl.hidden || !logEl.textContent.trim()) return showError("Aucune erreur de compilation à expliquer.", "Aucune erreur");
  setSide("ai", true);
  aiSend("Explique simplement cette erreur de compilation Typst et comment la corriger :\n" + logEl.textContent);
}
function aiClear() {
  chat = [];
  aiMsgs.replaceChildren();
  addMsg("hint", "Posez une question sur Typst, par exemple « Comment faire un tableau à 3 colonnes ? ». " +
                 "Le fichier ouvert est joint à la question si la case est cochée.");
}
$("#aisend").onclick = () => aiSend();
$("#aiclear").onclick = aiClear;
aiIn.onkeydown = e => {                                       // Entrée = envoyer, Maj+Entrée = nouvelle ligne
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); aiSend(); }
};

// ---------- Configuration ----------
function cfShowPath() {
  $("#cfpath").value = cfPaths[cfModel] || "";
  $("#cfpathok").textContent = ai.exists[cfModel] ? "" : "Fichier introuvable : téléchargez le GGUF ou corrigez le chemin.";
}
async function aiOpenCfg() {
  await aiFetch();
  const c = ai.conf;
  cfPaths = { ...c.paths }; cfModel = c.model;
  $("#cfmodel").replaceChildren(...Object.entries(ai.models).map(([k, n]) => new Option(n, k, false, k === c.model)));
  cfShowPath();
  $("#cfllama").value = c.llama;
  $("#cfllamaok").textContent = ai.llama_ok ? "" : "Introuvable : indiquez le chemin complet de llama-server.";
  for (const k of ["ngl", "idle", "ctx", "threads", "temp", "max_tokens"]) $("#cf" + k).value = c[k];
  $("#cfkv").checked = c.kv8;
  $("#cferr").textContent = ai.error;
  aiCfg.showModal();
}
$("#cfmodel").onchange = () => { cfPaths[cfModel] = $("#cfpath").value.trim(); cfModel = $("#cfmodel").value; cfShowPath(); };
$("#cfcancel").onclick = () => aiCfg.close();
$("#aicfgbtn").onclick = aiOpenCfg;
$("#cfsave").onclick = async () => {
  cfPaths[cfModel] = $("#cfpath").value.trim();
  const body = { model: cfModel, paths: cfPaths, llama: $("#cfllama").value.trim(), kv8: $("#cfkv").checked };
  for (const k of ["ngl", "idle", "ctx", "threads", "temp", "max_tokens"]) body[k] = +$("#cf" + k).value;
  try { await aiFetch("/api/ai/config", post(body)); aiCfg.close(); }
  catch (e) { $("#cferr").textContent = e.message; }
};

// ---------- Démarrage ----------
aiClear();
aiFetch().catch(() => {});
setInterval(() => {                                           // surveille aussi l'état même si le panneau est fermé
  if (!document.hidden && ai.conf?.enabled) aiFetch().catch(() => {});
}, 4000);
