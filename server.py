#!/usr/bin/env python3
"""Mini-serveur local pour l'IDE Typst hors-ligne. Dépendances : Python 3 + CLI `typst`.
Usage : python3 server.py [dossier_du_projet]
Dernière modification : 2026-12-10 12:05 UTC
"""
import atexit, json, mimetypes, os, re, shutil, subprocess, tempfile, sys, threading, time
from urllib.request import Request, urlopen
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs

HOST, PORT = "127.0.0.1", 8000
HERE = Path(__file__).resolve().parent
DEFAULT = (HERE / "projet").resolve()               # projet par défaut
CONF = HERE / "config.json"                         # mémorise le dernier projet ouvert
ALLOWED = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}   # protège contre les pages web tierces
STATIC = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js",
          "/highlight.js": "highlight.js", "/style.css": "style.css", "/ai.js": "ai.js"}
MIME = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}
TYPST = shutil.which("typst")
SCAN_LIMIT = 5000                                   # nb max d'entrées listées (gros dossiers)

SAMPLE = """#set page(width: 15cm, height: auto, margin: 1.5cm)
#set text(lang: "fr")

= Bonjour Typst

Ceci est un document *hors-ligne*. Équation : $ sum_(k=1)^n k = (n(n+1))/2 $
"""


def load_work():
    """Dossier du projet : argument > dernier projet > dossier par défaut."""
    if len(sys.argv) > 1:
        p = Path(sys.argv[1]).expanduser().resolve()
        if not p.is_dir():
            sys.exit(f"Dossier introuvable : {p}")
        return p
    try:
        p = Path(json.loads(CONF.read_text())["project"])
        if p.is_dir():
            return p.resolve()
    except Exception:
        pass
    return DEFAULT


WORK = load_work()


def set_work(p):
    """Change de projet (et le mémorise)."""
    global WORK
    WORK = p
    try:
        CONF.write_text(json.dumps({"project": str(p)}))
    except OSError:
        pass


def safe(name):
    p = (WORK / name.lstrip("/")).resolve()
    if WORK not in p.parents:
        raise ValueError("chemin invalide")
    return p


def scan():
    """Liste fichiers et dossiers du projet (sans les éléments cachés)."""
    files, dirs, n = [], [], 0
    for root, dn, fn in os.walk(WORK):
        dn[:] = sorted(d for d in dn if not d.startswith("."))
        r = Path(root)
        dirs += [(r / d).relative_to(WORK).as_posix() for d in dn]
        files += [(r / f).relative_to(WORK).as_posix() for f in sorted(fn) if not f.startswith(".")]
        n += len(dn) + len(fn)
        if n > SCAN_LIMIT:
            break
    return {"root": str(WORK), "files": sorted(files), "dirs": sorted(dirs), "truncated": n > SCAN_LIMIT}


def browse(path):
    """Sous-dossiers d'un dossier quelconque (sélecteur « Ouvrir un projet »)."""
    p = Path(path or Path.home()).expanduser().resolve()
    if not p.is_dir():
        raise ValueError("Dossier introuvable")
    dirs, has_typ = [], False
    try:
        for d in sorted(p.iterdir(), key=lambda x: x.name.lower()):
            if d.name.startswith("."):
                continue
            if d.is_file():
                has_typ = has_typ or d.suffix == ".typ"
            elif d.is_dir():
                try:
                    t = next(d.glob("*.typ"), None) is not None
                except OSError:
                    t = False
                dirs.append({"name": d.name, "path": str(d), "typst": t})
    except OSError as e:
        raise ValueError(str(e))
    return {"path": str(p), "parent": str(p.parent) if p.parent != p else None, "dirs": dirs, "typst": has_typ}


def run_typst(main, fmt, out):
    cmd = [TYPST, "compile", "--root", str(WORK), "--format", fmt, str(safe(main)), str(out)]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    return r.returncode, r.stderr


