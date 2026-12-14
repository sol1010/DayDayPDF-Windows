# anfyPDF for Windows

[![최신 정식 버전](https://img.shields.io/github/v/release/sol1010/DayDayPDF-Windows?display_name=release&label=latest&color=2563eb)](https://github.com/sol1010/DayDayPDF-Windows/releases/latest)
[![최신 설치 파일 다운로드 수](https://img.shields.io/github/downloads/sol1010/DayDayPDF-Windows/latest/anfyPDF.Setup.exe?label=downloads%40latest&color=16835f)](https://github.com/sol1010/DayDayPDF-Windows/releases/latest)
[![라이선스 GPL-3.0-only](https://img.shields.io/badge/license-GPL--3.0--only-6366f1)](LICENSE)

anfyPDF는 개인과 기업 모두 **광고 없이 무료로** 사용할 수 있는 오픈소스 PDF 뷰어·편집기입니다. PDF를 PC에서 열고, 글을 쓰고, 페이지와 개체를 편집하거나 인쇄할 수 있습니다.

**[Windows 10/11 x64용 다운로드](https://github.com/sol1010/DayDayPDF-Windows/releases/latest/download/anfyPDF.Setup.exe)** (`anfyPDF.Setup.exe`) · [최신 버전 변경 사항](https://github.com/sol1010/DayDayPDF-Windows/releases/latest)

> [!IMPORTANT]
> **anfyPDF의 공식 다운로드 경로는 아래 두 곳뿐입니다.**
>
> - 공식 홈페이지 · <https://pdf.dayday.kr/download/>
> - 공식 GitHub 릴리스 · <https://github.com/sol1010/DayDayPDF-Windows/releases>
>
> 처음 설치할 때는 위 링크에서 `anfyPDF.Setup.exe`를 받으세요. 다른 사이트에서 받은 파일은 이름이 같아도 변조됐을 수 있으니 실행하지 마세요.

## anfyPDF PC 화면 둘러보기

같은 PDF의 3쪽을 세 가지 테마로 열었습니다. 이미지를 누르면 원본 크기로 볼 수 있습니다.

[![라이트 글래스와 Studio 작업 환경으로 설계안을 연 화면](docs/screenshots/editor-glass-light-1440.webp)](docs/screenshots/editor-glass-light-1440.webp?raw=true)

아래쪽에 도구 모음을 띄운 **Studio**, 상단 리본을 펼친 **Office**, 양옆에 도구를 둔 **Engineering**입니다. 문서를 열어 둔 채 마음에 드는 테마로 바꿀 수 있습니다.

| Office · 화이트 | Engineering · 다크 글래스 |
| :---: | :---: |
| [![화이트 모드에서 탭별로 편집 도구를 모아 둔 Office 리본](docs/screenshots/office.webp)](docs/screenshots/office.webp?raw=true) | [![Engineering 테마에서 동일한 3쪽과 양옆 도구를 보여 주는 화면](docs/screenshots/editor-glass-dark-1440.webp)](docs/screenshots/editor-glass-dark-1440.webp?raw=true) |

**필요한 페이지만 저장하거나 인쇄하기**

페이지 정리에서 3, 5, 7쪽을 선택해 한 파일로 추출하거나 바로 인쇄할 수 있습니다. 인쇄 미리보기에서는 좌우 방향키나 `A`와 `D`로 선택한 페이지만 넘겨 봅니다.

| 페이지 정리 · 3, 5, 7쪽 선택 | 인쇄 미리보기 · 선택한 세 쪽 중 두 번째 |
| :---: | :---: |
| [![열두 쪽 중 세 쪽을 고른 페이지 정리 화면](docs/screenshots/organize.webp)](docs/screenshots/organize.webp?raw=true) | [![선택한 평면도의 용지 방향과 인쇄 범위를 확인하는 화면](docs/screenshots/print.webp)](docs/screenshots/print.webp?raw=true) |

[작업 환경 설정 화면](docs/screenshots/customize.webp?raw=true)에서 **Studio, Office, Engineering, Focus, Touch, Task Hub** 중 원하는 테마를 고르고 디자인과 색상 모드를 따로 지정할 수 있습니다. 기본 단축키는 썸네일 `F4`, 작업 도구 모음 `F5`, 문서 속성 `F6`, 상단 도구 모음 `F7`입니다.

패널을 켜거나 끄면 열린 탭과 새 탭에 바로 반영되고, 앱을 다시 열어도 유지됩니다. 작업 도구 모음은 작업 환경별로 표시 상태를 기억합니다.

### 다른 PDF에 페이지 복사

썸네일을 다른 창이나 다른 탭의 썸네일 사이에 놓으면 표시된 위치에 복사됩니다. 여러 쪽을 선택해 끌어도 원본의 순서를 유지합니다.

- 대상 탭 위에 잠시 멈추면 그 탭으로 전환됩니다. 탭 이름 위에 바로 놓으면 문서 끝에 추가됩니다.
- 다른 탭에 복사할 때는 원본 페이지가 그대로 남습니다. 같은 탭 안에서 끌면 순서가 바뀝니다.

[공식 홈페이지에서 화면 비교하기](https://pdf.dayday.kr/download/#screens) · [최신 변경 사항](https://github.com/sol1010/DayDayPDF-Windows/releases/latest)

## 설치

다운로드한 `anfyPDF.Setup.exe`를 실행하세요. 릴리스에 함께 있는 `DayDayPDF.Setup.exe`는 이전 버전의 자동 업데이트용입니다. 앱 화면에는 WebView2 Runtime이 필요합니다.

<details>
<summary>설치 파일이 원본과 같은지 확인하는 방법</summary>

1. [공식 GitHub 릴리스](https://github.com/sol1010/DayDayPDF-Windows/releases)에서 설치 파일과 **같은 버전**의 `SHA256SUMS.txt`를 받으세요.
2. 설치 파일을 저장한 폴더에서 PowerShell을 열고 아래 명령을 실행하세요.

   ```powershell
   (Get-FileHash .\anfyPDF.Setup.exe -Algorithm SHA256).Hash
   ```

3. 출력된 값과 `SHA256SUMS.txt`의 `anfyPDF.Setup.exe` 앞에 적힌 값을 비교하세요. 영문 대소문자는 구분하지 않습니다. 값이 다르면 파일을 실행하지 마세요.

</details>

설치 프로그램은 Windows 기본 드라이버로 anfyPDF 가상 프린터 하나를 등록합니다. 드라이버나 프린터 포트를 추가할 때 Windows에서 관리자 권한을 요청할 수 있습니다. 인쇄 수신기는 로그인할 때 실행됩니다. 수신기가 종료되거나 응답을 멈추면 자동으로 다시 실행해 대기열의 인쇄를 이어서 처리합니다.

제거하면 앱과 가상 프린터가 삭제됩니다. 자동 저장한 문서와 세션 목록은 사용자 계정의 `%LOCALAPPDATA%\SolPdfEditor\Preview`에 보관됩니다. 완전히 지우려면 필요한 문서를 저장하고 앱을 종료한 뒤 해당 폴더를 삭제하세요.

## 자동 업데이트

설치본의 **설정 → 일반 설정 → 자동 업데이트**를 켜면 바로 새 버전을 확인합니다. 앱을 다시 시작하거나 켜 둔 채 12시간이 지나도 확인합니다. 다운로드가 끝나면 마지막 창을 정상적으로 닫으면 업데이트를 설치하고 편집기를 다시 엽니다. 토글을 끄면 다운로드와 예약된 설치가 취소됩니다. 기본값은 꺼짐입니다.

업데이트는 이 공개 저장소의 최신 정식 릴리스를 사용합니다. 배포할 때 소스와 설치 파일의 버전을 일치시키고, 릴리스 이름에는 앱에 표시되는 버전을, 태그에는 Windows 파일 버전을 사용합니다. 예를 들어 `anfyPDF 0.1`의 태그는 `v27.0.1.0`입니다. `anfyPDF.Setup.exe`, `anfyPDF.exe`, `SHA256SUMS.txt` 및 이전 설치본의 업데이트용 `DayDayPDF.Setup.exe`, `DayDayPDF.exe`를 첨부하고 최신 릴리스로 지정합니다. 앱은 설치 파일의 크기, GitHub가 제공하는 SHA-256, 파일 버전을 확인합니다. 초안과 사전 릴리스는 자동 업데이트 대상에서 제외됩니다.

## 인쇄

인쇄 창에서 **anfyPDF**를 선택하세요. 지원하는 인쇄 작업에는 고속 변환이 자동으로 적용됩니다. 기본 용지는 A4이며 인쇄 창에서 원본에 맞게 변경할 수 있습니다. 프린터 상태는 **준비**, 위치는 **anfyPDF Port**로 등록됩니다. PDF 변환이 실패하면 원본 작업을 대기열에 보관하고 자동으로 다시 시도합니다.

이미지의 표시 영역이 여러 번 잘린 문서에서도 겹치는 부분을 계산해 고속 변환합니다. 인쇄 데이터를 받는 도중 변환이 중단되면 수신을 마친 뒤 다시 시도합니다.

파일 메뉴에서 **인쇄**를 열고 용지를 **자동 (원본 크기)**로 선택하면 페이지마다 PDF의 크기와 방향을 사용합니다. 실제 출력 영역과 급지할 수 있는 용지는 프린터에 따라 다릅니다. 용지 크기나 방향이 바뀌면 별도 작업으로 전송하므로 양면 인쇄에서는 새 용지로 시작합니다.

인쇄 준비 중에는 **Esc**로 취소할 수 있습니다. 프린터 전송이 시작되면 **Esc**로 아직 보내지 않은 작업을 취소할 수 있습니다. 이미 보낸 작업은 Windows 인쇄 대기열에서 파일명을 찾아 취소하세요.

## 빌드

Windows x64, Node.js 22 이상, .NET 10 SDK가 필요합니다. SDK 버전은 `windows/global.json`에서 확인할 수 있습니다. 저장소 루트의 PowerShell에서 실행합니다.

```powershell
.\windows\build-release.ps1
npm test
```

설치 프로그램, 단독 실행 파일, SHA-256 목록은 `windows/artifacts/`에 생성됩니다. 편집 화면의 소스는 `src/`에, Windows 호스트와 설치 프로그램은 `windows/`에 있습니다.

보안 문제를 발견하면 [비공개 신고 안내](SECURITY.md)를 확인하세요.

## 라이선스

anfyPDF의 PC 소스와 직접 제작한 도구 아이콘에는 [GPL-3.0-only](LICENSE)가 적용됩니다. 외부 라이브러리와 함께 배포하는 글꼴의 고지는 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)에 있습니다. PC에 설치된 시스템 글꼴은 실행 시 조회합니다.
