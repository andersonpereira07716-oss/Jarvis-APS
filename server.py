import http.server
import json
import os
import subprocess
import urllib.error
import urllib.request
from urllib.parse import urlparse

PORT = 8080
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(BASE_DIR, ".env")


def load_env_key():
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if key:
        return key
    if os.path.exists(ENV_PATH):
        with open(ENV_PATH, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                if k.strip() == "GEMINI_API_KEY":
                    return v.strip().strip('"').strip("'")
    return ""


def save_env_key(new_key):
    clean = (new_key or "").strip().strip('"').strip("'")
    with open(ENV_PATH, "w", encoding="utf-8") as f:
        f.write(f"GEMINI_API_KEY={clean}\n")
    try:
        os.chmod(ENV_PATH, 0o600)
    except OSError:
        pass


def run_termux_cmd(args, timeout=6):
    try:
        proc = subprocess.run(
            args,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        out = (proc.stdout or "").strip()
        if "not yet available on Google Play" in out:
            return {"ok": False, "error": "Termux:API indisponível na Play Store"}
        return {
            "ok": proc.returncode == 0,
            "stdout": out,
            "stderr": (proc.stderr or "").strip(),
        }
    except FileNotFoundError:
        return {"ok": False, "error": "Comando Termux não encontrado"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def call_gemini(api_key, prompt_text, history, mode):
    clean_prompt = (prompt_text or "").strip()[:3000]
    mode_instructions = {
        "pessoal": "Você é o JARVIS APS no modo Pessoal: direto, prático, útil e objetivo no dia a dia.",
        "android": "Você é o JARVIS APS no modo Android Ops: técnico, rápido e focado em automação, comandos e produtividade mobile.",
        "comercial": "Você é o JARVIS APS no modo Atendimento/Comercial: cordial, claro, persuasivo e pronto para enviar no WhatsApp e fechar negócios.",
    }.get(mode, "Você é o JARVIS APS, um assistente direto e útil.")

    contents = []
    for item in (history or [])[-10:]:
        if not isinstance(item, dict):
            continue
        role = "user" if item.get("role") == "user" else "model"
        text = str(item.get("text") or "").strip()[:1500]
        if text:
            contents.append({"role": role, "parts": [{"text": text}]})

    contents.append({"role": "user", "parts": [{"text": clean_prompt}]})

    payload = {
        "system_instruction": {
            "parts": [
                {
                    "text": (
                        f"{mode_instructions} Responda em português do Brasil em até 2 ou 3 frases "
                        "curtas, em texto puro, sem asteriscos ou marcações."
                    )
                }
            ]
        },
        "contents": contents,
    }

    last_err = None
    for model_name in ("gemini-3.5-flash-lite", "gemini-3.8-flash"):
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model_name}:generateContent?key={api_key}"
        )
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                raw = (
                    data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                )
                return raw.replace("*", "").replace("#", "").replace("`", "").strip() or "Sem resposta."
        except urllib.error.HTTPError as err:
            last_err = err
            if err.code == 404 and model_name != "gemini-3.8-flash":
                continue
            raise
    if last_err:
        raise last_err
    return "Sem resposta."


class JarvisHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def log_message(self, format, *args):
        super().log_message(format, *args)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self' https://generativelanguage.googleapis.com https://wa.me https://www.google.com https://youtube.com https://github.com; "
            "img-src 'self' data: blob:; "
            "media-src 'self' blob:; "
            "style-src 'self' 'unsafe-inline'; "
            "script-src 'self' 'unsafe-inline'",
        )
        super().end_headers()

    def _send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
            return
        if parsed.path in ("/api/status", "/api/health"):
            key = load_env_key()
            self._send_json(200, {
                "ok": True,
                "has_key": bool(key),
                "models": ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
            })
            return
        if parsed.path == "/api/device/battery":
            res = run_termux_cmd(["termux-battery-status"])
            self._send_json(200 if res.get("ok") else 400, res)
            return
        if parsed.path == "/api/device/clipboard":
            res = run_termux_cmd(["termux-clipboard-get"])
            self._send_json(200 if res.get("ok") else 400, res)
            return
        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length > 262144:
            self._send_json(413, {"ok": False, "error": "Requisição muito grande"})
            return
        raw_body = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw_body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "JSON inválido"})
            return

        if parsed.path == "/api/key":
            save_env_key(data.get("key", ""))
            self._send_json(200, {"ok": True, "has_key": bool(load_env_key())})
            return

        if parsed.path == "/api/chat":
            msg = str(data.get("message") or "").strip()
            if not msg:
                self._send_json(400, {"ok": False, "error": "Mensagem vazia."})
                return
            api_key = load_env_key()
            if not api_key:
                self._send_json(400, {"ok": False, "error": "Configure sua chave Gemini em Key para usar a IA."})
                return
            try:
                reply = call_gemini(
                    api_key=api_key,
                    prompt_text=msg,
                    history=data.get("history", []),
                    mode=data.get("mode", "pessoal"),
                )
                self._send_json(200, {"ok": True, "reply": reply})
            except urllib.error.HTTPError as err:
                err_msg = err.read().decode("utf-8", errors="ignore")
                self._send_json(err.code, {"ok": False, "error": f"Falha na API ({err.code}): {err_msg[:180]}"})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": f"Erro interno: {exc}"})
            return

        if parsed.path == "/api/device/notify":
            title = str(data.get("title") or "JARVIS APS").strip()[:80]
            content = str(data.get("content") or "Alerta disparado").strip()[:240]
            res = run_termux_cmd(["termux-notification", "-t", title, "-c", content])
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if parsed.path == "/api/device/torch":
            state = "on" if data.get("on") else "off"
            res = run_termux_cmd(["termux-torch", state])
            self._send_json(200 if res.get("ok") else 400, res)
            return

        self._send_json(404, {"ok": False, "error": "Rota não encontrada"})


if __name__ == "__main__":
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), JarvisHandler) as httpd:
        print(f"JARVIS APS rodando em http://127.0.0.1:{PORT}")
        httpd.serve_forever()
