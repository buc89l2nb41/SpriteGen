# SpriteGen

캐릭터 그림 한 장을 기준으로 고정하고, 동작만 바꿔 같은 캐릭터의 2D 스프라이트 8장과 시트를 만드는 로컬 도구입니다.
이미지 생성으로 칸을 한 장씩 뽑으면 칸마다 얼굴과 옷이 바뀌어서, 기준 그림을 영상 모델에 넣어 동작 영상을 만들고 그 영상을 칸으로 자르는 방식으로 바꿨습니다.
`npm install` 후 `.env`에 키를 넣고 `npm run dev`로 켠 뒤 `http://localhost:5174`에서 확인합니다.

![영상참고로 만든 승룡권 8칸 시트](docs/images/uppercut_sheet.png)

## 동작을 정하는 세 가지 방법

| 방법 | 입력 | 영상 모델 |
| --- | --- | --- |
| 문장참고 (`kling`) | 기준 그림 + 동작 문장 (예: "주먹을 한 번 내지른다") | Kling 3 image-to-video (fal) |
| 포즈참고 (`pose`) | 화면의 3D 몸에서 관절을 고쳐 만든 몸 영상 | Kling 3 Motion Control (fal) |
| 영상참고 (`puppet`) | 3~10초 참고 영상. 직접 찍은 영상을 올리거나, 동작 설명으로 그린 회색 인형 그림을 이어 만듭니다 | Kling 3 Motion Control (fal) |

문장을 비워 두면 서버가 옆모습, 오른쪽을 봄, 발이 한 지면선, 카메라 고정, 기준 그림의 단색 배경 유지를 프롬프트에 넣습니다.
기준 그림 그리기, 포즈 관절 좌표, 인형 그림은 Cursor agent CLI가 맡습니다.

## 결과 폴더

생성 한 번마다 `.gen/<시각>/`이 새로 생깁니다. `.gen`은 git에 넣지 않습니다.

```
.gen/<시각>/
  generated.mp4        영상 모델이 만든 원본 영상
  frames/frame_00.png  색을 손대기 전 칸
  sprites/<motion>_00.png ~ _07.png   정렬한 8장
  sprites/sheet.png    8장을 가로로 이은 시트
  prompt.txt, job.json 보낸 문장과 fal 요청 정보
```

칸 파일 이름은 프롬프트의 `Motion: <이름>` 줄에서 읽습니다. 색과 배경은 영상 그대로 두고, 배경만 이상하면 `POST /api/clear-backdrop`으로 기존 칸을 다시 정리합니다.

## 에이전트가 HTTP로 쓰기

화면 버튼 없이 켜져 있는 서버를 HTTP로 다룰 수 있습니다. 규칙은 [AGENTS.md](AGENTS.md)에 있습니다.

1. `GET /api/status`로 기준 그림과 fal 키가 있는지 봅니다.
2. 없으면 `POST /api/character`로 기준 그림을 올립니다.
3. `GET /api/live`가 비어 있을 때 `POST /api/generate-method`로 하나만 보냅니다.
4. 응답의 `folder`에서 `sprites/`를 읽습니다. 연결이 끊겨도 서버 작업은 이어지고, 다시 켜면 `job.json`의 같은 작업을 받아 옵니다.

돈이 나가는 호출(`generate-method`, `character-draw`, `puppet-frame`, `puppet`, `pose-coords`)은 AGENTS.md에 따로 적어 두었고, 시키기 전에는 부르지 않게 했습니다.

## 실행

- Node.js, [fal](https://fal.ai) 키, 기준 그림을 그리거나 포즈를 만들 때는 Cursor agent CLI가 필요합니다.
- `.env.example`을 `.env`로 복사해 `FAL_KEY`, `CURSOR_API_KEY`를 채웁니다.

```
npm install
npm run dev
```

포트는 5174로 고정되어 있습니다.

## 결과 예시

맨 위 그림은 영상참고(Kling 3 Motion Control)로 만든 승룡권 8칸 시트입니다. 원본 5120×1424 시트를 폭 1600으로 줄였습니다.

문장참고와 포즈참고 결과, 기준 그림은 아직 넣지 않았습니다.

## 한계

영상 모델이 동작을 일찍 끝내면 뒤쪽 칸이 거의 같은 그림으로 채워지고, 영상참고에서는 캐릭터가 등을 돌리거나 배경이 남는 결과가 나옵니다.
타격 판정, 투사체, 게임 폴더로 복사하는 일은 하지 않고 8장의 스프라이트까지만 만듭니다.
