"""자동 업데이트 — GitHub Releases 기반.

흐름:
  1) 앱 시작 시 maybe_apply_pending_update() — .new 파일 있으면 자기 교체 후 재시작
  2) 서버 띄운 후 백그라운드로 check_and_download_in_background() — 새 버전이면 .new로 다운로드
  3) 다음 앱 시작 시 1번에서 적용 → 자동 갱신 (사용자 무개입)
  4) 트레이 "업데이트 확인" 메뉴로 수동 트리거 가능

매니페스트 소스 = GitHub Releases.
  GET https://api.github.com/repos/{owner}/{repo}/releases/latest
  → tag_name = "v0.3.0", assets[].browser_download_url = .exe URL

자기 교체 패턴:
  현재 EXE → .new 파일 다운로드 옆에 둠
  다음 시작 시 발견 → helper.bat 띄움 (DETACHED) → 자신 종료
  helper.bat: 현재 EXE 종료 대기 → .new 로 덮어쓰기 → 새 EXE 실행 → 자기 삭제
"""
from __future__ import annotations

import os
import subprocess
import sys
import threading
from pathlib import Path

import httpx

from .version import APP_VERSION, DEFAULT_UPDATE_REPO
from . import config


def _exe_path() -> Path:
    """현재 실행 중인 EXE 경로 (PyInstaller --onefile에선 dist/evaltax.exe)."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve()
    # 개발 모드 — main.py 위치
    return Path(__file__).resolve().parent.parent / "main.py"


def _parse_version(v: str) -> tuple[int, ...]:
    v = v.strip().lstrip("v")
    parts: list[int] = []
    for x in v.split("."):
        try: parts.append(int(x))
        except ValueError: parts.append(0)
    return tuple(parts) or (0,)


def _is_newer(remote: str, local: str) -> bool:
    return _parse_version(remote) > _parse_version(local)


def check_update_github(repo: str | None = None) -> dict | None:
    """새 버전 있으면 정보 반환, 없으면 None."""
    cfg = config.load_config()
    repo = repo or cfg.get("update_repo") or DEFAULT_UPDATE_REPO
    try:
        r = httpx.get(
            f"https://api.github.com/repos/{repo}/releases/latest",
            headers={"accept": "application/vnd.github+json"},
            timeout=10.0,
        )
        if r.status_code != 200:
            return None
        data = r.json()
    except Exception:
        return None

    tag = (data.get("tag_name") or "").strip()
    if not tag or not _is_newer(tag, APP_VERSION):
        return None

    # .exe asset 선택 (이름에 'evaltax' 포함된 첫 .exe)
    download_url = None
    size = 0
    for asset in data.get("assets") or []:
        name = (asset.get("name") or "").lower()
        if name.endswith(".exe") and "evaltax" in name and "setup" not in name:
            download_url = asset.get("browser_download_url")
            size = asset.get("size") or 0
            break
    if not download_url:
        return None

    return {
        "version": tag.lstrip("v"),
        "download_url": download_url,
        "size": size,
        "notes": (data.get("body") or "")[:1500],
        "released_at": data.get("published_at"),
    }


def download_update(url: str, target_dir: Path) -> Path | None:
    """target_dir/evaltax.exe.new 로 다운로드. 성공 시 경로 반환."""
    target = target_dir / "evaltax.exe.new"
    try:
        with httpx.stream("GET", url, follow_redirects=True, timeout=180.0) as r:
            r.raise_for_status()
            with open(target, "wb") as f:
                for chunk in r.iter_bytes(64 * 1024):
                    f.write(chunk)
        return target
    except Exception:
        if target.exists():
            try: target.unlink()
            except OSError: pass
        return None


def is_update_pending() -> bool:
    return (_exe_path().parent / "evaltax.exe.new").exists()


def maybe_apply_pending_update() -> bool:
    """앱 시작 시 호출. .new 발견하면 helper.bat 띄우고 자신 종료. 반환은 안 함 (sys.exit)."""
    if not getattr(sys, "frozen", False):
        return False  # 개발 모드에서는 자기 교체 안 함
    cur = _exe_path()
    new = cur.parent / "evaltax.exe.new"
    if not new.exists():
        return False

    bat = cur.parent / "_evaltax_apply_update.bat"
    # cp949로 저장 — 한국어 cmd 호환
    script = f"""@echo off
chcp 65001 > nul
:wait_loop
  timeout /t 1 /nobreak > nul
  del "{cur}" 2>nul
  if exist "{cur}" goto wait_loop
move /y "{new}" "{cur}" > nul
start "" "{cur}"
del /q "{bat}"
"""
    try:
        bat.write_text(script, encoding="cp949")
    except Exception:
        return False
    # DETACHED_PROCESS=0x00000008 + CREATE_NEW_PROCESS_GROUP=0x00000200
    subprocess.Popen(
        ["cmd", "/c", str(bat)],
        creationflags=0x00000208,
        close_fds=True,
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    os._exit(0)


def check_and_download_in_background(callback=None) -> threading.Thread:
    """백그라운드 스레드에서 체크 + 새 버전 다운로드. callback(info) 호출 (있을 때만)."""
    def _run():
        try:
            info = check_update_github()
            if not info:
                return
            # 이미 같은 버전 .new 있으면 스킵
            cur = _exe_path()
            marker = cur.parent / "evaltax.exe.new.version"
            if marker.exists() and marker.read_text(encoding="utf-8").strip() == info["version"]:
                return
            target = download_update(info["download_url"], cur.parent)
            if target:
                try: marker.write_text(info["version"], encoding="utf-8")
                except OSError: pass
                if callback:
                    try: callback(info)
                    except Exception: pass
        except Exception:
            pass
    t = threading.Thread(target=_run, daemon=True, name="updater")
    t.start()
    return t
