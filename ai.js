/* Dernière modification : 2026-12-13 11:06 (heure de Paris) */
/* Assistant IA local : menu, discussion (avec bouton Stop), écriture de fichiers et configuration. */
const aiMsgs = $("#aimsgs"), aiIn = $("#aiin"), aiStat = $("#aistat"), aiCfg = $("#aicfg"), aiBtn = $("#aisend");
let ai = { conf: null, models: {}, dir_ok: false, state: "off", error: "", llama_ok: false };
let chat = [], aiBusy = false, aiStopped = false, aiView = "", aiScrollFrame = 0;
const STATES = { off: "Modèle déchargé", loading: "Chargement…", ready: "Prêt", error: "Erreur" };

// ---------- État ----------
async function aiFetch(u = "/api/ai/config", opt) {          // lit (ou modifie) l'état côté serveur
  Object.assign(ai, await (await api(u, opt)).json());
  aiRender();
}
function aiRender() {                                         // ne touche au DOM que si l'affichage change
  const on = !!ai.conf?.enabled, ready = on && ai.state === "ready";
  if (!on && appEl.dataset.side === "ai") setSide("files", filesOn());
  const name = ai.models[ai.conf?.model] || "aucun modèle";
  const view = [on, ai.state, ai.error, name].join("|");
  if (view === aiView) return;
  aiView = view;
  const railAi = $("#railai");
  railAi.hidden = !on;
  railAi.classList.toggle("ai-active", ready);
  railAi.title = ready ? "Assistant IA — llama-server actif" : "Assistant IA";
  aiStat.textContent = STATES[ai.state] + (ai.conf ? " · " + name : "");
  aiStat.className = "pill " + ai.state;
  aiStat.title = ai.error || "";
}
const post = body => ({ method: "POST", body: JSON.stringify(body) });

// Tâche longue : le serveur répond tout de suite avec un identifiant, puis on l'interroge.
// Aucune requête ne reste ouverte assez longtemps pour que le navigateur la coupe.
async function aiJob(u, opt) {
  const { job } = await (await api(u, opt)).json();
  let fails = 0;
  for (;;) {
    await new Promise(done => setTimeout(done, 700));
    let r;
    try { r = await (await api("/api/ai/job?id=" + job)).json(); fails = 0; }
    catch (e) {                                              // coupure passagère : on réessaie
      if (++fails < 8) continue;
      throw new Error("Serveur de l’IDE injoignable : regardez le terminal de server.py (" + e.message + ")");
    }
    if (!r.done) continue;
    if (r.error) throw new Error(r.error);
    return r.result;
  }
}

