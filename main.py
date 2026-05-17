"""evaltax 엔트리포인트 — EXE의 메인.

흐름:
  0) maybe_apply_pending_update() — 대기 중인 업데이트 있으면 적용 + 자신 종료
  1) 토큰 없으면 GUI로 입력 받기
  2) uvicorn으로 FastAPI 서버 백그라운드 실행 (localhost:5577)
  3) 시스템 트레이 아이콘
  4) 기본 브라우저 자동 열기
  5) 백그라운드 업데이트 체크 + 다운로드 (다음 시작 시 적용됨)
  6) 트레이에서 종료할 때까지 대기
"""
from __future__ import annotations

import sys
import threading
import time
import webbrowser

import uvicorn

from lib import config
from lib.updater import (
    maybe_apply_pending_update,
    check_and_download_in_background,
    is_update_pending,
)
from enter_token import open_token_window
from tray import run_tray, notify
from app import app


def ensure_token() -> bool:
    if config.load_token():
        return True
    return open_token_window()


def start_server(port: int) -> threading.Thread:
    cfg = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(cfg)

    def _run():
        server.run()

    t = threading.Thread(target=_run, daemon=True)
    t.start()
    for _ in range(50):
        if server.started:
            break
        time.sleep(0.1)
    return t


def main() -> int:
    # 0) 대기 중인 업데이트가 있으면 여기서 자기 교체 후 종료 (이 줄 이후 코드 안 돌아감)
    maybe_apply_pending_update()

    cfg = config.load_config()
    port: int = int(cfg.get("port", 5577))

    if not ensure_token():
        pass  # 토큰 없으면 서버는 띄우되 호출 시 401

    start_server(port)

    quit_event = threading.Event()
    update_info_box: dict = {"info": None}

    def on_token_setup():
        open_token_window()

    def on_check_update():
        # 강제 체크 (트레이 메뉴)
        def cb(info):
            update_info_box["info"] = info
            notify(f"새 버전 {info['version']} 다운로드 완료",
                   "다음 시작 시 자동 적용됩니다. 지금 적용하려면 트레이의 '업데이트 적용 후 재시작' 클릭.")
        check_and_download_in_background(callback=cb)

    def on_apply_now():
        if is_update_pending():
            # 자기 종료하면 main.py 다음 시작 시 maybe_apply_pending_update가 적용
            quit_event.set()
        else:
            notify("적용할 업데이트 없음", "트레이의 '업데이트 확인'으로 먼저 체크하세요.")

    def on_quit():
        quit_event.set()

    run_tray(port,
             on_token_setup=on_token_setup,
             on_check_update=on_check_update,
             on_apply_now=on_apply_now,
             on_quit=on_quit)
    webbrowser.open(f"http://localhost:{port}/")

    # 시작 직후 백그라운드로 자동 체크 (조용히, 알림은 새 버전 있을 때만)
    def silent_cb(info):
        update_info_box["info"] = info
        notify(f"새 버전 {info['version']} 다운로드됨",
               "다음 실행 시 자동 적용됩니다.")
    check_and_download_in_background(callback=silent_cb)

    quit_event.wait()
    # 종료 시 .new 있으면 즉시 helper 띄움 (재시작 없이 적용은 maybe_apply_pending_update가 처리)
    return 0


if __name__ == "__main__":
    sys.exit(main())
