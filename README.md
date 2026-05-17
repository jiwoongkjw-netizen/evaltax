# evaltax (Python EXE)

평가·예상양도세 통합 데스크톱 앱. **세무사랑 .exe 배포 패턴**.

## 빠른 시작 (관리자)

```bash
build.bat       # PyInstaller로 dist\evaltax.exe 생성
```
그 다음 Inno Setup Compiler에 `installer.iss` 끌어다 놓고 Ctrl+F9 → `installer\evaltax-setup-0.2.0.exe`.

## 빠른 시작 (직원 PC)

1. `evaltax-setup-X.X.X.exe` 더블클릭
2. 설치 마법사 → 완료
3. 시작메뉴 또는 바탕화면 evaltax 실행
4. 첫 실행: 트레이 아이콘 → "토큰 설정" → api-hub HUB_TOKEN 붙여넣기
5. 일상: 트레이의 "브라우저 열기" 또는 자동 열린 창에서 주소 입력 → 결과

자세한 가이드는 `CLAUDE.md`.