async function aiToggle() {                                   // menu AI › Enable
  await aiFetch("/api/ai/config", post({ enabled: !ai.conf.enabled }));
  if (ai.conf.enabled) setSide("ai", true);
}
async function aiLoad() {
  ai.state = "loading"; aiRender();
  try { Object.assign(ai, await aiJob("/api/ai/load", { method: "POST" })); aiRender(); }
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

// ---------- Blocs de code dans les réponses ----------
// ```lang … ``` ou ```file:chemin … ``` (tolère « ```typst file: chemin »). closed = fermeture ``` présente.
const FENCE = /```[ \t]*([^\n]*)\n([\s\S]*?)(\n?```|$)/g;
function parseBlocks(text) {
  return [...text.matchAll(FENCE)].map(m => {
    const f = /(?:^|\s)file[ \t]*:[ \t]*([^\s`]+)/i.exec(m[1]);
    return { index: m.index, end: m.index + m[0].length, code: m[2],
             path: f ? f[1].replace(/^\.?\/+/, "") : null, closed: !!m[3] };
  });
}

// ---------- Discussion ----------
function queueAiScroll() {                                   // regroupe les lectures/écritures de mise en page
  if (aiScrollFrame) return;
  aiScrollFrame = requestAnimationFrame(() => {
    aiScrollFrame = 0;
    const gap = aiMsgs.scrollHeight - aiMsgs.scrollTop - aiMsgs.clientHeight;
    if (gap < 120) aiMsgs.scrollTop = aiMsgs.scrollHeight;
  });
}
function addMsg(cls, text) {
  const d = document.createElement("div");
  d.className = "msg " + cls; d.textContent = text;
  aiMsgs.append(d); queueAiScroll();
  return d;
}
const mkBtn = (t, fn) => { const b = document.createElement("button"); b.textContent = t; b.onclick = fn; return b; };
function codeBlock(code) {                                    // bloc de code + boutons Copier / Insérer / Appliquer
  const box = document.createElement("div"), pre = document.createElement("pre"), bar = document.createElement("div");
  box.className = "code"; bar.className = "bar";
  pre.innerHTML = highlight(code);                            // même coloration que l'éditeur
  bar.append(mkBtn("Copier", () => navigator.clipboard.writeText(code)),
             mkBtn("Insérer", () => current ? insertAtCursor(code + "\n") : showError("Ouvrez d’abord un fichier.", "Insertion impossible")));
  if ($("#aiwrite").checked && current)                       // secours si l'IA n'a pas utilisé le format file:
    bar.append(mkBtn("Remplacer " + current.split("/").pop(), () => {
      ed.focus(); ed.setSelectionRange(0, ed.value.length); ins(code + "\n");   // annulable par Ctrl+Z
    }));
  box.append(pre, bar);
  return box;
}
function fileBlock(b, status) {                               // bloc file: déjà traité (écrit / refusé)
  const box = document.createElement("div"), pre = document.createElement("pre"), bar = document.createElement("div"), st = document.createElement("span");
  box.className = "code"; bar.className = "bar"; st.className = "st" + (status === "écrit" ? " ok" : " bad");
  pre.innerHTML = highlight(b.code);
  st.textContent = b.path + " : " + status;
  bar.append(st); box.append(pre, bar);
  return box;
}
function fill(el, text, applied = {}) {                       // texte simple + blocs de code
  el.className = "msg a"; el.replaceChildren();
  const nodes = document.createDocumentFragment();
  const para = t => { if (t.trim()) { const p = document.createElement("div"); p.className = "p"; p.textContent = t.trim(); nodes.append(p); } };
  let last = 0;
  for (const b of parseBlocks(text)) {
    para(text.slice(last, b.index));
    nodes.append(b.path && applied[b.path] ? fileBlock(b, applied[b.path]) : codeBlock(b.code));
    last = b.end;
  }
  para(text.slice(last));
  el.append(nodes); queueAiScroll();
}
function excerpt() {                                          // fichier ouvert, tronqué autour du curseur
  const modelCtx = ai.conf?.model_settings?.[ai.conf?.model]?.ctx || ai.conf?.ctx || 4096;
  const max = Math.round(modelCtx * 1.2), v = ed.value;
  if (v.length <= max) return { text: v, cut: false };
  const s = Math.max(0, Math.min(ed.selectionStart - max / 2, v.length - max));
  return { text: "[…]\n" + v.slice(s, s + max) + "\n[…]", cut: true };
}

// Écrit les blocs ```file:…``` complets ; renvoie { chemin: statut } pour l'affichage.
async function aiWrite(answer, ex) {
  const res = {}, list = [];
  for (const b of parseBlocks(answer)) {
    if (!b.path) continue;
    if (!b.closed) res[b.path] = "non écrit, réponse coupée (augmentez « Réponse max »)";
    else if (b.path === current && ex?.cut) res[b.path] = "non écrit, l'IA ne voyait qu'un extrait de ce long fichier";
    else list.push({ path: b.path, content: b.code + "\n" });
  }
  if (!list.length) return res;
  clearTimeout(timer); await inflight;                        // aucune compilation ne doit réécrire l'ancien contenu
  const r = await (await api("/api/ai/write", post({ files: list }))).json();
  for (const f of r.written) res[f] = "écrit";
  for (const f of r.refused) res[f.path] = "refusé (" + f.reason + ")";
  await refresh();
  if (current && r.written.includes(current)) { ed.value = await (await api(url("/api/file", current))).text(); dirty = false; sync(); }
  compile();
  return res;
}

function setBusy(on) {                                        // le bouton Envoyer devient Stop pendant la réponse
  aiBusy = on; document.body.classList.toggle("ai-generating", on); aiStopped = false; aiBtn.disabled = false;
  aiBtn.textContent = on ? "Stop" : "Envoyer";
  aiBtn.classList.toggle("stop", on);
}
async function aiStop() {
  aiStopped = true; aiBtn.disabled = true; aiBtn.textContent = "Arrêt…";
  try { await api("/api/ai/stop", { method: "POST" }); } catch (_) { /* rien à arrêter */ }
}
async function aiSend(q = aiIn.value) {
  q = q.trim();
  if (!q || aiBusy) return;
  aiIn.value = "";
  const write = $("#aiwrite").checked, ex = current ? excerpt() : null;
  const content = current
    ? `Fichier ouvert (${current})${ex.cut ? ", extrait autour du curseur" : ""} :\n\`\`\`typst\n${ex.text}\n\`\`\`\n\nQuestion : ${q}` : q;
  addMsg("u", q);
  const out = addMsg("a wait", ai.state === "ready" ? "Réflexion" : "Chargement du modèle puis réflexion");
  setBusy(true);
  try {
    if (current && dirty) { clearTimeout(timer); await compile(); }   // enregistre avant que l'IA ne lise ou écrive
    const r = await aiJob("/api/ai/chat", post({ messages: [...chat.slice(-4), { role: "user", content }], write, current }));
    let answer = r.answer || "";
    const applied = write && !r.stopped ? await aiWrite(answer, ex) : {};
    chat.push({ role: "user", content: q }, { role: "assistant", content: answer });   // historique sans le fichier
    if (r.stopped) answer += "\n\n⏹ Réponse interrompue.";
    else if (r.truncated) answer += "\n\n(Réponse coupée : augmentez « Réponse max » dans la configuration.)";
    fill(out, answer.trim() || "(réponse vide)", applied);
  } catch (e) {
    out.className = "msg err";
    out.textContent = aiStopped ? "Arrêté." : e.message;
  } finally {
    setBusy(false);
    aiFetch().catch(() => {});
  }
}
function aiExplain() {                                        // envoie le journal de compilation
  if (!logEl.textContent.trim()) return showError("Aucune erreur de compilation à expliquer.", "Aucune erreur");
  setSide("ai", true);
  aiSend("Explique simplement cette erreur de compilation Typst et comment la corriger :\n" + logEl.textContent);
}
function aiClear() {
  chat = [];
  aiMsgs.replaceChildren();
  addMsg("hint", "Posez une question sur Typst, par exemple « Comment faire un tableau à 3 colonnes ? ». " +
                 "Le fichier courant est toujours joint à chaque question.");
}
aiBtn.onclick = () => (aiBusy ? aiStop() : aiSend());
$("#aiclear").onclick = aiClear;
aiIn.onkeydown = e => {                                       // Entrée = envoyer, Maj+Entrée = nouvelle ligne
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); aiSend(); }
};

// ---------- Configuration ----------
function cfModels(models, dirOk, selected) {                 // liste des modèles trouvés dans le dossier
  const sel = $("#cfmodel"), list = Object.entries(models);
  sel.replaceChildren(...list.map(([k, n]) => new Option(n, k, false, k === selected)));
  sel.disabled = !list.length;
  $("#cfdirok").textContent = !dirOk ? "Dossier introuvable." : list.length ? "" : "Aucun fichier .gguf dans ce dossier.";
}
async function cfScan() {                                     // rescanne dès que le dossier saisi change
  const dir = $("#cfdir").value.trim();
  try {
    const r = await (await api("/api/ai/models?dir=" + encodeURIComponent(dir))).json();
    if (dir === $("#cfdir").value.trim()) cfModels(r.models, r.dir_ok, $("#cfmodel").value || ai.conf.model);
  } catch (e) { $("#cferr").textContent = e.message; }
}
async function aiOpenCfg() {
  await aiFetch();
  const c = ai.conf;
  $("#cfdir").value = c.models_dir;
  cfModels(ai.models, ai.dir_ok, c.model);
  $("#cfllama").value = c.llama;
  $("#cfllamaok").textContent = ai.llama_ok ? "" : "Introuvable : indiquez le chemin complet de llama-server.";
  for (const k of ["ngl", "idle", "ctx", "threads", "temp", "max_tokens"]) $("#cf" + k).value = c[k];
  $("#cfkv").checked = c.kv8;
  $("#cfthreads_batch").value = c.threads_batch || 0;
  $("#cferr").textContent = ai.error;
  aiCfg.showModal();
}
$("#cfdir").onchange = cfScan;
$("#cfcancel").onclick = () => aiCfg.close();
$("#aicfgbtn").onclick = aiOpenCfg;
$("#cfsave").onclick = async () => {
  const body = { model: $("#cfmodel").value, models_dir: $("#cfdir").value.trim(), llama: $("#cfllama").value.trim(), kv8: $("#cfkv").checked };
  for (const k of ["ngl", "idle", "ctx", "threads", "threads_batch", "temp", "max_tokens"]) body[k] = +$("#cf" + k).value;
  try { await aiFetch("/api/ai/config", post(body)); aiCfg.close(); }
  catch (e) { $("#cferr").textContent = e.message; }
};

// ---------- Instructions et réglages du modèle sélectionné ----------
const modelSettings = $("#modelsettings");
async function openModelSettings() {
  try {
    const data = await (await api("/api/ai/model-settings?model=" + encodeURIComponent(ai.conf.model))).json();
    $("#msmodel").textContent = ai.models[data.model] || data.model;
    $("#msprompt").value = data.system_prompt;
    $("#msctx").value = data.ctx;
    $("#mstemp").value = data.temp;
    $("#mserr").textContent = "";
    modelSettings.showModal();
  } catch (e) { showError(e.message, "Réglages du modèle"); }
}
$("#aimodelcfg").onclick = openModelSettings;
$("#mscCancel").onclick = () => modelSettings.close();
$("#mscSave").onclick = async () => {
  try {
    await api("/api/ai/model-settings", post({ model: ai.conf.model,
      system_prompt: $("#msprompt").value, ctx: +$("#msctx").value, temp: +$("#mstemp").value }));
    modelSettings.close(); await aiFetch();
  } catch (e) { $("#mserr").textContent = e.message; }
};

// ---------- Démarrage ----------
aiClear();
aiFetch().catch(() => {});
setInterval(() => {                                           // suit l'état (chargement, déchargement auto) sans excès
  if (document.hidden || !ai.conf?.enabled || aiBusy) return;
  if (ai.state === "off" && appEl.dataset.side !== "ai") return;
  aiFetch().catch(() => {});
}, 5000);
