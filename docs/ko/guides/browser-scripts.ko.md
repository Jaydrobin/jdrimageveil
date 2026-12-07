# 브라우저 대본 지침

웹 화면을 headless 브라우저로 확인하는 느린 시험과 재현·확인·측정 대본을 쓰거나 고칠 때 쓰는 기준이다. 단계별 시간 제한, 실패가 이어질 때 멈추기, 띄운 브라우저를 모든 판에 다시 쓰기, 대화상자 감시, 종료, 기록, 대본을 두는 자리 같은 대본 일반 원칙은 docs/guides/verification-scope.md의 "대본" 절을, 기다리는 방식과 시나리오의 시간 제한은 같은 지침의 "실행 비용" 절을 따른다.

## 사용자 동작과 외부 서비스

- 팝업(`window.open`)·클립보드처럼 사용자 동작이 필요한 호출은 사용자 동작으로 평가한다(DevTools 프로토콜 `Runtime.evaluate`의 `userGesture: true`, Playwright는 실제 클릭). 앱이 사용자 동작 없이 팝업을 열려 하면 막히는 것이 맞으므로 그 길도 시험한다.
- 외부 서비스는 앱 코드·주소를 바꾸지 않고 흉내 낸다: 앱 코드 밖의 가짜 https 서버(실행할 때 만드는 자체 서명 인증서)와 브라우저 인자 `--host-resolver-rules=MAP <호스트> 127.0.0.1:<포트>`, `--ignore-certificate-errors`를 쓴다. 이 인자는 띄울 때만 정해지므로 모든 판에 쓸 대응을 한 번에 넣는다. 페이지 단위의 요청 가로채기는 새로 열린 팝업에 닿지 않는다.
- 네이티브 파일 대화상자가 드는 동작(File System Access 등)은 대본이 페이지에 시험 코드를 넣어 대신한다(예: `showSaveFilePicker`를 OPFS 핸들을 돌려주는 함수로). 대화상자 자체가 확인 대상인 동작만 사용자 확인으로 나눈다.

## 판 사이 초기화

- 판 사이 초기화는 판마다 새 브라우저 컨텍스트를 여는 것으로 한다(Playwright `browser.newContext()`, DevTools 프로토콜 `Target.createBrowserContext`). 새 컨텍스트는 브라우저를 임시 프로필로 띄울 때(Playwright `chromium.launch()`)만 열 수 있으며, `launchPersistentContext`로 띄우면 열 수 없다.
- 한 컨텍스트를 이어 써야 하면 `Storage.clearDataForOrigin`(대상 `all`)과 `Network.clearBrowserCache`로 지우고 페이지를 새로 연다.

## 대화상자

- 앱이 띄우는 대화상자·모달은 "기준 값"의 rg 명령으로 소스에서 찾고, 언제 끼어드는지와 대본에서 어떻게 넘길지는 그 결과에서 정한다.
- 대화상자 목록을 이 지침에 옮겨 적지 않는다. 목록이 필요하면 소스와 대조하는 시험과 함께 둔다.

## 도구와 경로

- 저장소에 두는 대본과 도우미: Playwright를 쓰면 개발 의존성으로 더하며, AGENTS.md 원칙 4대로 승인을 받고 결정 항목으로 남긴다. 런타임 내장 모듈만 쓰면 DevTools 프로토콜 도우미를 두고, 대본 일반 원칙을 도우미 함수(단계 실행기, 판마다 상태를 초기화하는 판 실행기, 대화상자를 함께 보는 기다리기, 한 번만 닫기, 남은 프로세스 확인)로 담는다. 긴 브라우저 대본을 실제로 짜기 전에는 도우미를 만들지 않는다.
- 저장소 밖에 두는 일회용 대본: 그 세션의 환경에 있는 도구를 쓴다. 환경에 Playwright나 Chromium이 미리 깔려 있으면 저장소에 의존성을 더하지 않고 그것을 쓴다.
- 브라우저 경로는 상수로 박지 않고 환경 변수나 인자로 받는다. 대본과 프로세스 정리는 사용자가 실제로 일하는 환경(사용자 컴퓨터의 OS, 클라우드 컨테이너) 모두에서 되게 한다.

## 기준 값

기술 스택과 자동화 도구가 정해지면 채운다.

- 저장소에 두는 대본·도우미의 도구: Playwright(`playwright` 패키지, D-025)를 Vitest(vitest.slow.config.ts)로 돌린다. 도우미는 tests/browser/harness.ts.
- 브라우저 경로를 받는 환경 변수와 환경별 기본 경로: `IMAGE_VEIL_CHROMIUM`, 선택. 없으면 Playwright가 설치한 Chromium(`npx playwright install chromium`). 브라우저가 미리 깔린 클라우드 컨테이너에서는 Playwright가 `PLAYWRIGHT_BROWSERS_PATH`로 찾는다.
- 앱의 대화상자·모달을 찾는 rg 명령: `rg -n "alert\(|confirm\(|prompt\(|showModal\(|<dialog" src`
