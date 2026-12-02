# 윷놀이 멀티플레이 (개인전 & 팀전) & 게임 로비

Node.js + Socket.io 기반의 실시간 멀티플레이(개인전 2~4인 / 팀전 2~4팀·팀당 최대 3명, 최대 12인) 및 AI 대전 윷놀이입니다.
메인 로비(`public/index.html`)에서 윷놀이와 기존 고스톱(`https://goostop.onrender.com`)으로 바로 이동할 수 있습니다.

## 주요 기능
- **통합 로비**: 윷놀이 + 고스톱 바로가기 허브
- **개인전 & 팀전 지원**:
  - **개인전**: 2~4인 실시간 대전 및 AI 혼합
  - **팀전**: 2~4팀(빨강·파랑·초록·노랑), 팀당 최대 3명(최대 12명). 팀별 말 4개 공유, 팀원 순번제 턴 진행
  - **빠른 AI 대전**: 1v1 AI, 1v3 AI, 3v3 팀전 AI 원클릭 시작
- **정통 윷놀이 룰**:
  - 외곽 20칸 + 대각선 지름길(모서리·중앙 방 분기)
  - 말 4개, 아군 업기, 상대 잡기(추가 턴), 윷/모 한 번 더(스택 선택 이동)
  - **빽도** ON/OFF, **낙(5%)** ON/OFF (방 설정에서 선택 가능)
- **UI/UX**: SVG 윷판, 윷 던지기 애니메이션, Web Audio 효과음, 실시간 채팅 & 로그

## Render 배포 방법
1. GitHub 저장소에 `package.json`, `server.js`, `README.md`, `public/` 폴더 업로드 (`node_modules` 제외)
2. Render에서 **New Web Service** 생성 후 저장소 연결
3. 설정:
   - **Build Command**: `npm install` (또는 `yarn install`)
   - **Start Command**: `node server.js`
