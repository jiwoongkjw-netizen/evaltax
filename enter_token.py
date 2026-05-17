"""HUB_TOKEN 입력 GUI — tkinter. DPAPI로 사용자 계정 잠금 저장."""
import tkinter as tk
from tkinter import messagebox, ttk

from lib import config


def open_token_window() -> bool:
    root = tk.Tk()
    root.title("evaltax — 토큰 설정")
    root.geometry("480x260")
    root.resizable(False, False)

    success = {"v": False}

    ttk.Label(root, text="api-hub HUB_TOKEN 입력", font=("Malgun Gothic", 12, "bold")).pack(pady=(16, 4))
    ttk.Label(root, text="api-hub /admin 에서 발급받은 hub_xxx 토큰을 붙여넣으세요.\n"
                          "DPAPI로 Windows 사용자 계정 잠금 저장됩니다.",
              font=("Malgun Gothic", 9), foreground="#555").pack(pady=(0, 12))

    entry = tk.Entry(root, width=58, show="*", font=("Consolas", 10))
    entry.pack(padx=20, pady=4)
    entry.focus_set()

    existing = config.load_token()
    if existing:
        entry.insert(0, existing)
        ttk.Label(root, text="(기존 토큰이 자동 입력됨 — 변경 시 새 값 입력 후 저장)",
                  font=("Malgun Gothic", 8), foreground="#888").pack()

    show_var = tk.BooleanVar(value=False)
    def toggle():
        entry.config(show="" if show_var.get() else "*")
    ttk.Checkbutton(root, text="토큰 표시", variable=show_var, command=toggle).pack(pady=4)

    btns = ttk.Frame(root)
    btns.pack(pady=12)

    def on_save():
        v = entry.get().strip()
        if not v:
            messagebox.showerror("오류", "토큰을 입력하세요.")
            return
        if not v.startswith("hub_"):
            if not messagebox.askyesno("확인", "토큰이 'hub_' 로 시작하지 않습니다. 그래도 저장할까요?"):
                return
        try:
            config.save_token(v)
            success["v"] = True
            messagebox.showinfo("완료", "토큰이 암호화되어 저장되었습니다.")
            root.destroy()
        except Exception as e:
            messagebox.showerror("실패", f"저장 실패: {e}")

    def on_cancel():
        root.destroy()

    ttk.Button(btns, text="저장", command=on_save, width=12).grid(row=0, column=0, padx=6)
    ttk.Button(btns, text="취소", command=on_cancel, width=12).grid(row=0, column=1, padx=6)

    root.mainloop()
    return success["v"]


if __name__ == "__main__":
    open_token_window()
