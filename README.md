# 드론 시뮬레이터

PC 브라우저에 3D 세상을 띄우고, **휴대폰을 조종기로** 써서 드론을 날리는 시뮬레이터예요.

## 실행

1. [Node.js](https://nodejs.org)를 설치해요.
2. `start.bat`을 더블클릭해요. 처음 한 번은 필요한 파일을 내려받아요.
3. PC 브라우저에 3D 화면과 QR 코드가 떠요.
4. PC와 **같은 와이파이**에 연결된 휴대폰으로 QR 코드를 찍어요.

휴대폰 없이 해 보려면 PC 화면에서 아무 키나 누르세요. 키보드로 조종할 수 있어요.

| 키 | 하는 일 |
| --- | --- |
| 스페이스 | 시동 켜기/끄기 |
| W / S | 스로틀 (높이) |
| A / D | 방향 회전 |
| 방향키 | 앞뒤 / 좌우 이동 |
| M | 비행 모드 바꾸기 |
| H | 높이 고정 (앵글·아크로 모드) |
| C | 시점 바꾸기 |
| N | 맵 바꾸기 |
| R | 처음 자리로 |

## 조종 방식

- **모드 2:** 왼쪽 스틱 = 높이(스로틀)와 방향 회전, 오른쪽 스틱 = 앞뒤와 좌우 이동
- **모드 1:** 왼쪽 스틱 = 앞뒤와 방향 회전, 오른쪽 스틱 = 높이(스로틀)와 좌우 이동

## 비행 모드

- **촬영 모드:** 손을 떼면 그 자리에 멈추고, 높이도 그대로 유지해요.
- **앵글 모드:** 손을 떼면 수평으로 돌아오지만, 높이는 직접 맞춰야 해요.
- **아크로 모드:** 손을 떼도 기운 자세 그대로예요. 뒤집기 같은 묘기를 할 수 있어요.

## 맵

- **잔디밭:** 넓은 잔디밭과 숲, 작은 마을. 처음 연습하기 좋아요.
- **상명대 주변:** 실제 지도의 건물·도로 배치와 실제 지형 높이로 만든 홍지동 일대예요.
  OpenStreetMap에 없는 주택가 건물은 도로를 따라 빌라로 채웠어요.

- **상명대 (위성):** 국토교통부 건물 자료(GIS건물통합정보)의 실제 건물 모양·층수에, 브이월드 위성사진을
  땅과 옥상에 입힌 맵이에요. 길·차선·횡단보도·보도는 자료로 직접 그려서 가까이 가도 또렷해요. 테니스장에서 출발해요.
- **상명대 (실사):** 국토교통부 브이월드의 실제 사진 3D 지도 위에서 날아요. 건물 벽까지 진짜 사진이지만 조금 무거워요.
- **도쿄 시부야 · 뉴욕 맨해튼 · 샌프란시스코 (실사):** 구글 실사 3D 지도(Photorealistic 3D Tiles)예요.
  진짜 도시를 사진으로 만든 3D 모델이라 건물 생김새가 실제와 똑같아요. 건물 벽에 부딪히면 멈춰요.
  PC가 인터넷에 연결돼 있어야 하고, 구글 맵 API 열쇠가 필요해요 (아래 참고).

휴대폰 조종기의 **맵** 버튼으로 바꿀 수 있어요. 주소 끝에 `?map=smu` (또는 `tokyo`, `nyc`, `sf`)를 붙여도 돼요.

### 구글 실사 맵 쓰기

1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 **Map Tiles API**를 사용 설정하고 API 키를 만들어요.
2. 드론 시뮬레이터 폴더에 `.env` 파일을 만들고 이렇게 적어요. (이 파일은 git에 올라가지 않아요)
   ```
   GOOGLE_MAPS_KEY=여기에_API_키
   ```
3. 서버를 다시 켤 필요 없이 화면만 새로고침하면 돼요.

구글 약관상 지도를 미리 받아 저장해 둘 수 없어서 날 때마다 실시간으로 받아 와요.
요금이 나올 수 있으니 콘솔에서 **예산 알림**을 꼭 걸어 두세요.

### 브이월드 맵 쓰기 (상명대 위성·실사)

1. [브이월드](https://www.vworld.kr)에서 인증키를 받아요. 서비스URL은 `http://localhost:8080`,
   활용API는 3D 지도 · WMTS/TMS · 2D데이터 · WMS/WFS를 골라요.
2. `.env` 파일에 한 줄 더 적어요.
   ```
   VWORLD_KEY=여기에_인증키
   ```
3. PC 화면은 꼭 `http://localhost:8080` 주소로 열어요. (키에 등록한 주소에서만 동작해요)

브이월드 3D 건물은 '공개제한' 자료라서 저장하지 않고 브이월드 지도 화면으로만 보여줘요.
위성사진도 맵을 열 때마다 실시간으로 받아 와요.

### 상명대 (위성) 맵 다시 만들기

```
node scripts/fetch-osm.mjs smu          # 도로·숲 (OpenStreetMap)
node scripts/fetch-vworld.mjs smusat    # 실제 건물 (브이월드 2D데이터 API, VWORLD_KEY 필요)
node scripts/build-map.mjs smusat       # → public/maps/smusat.json
```

### 실제 동네 맵 만들기

```
node scripts/fetch-osm.mjs smu     # OpenStreetMap 자료 받기 → scripts/raw/
node scripts/build-map.mjs smu     # 지형 + 건물 + 도로 → public/maps/smu.json
```

지역 범위는 `scripts/areas.json`에 있어요. 새 동네는 여기에 범위를 추가하면 돼요.

## 만든 도구

- Node.js 서버 (`ws`, `qrcode`)
- [three.js](https://threejs.org) 3D 그래픽

## 지도 자료 출처

- 건물·도로·공원: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- 지형 높이: [Mapzen / AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
- 실사 3D 도시: Google Photorealistic 3D Tiles (화면 오른쪽 아래에 출처 표시)
- 상명대 건물: 국토교통부 GIS건물통합정보 (브이월드 2D데이터 API)
- 상명대 위성사진·실사 3D: [브이월드](https://www.vworld.kr) (국토교통부)
- 3D 타일 불러오기: [3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS) (NASA-AMMOS, Apache-2.0)
