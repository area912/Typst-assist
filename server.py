#!/usr/bin/env python3
"""Mini-serveur local pour l'IDE Typst hors-ligne. Dépendances : Python 3 + CLI `typst`.
Usage : python3 server.py [dossier_du_projet]
Dernière modification : 2026-12-09 22:41 UTC
"""
import json, mimetypes, os, shutil, subprocess, tempfile, sys
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs

HOST, PORT = "127.0.0.1", 8000
HERE = Path(__file__).resolve().parent
DEFAULT = (HERE / "projet").resolve()               # projet par défaut
CONF = HERE / "config.json"                         # mémorise le dernier projet ouvert
ALLOWED = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}   # protège contre les pages web tierces
STATIC = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js",
          "/highlight.js": "highlight.js", "/style.css": "style.css"}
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
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
