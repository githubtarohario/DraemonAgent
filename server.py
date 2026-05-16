"""
server.py - ドラえもん Generative Agents 専用サーバー
静的ファイル配信 + Ollama 自動起動 API を提供する

使い方:
    python server.py
    → http://localhost:8080 で起動
"""

import http.server
import socketserver
import subprocess
import json
import urllib.request
import urllib.error
import time
import os
import sys
import threading


# ── 設定 ──────────────────────────────────────────────────────
PORT         = 8080
OLLAMA_URL   = "http://localhost:11434"
OLLAMA_MODEL = "gemma4:e4b"   # デフォルトで起動するモデル
# ─────────────────────────────────────────────────────────────


def is_ollama_running() -> bool:
    """Ollama サーバーが起動中かどうかを確認する。"""
    try:
        urllib.request.urlopen(f"{OLLAMA_URL}/api/tags", timeout=2)
        return True
    except Exception:
        return False


def start_ollama_server() -> dict:
    """
    Ollama サーバーを起動する。
    - すでに起動中なら {'status': 'already_running'} を返す
    - 起動に成功したら {'status': 'started'} を返す
    - 起動に失敗したら {'status': 'error', 'message': ...} を返す
    """
    if is_ollama_running():
        return {"status": "already_running"}

    # ollama コマンドのパスを探す
    ollama_cmd = "ollama"
    if sys.platform == "win32":
        # Windows: Program Files や PATH を探す
        candidates = [
            r"C:\Users\%s\AppData\Local\Programs\Ollama\ollama.exe" % os.environ.get("USERNAME", ""),
            r"C:\Program Files\Ollama\ollama.exe",
            "ollama.exe",
            "ollama",
        ]
        for c in candidates:
            expanded = os.path.expandvars(c)
            if os.path.isfile(expanded):
                ollama_cmd = expanded
                break

    try:
        # バックグラウンドで `ollama serve` を起動する
        kwargs = {
            "stdout": subprocess.DEVNULL,
            "stderr": subprocess.DEVNULL,
        }
        if sys.platform == "win32":
            # Windows では新しいコンソールウィンドウを開かない
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW

        subprocess.Popen([ollama_cmd, "serve"], **kwargs)

        # 起動を最大10秒待つ（500ms × 20回）
        for _ in range(20):
            time.sleep(0.5)
            if is_ollama_running():
                return {"status": "started", "model": OLLAMA_MODEL}

        return {"status": "error", "message": "Ollama は起動しましたが応答がありません"}

    except FileNotFoundError:
        return {
            "status": "error",
            "message": "ollama コマンドが見つかりません。https://ollama.com からインストールしてください",
        }
    except Exception as e:
        return {"status": "error", "message": str(e)}


class GameHandler(http.server.SimpleHTTPRequestHandler):
    """静的ファイル配信 + /api/* エンドポイントを持つリクエストハンドラー。"""

    def do_OPTIONS(self):
        """CORS プリフライトリクエストに応答する。"""
        self.send_response(200)
        self._add_cors_headers()
        self.end_headers()

    def do_POST(self):
        """POST リクエストを処理する。"""
        if self.path == "/api/start-ollama":
            self._handle_start_ollama()
        else:
            self.send_response(404)
            self.end_headers()

    def _handle_start_ollama(self):
        """
        POST /api/start-ollama
        Ollama サーバーを起動して結果を JSON で返す。
        """
        print(f"[API] /api/start-ollama が呼ばれました")
        result = start_ollama_server()
        print(f"[API] 結果: {result}")

        body = json.dumps(result, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._add_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _add_cors_headers(self):
        """CORS ヘッダーを追加する（同一オリジンから呼ぶため基本不要だが念のため）。"""
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def log_message(self, fmt, *args):
        """静的ファイルのアクセスログを抑制する（API のみ表示）。"""
        path = args[0] if args else ""
        if "/api/" in str(path):
            super().log_message(fmt, *args)


def main():
    os.chdir(os.path.dirname(os.path.abspath(__file__)))

    with socketserver.TCPServer(("", PORT), GameHandler) as server:
        server.allow_reuse_address = True
        print(f"✅ サーバー起動: http://localhost:{PORT}")
        print(f"   Ctrl+C で停止")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nサーバーを停止しました")


if __name__ == "__main__":
    main()