# ---------- Assistant IA local (llama-server) ----------
AI_CONF = HERE / "ai.json"                          # configuration de l'IA
LLAMA_LOG = HERE / "llama.log"                      # sortie de llama-server (diagnostic)
MODELS = {                                          # clé -> (nom affiché, fichier GGUF par défaut)
    "qwen2.5-coder-1.5b": ("Qwen2.5-Coder-1.5B", "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf"),
    "qwen3.5-2b": ("Qwen3.5-2B", "Qwen3.5-2B-Q4_K_M.gguf"),
}
AI_DEFAULT = {"enabled": False, "model": "qwen2.5-coder-1.5b",
              "paths": {k: str(HERE / "models" / f) for k, (_, f) in MODELS.items()},
              "llama": "llama-server", "port": 8081,
              "ngl": 99,          # couches sur GPU (0 = CPU seul)
              "idle": 10,         # minutes d'inactivité avant déchargement (0 = jamais)
              "ctx": 4096, "threads": 4, "temp": 0.3, "max_tokens": 1024, "kv8": True}
SYSTEM = """Tu es un assistant expert du langage Typst, intégré à un éditeur. L'utilisateur débute en Typst.
Réponds en français, brièvement et simplement. Donne du code Typst valide dans un bloc ```typst.
N'utilise jamais de syntaxe LaTeX (pas de \\begin, \\section, \\frac…).
Rappels Typst : titres `= Titre`, `== Sous-titre` ; *gras* ; _italique_ ; listes `- ` et `+ ` ;
maths `$x^2$` ou `$ ... $` en bloc ; réglages `#set text(lang: "fr")` ; règles `#show heading: ...` ;
variables `#let` ; image `#image("/images/a.png", width: 80%)` ; tableau `#table(columns: 2, [a], [b])` ;
label `<fig>` et référence `@fig`. Si tu n'es pas sûr, dis-le."""


