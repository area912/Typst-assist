/* Intégration Git : menu « Git » (init, commit, pull, push, branches, anciens commits, dépôt distant).
   Le statut des fichiers arrive avec l'arborescence (gitSt, voir app.js) ; ce fichier gère les actions.
   Dernière modification : 2026-12-11 17:07 */
const gdlg = $("#gitdlg"), glist = $("#gitlist");

// Recharge l'arborescence et, si demandé, le fichier ouvert (le disque a pu changer : checkout, pull).
async function gitReload(reloadFile) {
  await refresh();
  if (!reloadFile) return;
  if (current) { ed.value = await (await api(url("/api/file", current))).text(); sync(); }
  compile();
}

// Action Git : sauvegarde d'abord, bloque l'éditeur pendant l'action, puis recharge.
// (corrigé : statusEl n'existait pas, toute action Git plantait avant d'atteindre le serveur)
async function gitDo(op, body, reloadFile = false) {
  clearTimeout(timer); ed.readOnly = true;
  try {
    if (current) await compile(); else await inflight;
    toast("Git…");
    const r = await (await api("/api/git/" + op, { method: "POST", body })).json();
    toast("✓ " + (r.msg || "Git"));
    return r;
  } catch (e) {
    showError(e.message, "Erreur Git"); return null;
  } finally {
    ed.readOnly = false;
    await gitReload(reloadFile).catch(() => {});
  }
}
const gitGet = async op => (await api("/api/git/" + op)).json();

// ---------- Menu ----------
TOP.git = () => {
  const g = gitSt;
  if (!g) return [["git introuvable : sudo apt install git", null]];
  if (!g.repo) return [["Initialiser un dépôt Git ici", () => gitDo("init")]];
  const n = Object.values(g.files).filter(x => x !== "!").length;   // modifiés + non suivis
  return [[g.branch ? "Branche : " + g.branch : "HEAD détachée : " + g.head, null], "-",
          ["Commit…" + (n ? ` (${n})` : ""), gitCommit],
          ["Pull" + (g.behind ? ` (↓${g.behind})` : ""), () => gitDo("pull", null, true)],
          ["Push" + (g.ahead ? ` (↑${g.ahead})` : ""), () => gitDo("push")], "-",
          ["Nouvelle branche…", gitNewBranch], ["Changer de branche…", gitBranches],
          ["Checkout d'un ancien commit…", gitLog], "-",
          ["Dépôt distant…", gitRemote], ["Modifier .gitignore", gitIgnore]];
};
$("#gitbr").onclick = e => { e.stopPropagation(); gitBranches(); };

// ---------- Actions ----------
async function gitCommit() {
  const msg = prompt("Message du commit (tous les changements du projet seront validés)");
  if (msg?.trim()) await gitDo("commit", msg.trim());
}
async function gitNewBranch() {
  const name = prompt("Nom de la nouvelle branche (créée depuis l'état actuel)")?.trim();
  if (name) await gitDo("branch?name=" + enc(name));
}
async function gitRemote() {
  try {
    const { url: cur } = await gitGet("remote");
    const u = prompt("URL du dépôt distant « origin » (ex. git@github.com:moi/projet.git)", cur)?.trim();
    if (u && u !== cur) await gitDo("remote?url=" + enc(u));
  } catch (e) { showError(e.message, "Erreur Git"); }
}
async function gitIgnore() {                          // crée .gitignore si besoin puis l'ouvre
  if (!files.includes(".gitignore"))
    await api(url("/api/file", ".gitignore"), { method: "PUT", body: "# Fichiers ignorés par Git\n*.pdf\n" });
  await refresh(); openFile(".gitignore");
}
async function gitCheckout(ref, detach = false) {
  const r = await gitDo(`checkout?ref=${enc(ref)}${detach ? "&detach=1" : ""}`, null, true);
  if (r) gdlg.close();
}

// ---------- Dialogue de liste (branches / historique) ----------
function gitList(title, items) {                      // items : {text, sub, cur, fn}
  $("#gittitle").textContent = title;
  glist.replaceChildren(...items.map(it => {
    const li = document.createElement("li"), b = document.createElement("b"), s = document.createElement("small");
    b.textContent = it.text; s.textContent = it.sub || "";
    li.className = it.cur ? "cur" : ""; li.append(b, s);
    li.onclick = it.cur ? null : it.fn;
    return li;
  }));
  if (!items.length) glist.innerHTML = "<li><small>Aucun élément (faites d'abord un commit)</small></li>";
  gdlg.showModal();
}
async function gitBranches() {
  try {
    const b = await gitGet("branches");
    gitList("Changer de branche", [
      ...b.local.map(n => ({ text: n, sub: n === b.current ? "branche actuelle" : "locale", cur: n === b.current,
                             fn: () => gitCheckout(n) })),
      ...b.remote.map(n => ({ text: n, sub: "distante (sera créée en local)", fn: () => gitCheckout(n) }))]);
  } catch (e) { showError(e.message, "Erreur Git"); }
}
async function gitLog() {
  try {
    const l = await gitGet("log");
    gitList("Checkout d'un ancien commit", l.commits.map(c => ({
      text: c.subject, cur: c.hash === l.head,
      sub: `${c.short}  ${c.date}  ${c.author}${c.refs ? "  (" + c.refs + ")" : ""}`,
      fn: () => confirm(`Revenir au commit ${c.short} ?\nHEAD sera détachée : pour reprendre le travail, ` +
                        "changez de branche ou créez-en une nouvelle.") && gitCheckout(c.hash, true),
    })));
  } catch (e) { showError(e.message, "Erreur Git"); }
}
$("#gitclose").onclick = () => gdlg.close();
