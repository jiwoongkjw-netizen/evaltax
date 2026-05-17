"""설정·시크릿·경로 — DPAPI 기반 사용자 계정 잠금 저장."""
import json
import os
import sys
from pathlib import Path


def appdata_dir() -> Path:
    """사용자별 데이터 폴더 — %APPDATA%\\evaltax."""
    base = Path(os.environ.get("APPDATA", str(Path.home() / "AppData" / "Roaming")))
    d = base / "evaltax"
    d.mkdir(parents=True, exist_ok=True)
    return d


def resource_path(rel: str) -> Path:
    """PyInstaller --onefile에서 번들된 리소스 경로 (개발 시는 src 루트 기준)."""
    if getattr(sys, "_MEIPASS", None):
        return Path(sys._MEIPASS) / rel  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent.parent / rel


TOKEN_FILE = appdata_dir() / "hub_token.enc"
CONFIG_FILE = appdata_dir() / "config.json"
HUB_BASE_DEFAULT = "https://api-hub.jiwoongkjw.workers.dev"


def dpapi_encrypt(plaintext: str) -> bytes:
    import win32crypt  # type: ignore[import-not-found]
    return win32crypt.CryptProtectData(plaintext.encode("utf-8"), "evaltax_hub_token", None, None, None, 0)


def dpapi_decrypt(cipher: bytes) -> str:
    import win32crypt  # type: ignore[import-not-found]
    _, plain = win32crypt.CryptUnprotectData(cipher, None, None, None, 0)
    return plain.decode("utf-8")


def save_token(token: str) -> None:
    TOKEN_FILE.write_bytes(dpapi_encrypt(token))


def load_token() -> str | None:
    if not TOKEN_FILE.exists():
        return None
    try:
        return dpapi_decrypt(TOKEN_FILE.read_bytes())
    except Exception:
        return None


def load_config() -> dict:
    if not CONFIG_FILE.exists():
        return {"hub_base": HUB_BASE_DEFAULT, "port": 5577, "office_name": "세담택스 경기남부지점"}
    return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))


def save_config(cfg: dict) -> None:
    CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