class AI:
    def __init__(self):
        self.conf = json.loads(json.dumps(AI_DEFAULT))
        try:
            d = json.loads(AI_CONF.read_text())
            self.conf.update({k: v for k, v in d.items() if k in AI_DEFAULT and k != "paths"})
            self.conf["paths"].update(d.get("paths", {}))
        except Exception:
            pass
        self.proc, self.state, self.error, self.last, self.busy = None, "off", "", 0.0, 0
        self.lock, self.cnt = threading.RLock(), threading.Lock()
        threading.Thread(target=self.watchdog, daemon=True).start()

    base = property(lambda s: f"http://127.0.0.1:{s.conf['port']}")

    def args(self):
        """Ligne de commande de llama-server selon la configuration."""
        c = self.conf
        a = [shutil.which(os.path.expanduser(c["llama"])) or c["llama"],
             "-m", os.path.expanduser(c["paths"][c["model"]]), "--host", "127.0.0.1", "--port", str(c["port"]),
             "-ngl", str(c["ngl"]), "-c", str(c["ctx"]), "-t", str(c["threads"])]
        if c["kv8"]:                                # cache KV 8 bits (moins de VRAM)
            a += ["-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0"]
        return a

    def info(self):
        c = self.conf
        return {"conf": c, "state": self.state, "error": self.error,
                "models": {k: v[0] for k, v in MODELS.items()},
                "exists": {k: Path(p).expanduser().is_file() for k, p in c["paths"].items()},
                "llama_ok": bool(shutil.which(os.path.expanduser(c["llama"])))}

    def save(self):
        try:
            AI_CONF.write_text(json.dumps(self.conf, indent=2))
        except OSError:
            pass

    def update(self, d):
        """Applique une nouvelle configuration ; décharge si les réglages de lancement changent."""
        with self.lock:
            old = self.args()
            c = self.conf
            for k, t, lo in (("ngl", int, 0), ("ctx", int, 512), ("threads", int, 1),
                             ("max_tokens", int, 64), ("idle", float, 0), ("temp", float, 0)):
                if k in d:
                    c[k] = max(lo, t(d[k]))
            for k in ("enabled", "kv8"):
                if k in d:
                    c[k] = bool(d[k])
            if d.get("model") in MODELS:
                c["model"] = d["model"]
            if d.get("llama"):
                c["llama"] = str(d["llama"]).strip()
            c["paths"].update({k: str(v).strip() for k, v in d.get("paths", {}).items() if k in MODELS})
            self.save()
            if not c["enabled"] or old != self.args():
                self.stop()

    def fail(self, msg):
        self.state, self.error = "error", msg
        raise RuntimeError(msg)

    def load(self):
        """Démarre llama-server (si besoin) et attend qu'il soit prêt."""
        with self.lock:
            if not self.conf["enabled"]:
                raise RuntimeError("Assistant désactivé (menu AI › Enable)")
            if self.proc and self.proc.poll() is None and self.state == "ready":
                return
            self.stop()
            a = self.args()
            if not shutil.which(a[0]):
                self.fail(f"llama-server introuvable : {self.conf['llama']}")
            if not Path(a[2]).is_file():
                self.fail(f"Modèle introuvable : {a[2]}")
            self.proc = subprocess.Popen(a, stdout=open(LLAMA_LOG, "w"), stderr=subprocess.STDOUT,
                                         stdin=subprocess.DEVNULL)
            self.state, self.error, t0 = "loading", "", time.time()
            while time.time() - t0 < 300:           # /health renvoie 200 quand le modèle est chargé
                if self.proc.poll() is not None:
                    tail = LLAMA_LOG.read_text(errors="replace").splitlines()[-8:]
                    self.proc = None
                    self.fail("llama-server s'est arrêté :\n" + "\n".join(tail))
                try:
                    with urlopen(self.base + "/health", timeout=2) as r:
                        if r.status == 200:
                            break
                except Exception:
                    pass
                time.sleep(0.5)
            else:
                self.stop()
                self.fail("Délai de chargement dépassé")
            self.state, self.last = "ready", time.time()

    def stop(self):
        """Décharge le modèle (libère RAM et VRAM)."""
        with self.lock:
            if self.proc and self.proc.poll() is None:
                self.proc.terminate()
                try:
                    self.proc.wait(10)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
            self.proc = None
            if self.state != "error":
                self.state = "off"

    def watchdog(self):
        """Déchargement automatique après inactivité ; détecte un arrêt inattendu."""
        while True:
            time.sleep(10)
            if not self.lock.acquire(blocking=False):
                continue
            try:
                if self.proc and self.proc.poll() is not None and self.state == "ready":
                    self.proc, self.state, self.error = None, "error", "llama-server s'est arrêté"
                idle = self.conf["idle"] * 60
                if self.proc and self.state == "ready" and not self.busy and idle and time.time() - self.last > idle:
                    self.stop()
            finally:
                self.lock.release()

    def chat(self, messages):
        """Envoie la conversation (avec le prompt système) et renvoie la réponse."""
        msgs = [{"role": m["role"], "content": str(m["content"])} for m in messages
                if isinstance(m, dict) and m.get("role") in ("user", "assistant")][-9:]
        with self.cnt:
            self.busy += 1
        try:
            self.load()
            c = self.conf
            body = {"messages": [{"role": "system", "content": SYSTEM}] + msgs, "temperature": c["temp"],
                    "max_tokens": c["max_tokens"], "chat_template_kwargs": {"enable_thinking": False}}
            req = Request(self.base + "/v1/chat/completions", data=json.dumps(body).encode(),
                          headers={"Content-Type": "application/json"})
            with urlopen(req, timeout=600) as r:
                txt = json.load(r)["choices"][0]["message"].get("content") or ""
            return re.sub(r"<think>[\s\S]*?</think>\s*", "", txt).strip()   # retire un éventuel raisonnement
        finally:
            with self.cnt:
                self.busy -= 1
            self.last = time.time()


ASSIST = AI()
atexit.register(ASSIST.stop)                        # ne laisse pas llama-server tourner après l'IDE


