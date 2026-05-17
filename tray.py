"""시스템 트레이 — pystray. 종료·토큰·업데이트·브라우저."""
from __future__ import annotations

import threading
import webbrowser
from typing import Callable

from PIL import Image, ImageDraw
import pystray


# 트레이 알림 전송용 글로벌 참조 (notify 함수가 사용)
_icon_ref: dict = {"icon": None}


def _icon_image() -> Image.Image:
    img = Image.new("RGB", (64, 64), color="#1f6feb")
    d = ImageDraw.Draw(img)
    d.text((18, 16), "₩", fill="white")
    return img


def notify(title: str, message: str) -> None:
    icon = _icon_ref.get("icon")
    if icon is not None:
        try:
            icon.notify(message, title=title)
        except Exception:
            pass


def run_tray(
    port: int,
    on_token_setup: Callable[[], None],
    on_check_update: Callable[[], None],
    on_apply_now: Callable[[], None],
    on_quit: Callable[[], None],
) -> threading.Thread:
    url = f"http://localhost:{port}/"

    def open_browser(_=None, __=None):
        webbrowser.open(url)

    def token_setup(_=None, __=None):
        on_token_setup()

    def check_update(_=None, __=None):
        on_check_update()

    def apply_now(_=None, __=None):
        on_apply_now()

    def quit_(_=None, __=None):
        on_quit()
        icon.stop()

    menu = pystray.Menu(
        pystray.MenuItem("브라우저 열기", open_browser, default=True),
        pystray.MenuItem("토큰 설정", token_setup),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("업데이트 확인", check_update),
        pystray.MenuItem("업데이트 적용 후 재시작", apply_now),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("종료", quit_),
    )
    icon = pystray.Icon("evaltax", _icon_image(), "evaltax — 평가·양도세", menu)
    _icon_ref["icon"] = icon

    t = threading.Thread(target=icon.run, daemon=True)
    t.start()
    return t
