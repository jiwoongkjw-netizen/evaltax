# evaltax — 평가·예상양도세 통합 데스크톱 앱 (Python EXE)

세무사 PC에서 .exe 더블클릭 → 자동 로컬 HTTP 서버 + 브라우저 자동 열림 → 주소 입력 → 평가·세액 보고서.

## 트랙 정책

[[project_valuation_split]]의 **트랙 1**. 외부 데이터는 [[project_api_hub]] 경유. Workers 버전(`src.bak.workers/`)은 백업 보존.

## 스택

- Python 3.13 (FastAPI + uvicorn + httpx)
- tkinter (토큰 입력 GUI), pystray (시스템 트레이), pywin32 (DPAPI)
- PyInstaller → `dist\evaltax.exe` (단일 파일, ~25MB)
- Inno Setup → `installer\evaltax-setup-X.X.X.exe`

## 파일 구조

```
11_평가양도세/
├── lib/
│   ├── config.py         설정·시크릿 (DPAPI)
│   ├── hub.py            ★ api-hub 클라이언트 (Python 정본, async httpx)
│   ├── address.py        주소 정규화 + PNU
│   └── classifier.py     자산유형 판별
├── evaluators/
│   ├── apartment.py      공동주택 §49⑤
│   └── land_building.py  토지+건물 (공시지가 + 국세청 기준시가)
├── tax/
│   ├── donation.py       증여세
│   └── transfer.py       양도세
├── ui/index.html         세무사용 입력 UI
├── app.py                FastAPI 메인
├── enter_token.py        토큰 입력 GUI
├── tray.py               시스템 트레이
├── main.py               EXE 엔트리포인트
├── requirements.txt
├── build.bat             PyInstaller 빌드
├── installer.iss         Inno Setup 스크립트
├── src.bak.workers/      Workers TS 버전 백업
└── dist/evaltax.exe      빌드 산출물
```

## hub.py — api-hub Python 클라이언트 (재사용 표준)

새 Python 도구가 api-hub를 쓸 때 `lib/hub.py` + `lib/config.py` 복사 → 즉시 사용. async/await + Promise.all(asyncio.gather) 패턴.

```python
async with HubClient(base, token) as hub:
    results = await hub.parallel(
        bldreg=hub.bldreg_title(parts),
        trades=hub.molit_apt_trade_months("41220", ["202604","202605"]),
        land=hub.ned_land_price(pnu),
    )
```

## 빌드 (관리자 PC)

```bash
cd C:\dev\00_개발도구\11_평가양도세
build.bat
```
→ `dist\evaltax.exe` 생성. 그 다음 Inno Setup Compiler로 `installer.iss` 컴파일 → `installer\evaltax-setup-0.2.0.exe`.

## 배포 (직원 PC) — 최초 1회만

1. `evaltax-setup-X.X.X.exe` 전달
2. 직원: setup.exe 더블클릭 → 설치 마법사 → 완료 (사용자 LocalAppData 설치, 관리자 권한 불필요)
3. 첫 실행: 트레이 "토큰 설정" → HUB_TOKEN 입력 (DPAPI 암호화)
4. 일상: 바탕화면 아이콘 → 자동 브라우저

## 자동 업데이트 — GitHub Releases 기반

**아키텍처:**
- 매니페스트 소스: `https://api.github.com/repos/{repo}/releases/latest` (공개·rate limit IP당 60/hour)
- 자산: release에 첨부된 `evaltax-X.X.X.exe` (setup.exe 아님)
- 클라이언트 흐름:
  1. 시작 시 `maybe_apply_pending_update()` — `evaltax.exe.new` 있으면 helper.bat로 자기 교체 후 종료 → 새 EXE가 다시 시작
  2. 서버 띄운 후 백그라운드로 `check_and_download_in_background()` — 새 버전이면 `.new`로 다운로드 (마커 파일로 중복 다운로드 방지)
  3. 다음 시작 시 1번에서 적용 (사용자 무개입)
  4. 트레이 "업데이트 확인" 메뉴로 강제 트리거 가능. "업데이트 적용 후 재시작"으로 즉시 적용
- 사용자별 설치 (LocalAppData) 덕분에 표준 권한으로 자기 교체 가능 — UAC 프롬프트 없음

**관리자 새 버전 배포 절차:**
```bash
# 1) lib/version.py의 APP_VERSION을 새 버전으로 수정 (또는 release.bat가 자동)
# 2) release.bat 실행 — 빌드 + GitHub Release 생성 + EXE 업로드
release.bat 0.3.0
```

`gh` CLI(`winget install GitHub.cli` 또는 `https://cli.github.com/`) 설치 + `gh auth login` 필요.

대안 수동 절차:
1. `lib/version.py`의 APP_VERSION = "0.3.0" 으로 변경
2. `build.bat` → `dist/evaltax.exe`
3. 이름 `evaltax-0.3.0.exe`로 복사
4. GitHub repo `jiwoongkjw-netizen/evaltax` → Releases → New release
5. Tag `v0.3.0`, asset에 `evaltax-0.3.0.exe` 첨부 → Publish

**자동 적용 시점:**
- 직원 PC가 evaltax 실행 중이면 → 백그라운드 다운로드만 → **다음 더블클릭 시** 자동 갱신
- 즉시 적용 원하면 트레이 "업데이트 적용 후 재시작"

**update repo 변경 (선택):**
`%APPDATA%\evaltax\config.json`에 `"update_repo": "owner/repo"` 추가 → 기본값(jiwoongkjw-netizen/evaltax) 대신 사용

## 사용 규칙 (Claude Code가 작업할 때)

1. **외부 API는 무조건 HubClient 경유** — 직접 httpx 호출 금지. 토큰·로깅 일관 관리
2. **병렬화 필수** — `await hub.parallel(...)` 또는 `asyncio.gather`
3. **자산유형 판별은 1회** — `classify_asset(hub, parts)` 결과로 분기
4. **평가 산식 표준** — 건물 기준시가에 위치지수·잔가율 포함. [[feedback_standard_appraisal_formula]]
5. **연도별 계수 갱신** — `evaluators/land_building.py:BUILDING_STD_BY_YEAR` 매년 NTS 고시 확인 후 수정
6. **시크릿은 DPAPI 저장만** — 평문 파일·환경변수 금지
7. **PyInstaller 옵션 변경 시 build.bat 동기화** — hidden-import 누락 시 EXE 실행 오류

## 엔드포인트

| Path | 설명 |
|---|---|
| `GET /` | UI |
| `GET /v1/eval/resolve?q=` | 주소·PNU 인식 |
| `GET /v1/eval/classify?q=` | 자산유형 판별 |
| `POST /v1/eval/run` | 평가 실행 |
| `POST /v1/tax/donation` | 증여세 |
| `POST /v1/tax/transfer` | 양도세 |
| `GET /health` | 헬스체크 |

## TODO

- 양도세 단기보유 세율(1년 미만/1~2년) + 다주택 중과 자동판정
- 영업권·비상장주식 평가 모듈
- 보고서 PDF 생성 + 인쇄
- 연도별 NTS 건물기준시가 계수 정확값 (현재 추정)
- 양도세 환산취득가액 자동 산정 (취득가 미상 케이스)
- SHA256 체크섬 검증 (현재는 다운로드만 — github URL 신뢰)