class Handler(BaseHTTPRequestHandler):
    def send(self, code=200, body=b"", ctype="text/plain; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def json(self, obj, code=200):
        self.send(code, json.dumps(obj), "application/json")

    def body(self):
        return self.rfile.read(int(self.headers.get("Content-Length", 0)))

    def route(self, method):
        host, origin = self.headers.get("Host", ""), self.headers.get("Origin")
        if host not in ALLOWED or (origin and origin not in {"http://" + h for h in ALLOWED}):
            return self.send(403, "Origine refusée")
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if method == "GET" and u.path in STATIC:
                f = HERE / STATIC[u.path]
                return self.send(200, f.read_bytes(), MIME[f.suffix] + "; charset=utf-8")
            if method == "GET" and u.path == "/api/files":
                return self.json(scan())
            if method == "GET" and u.path == "/api/browse":
                return self.json(browse(q.get("path", "")))
            if method == "POST" and u.path == "/api/open":          # ouvrir un autre projet
                p = Path(q["path"]).expanduser().resolve()
                if not p.is_dir():
                    return self.send(404, "Dossier introuvable")
                set_work(p)
                return self.send(204)
            if method == "GET" and u.path == "/api/raw":            # fichier binaire (images)
                p = safe(q["name"])
                return self.send(200, p.read_bytes(), mimetypes.guess_type(p.name)[0] or "application/octet-stream")
            if u.path == "/api/file":
                p = safe(q["name"])
                if method == "GET":
                    try:
                        return self.send(200, p.read_text(encoding="utf-8"))
                    except UnicodeDecodeError:
                        return self.send(415, "Fichier non textuel")
                if method == "PUT":
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_bytes(self.body())
                    return self.send(204)
                if method == "DELETE":
                    shutil.rmtree(p) if p.is_dir() else p.unlink()   # dossier : suppression récursive
                    return self.send(204)
            if method == "POST" and u.path == "/api/mkdir":
                safe(q["name"]).mkdir(parents=True, exist_ok=True)
                return self.send(204)
            if method == "POST" and u.path == "/api/move":          # renommer / déplacer
                src, dst = safe(q["from"]), safe(q["to"])
                if not src.exists():
                    return self.send(404, "Source introuvable")
                if dst.exists():
                    return self.send(409, "La destination existe déjà")
                if src == dst or src in dst.parents:
                    return self.send(400, "Déplacement impossible")
                dst.parent.mkdir(parents=True, exist_ok=True)
                src.rename(dst)
                return self.send(204)
            if method == "POST" and u.path == "/api/compile":
                d = json.loads(self.body())
                if d.get("file") is not None:               # sauvegarde automatique
                    p = safe(d["file"])
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_text(d.get("content", ""), encoding="utf-8")
                with tempfile.TemporaryDirectory() as tmp:
                    rc, log = run_typst(d["main"], "svg", Path(tmp) / "p-{0p}.svg")
                    pages = [f.read_text(encoding="utf-8") for f in sorted(Path(tmp).glob("p-*.svg"))]
                return self.json({"ok": rc == 0, "log": log, "pages": pages if rc == 0 else []})
            if method == "GET" and u.path == "/api/pdf":
                with tempfile.TemporaryDirectory() as tmp:
                    rc, log = run_typst(q["main"], "pdf", Path(tmp) / "out.pdf")
                    if rc != 0:
                        return self.send(400, log)
                    data = (Path(tmp) / "out.pdf").read_bytes()
                name = Path(q["main"]).stem + ".pdf"
                return self.send(200, data, "application/pdf",
                                 {"Content-Disposition": f'attachment; filename="{name}"'})
            if u.path == "/api/ai/config":                 # configuration et état de l'IA
                if method == "POST":
                    ASSIST.update(json.loads(self.body()))
                return self.json(ASSIST.info())
            if method == "POST" and u.path == "/api/ai/load":
                ASSIST.load()
                return self.json(ASSIST.info())
            if method == "POST" and u.path == "/api/ai/unload":
                ASSIST.error = ""
                ASSIST.state = "off"
                ASSIST.stop()
                return self.json(ASSIST.info())
            if method == "POST" and u.path == "/api/ai/chat":
                return self.json({"answer": ASSIST.chat(json.loads(self.body()).get("messages", []))})
            self.send(404, "Introuvable")
        except Exception as e:  # noqa
            self.send(500, f"{type(e).__name__}: {e}")

    do_GET = lambda s: s.route("GET")
    do_PUT = lambda s: s.route("PUT")
    do_POST = lambda s: s.route("POST")
    do_DELETE = lambda s: s.route("DELETE")

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    if not TYPST:
        sys.exit("CLI `typst` introuvable dans le PATH (voir instructions d'installation).")
    WORK.mkdir(exist_ok=True)
    if WORK == DEFAULT and not any(WORK.iterdir()):
        (WORK / "main.typ").write_text(SAMPLE, encoding="utf-8")
    print(f"IDE Typst : http://{HOST}:{PORT}   (projet : {WORK})")
    try:
        ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        pass
