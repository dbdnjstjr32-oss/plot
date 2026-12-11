// 점심·저녁 식당 / 카페 추천용 10곳+ AI 프롬프트 생성기 (plot.pick.v1). 순수 함수.

export const RADIUS_OPTIONS = [
  { meters: 300, label: '300m (도보 4분)' },
  { meters: 500, label: '500m (도보 7분)' },
  { meters: 800, label: '800m (도보 11분)' },
  { meters: 1200, label: '1.2km (산책권)' },
  { meters: 2000, label: '2km (차·버스)' },
];

export const PICK_OPTIONS = {
  restaurant: {
    title: '오늘 뭐 먹지?',
    subSlots: ['점심', '저녁', '야식·술안주'],
    likes: ['한식', '일식·스시', '양식·파스타', '중식', '고기·구이', '국물·면', '매콤한 거', '가성비', '데이트 무드', '혼밥 가능'],
    dislikes: ['매운 거 X', '느끼한 거 X', '해산물 X', '향신료·고수 X', '웨이팅 긴 곳 X', '시끄러운 곳 X', '프랜차이즈 X', '비싼 곳 X'],
  },
  cafe: {
    title: '어디 카페 가지?',
    subSlots: ['대화·데이트', '작업·카공', '디저트·브런치', '산책·테이크아웃'],
    likes: ['스페셜티·핸드드립', '디저트 맛집', '채광·뷰', '조용한 대화', '작업·콘센트', '디카페인 필수', '넓은 좌석', '가성비'],
    dislikes: ['시끄러운 곳 X', '좁은 자리 X', '웨이팅 긴 곳 X', '프랜차이즈 X', '어두운 조명 X', '비싼 곳 X'],
  },
};

export function buildPickPrompt(input) {
  const kind = input?.kind === 'cafe' ? 'cafe' : 'restaurant';
  const kindLabel = kind === 'cafe' ? '카페' : '식당(맛집)';
  const area = String(input?.areaName || '성수·서울숲').trim();
  const centerLat = Number.isFinite(input?.center?.lat) ? input.center.lat.toFixed(4) : '37.5445';
  const centerLng = Number.isFinite(input?.center?.lng) ? input.center.lng.toFixed(4) : '127.0558';
  const radius = Number(input?.radiusMeters) || 800;
  const mealTime = String(input?.mealTime || (kind === 'cafe' ? '대화·데이트' : '저녁')).trim();
  const likes = Array.isArray(input?.likes) && input.likes.length ? input.likes.join(', ') : '특별한 제한 없음 (다양하게 섞어줘)';
  const dislikes = Array.isArray(input?.dislikes) && input.dislikes.length ? input.dislikes.join(', ') : '없음';

  const traitSpec = kind === 'cafe'
    ? `{
        "style": "로스터리|베이커리|감성·느좋|대형·라운지 중 택1",
        "dessert": true 또는 false (디저트 강점 여부),
        "specialty": true 또는 false (원두/핸드드립 특화 여부),
        "quiet": true 또는 false (조용히 대화/집중하기 좋은지),
        "laptop": true 또는 false (카공/노트북 작업 편한지),
        "spacious": true 또는 false (좌석 넉넉한지),
        "view": true 또는 false (채광/뷰가 좋은지),
        "decaf": true 또는 false (디카페인/논커피 선택지 있는지),
        "budget": "low|mid|high 중 택1"
      }`
    : `{
        "cuisine": "한식|일식|양식|중식|아시안|기타 중 택1",
        "spicy": true 또는 false (매콤/얼큰한지),
        "soup": true 또는 false (국물 요리인지),
        "heavy": true 또는 false (든든/헤비한지, 가벼우면 false),
        "quiet": true 또는 false (대화하기 편하고 차분한지),
        "quick": true 또는 false (회전 빠르고 웨이팅 부담 적은지),
        "dateMood": true 또는 false (분위기·데이트용으로 좋은지),
        "soloOk": true 또는 false (혼밥도 편한지),
        "alcohol": true 또는 false (술/반주 곁들이기 좋은지),
        "budget": "low|mid|high 중 택1"
      }`;

  return `너는 한국 로컬 상권에 정통한 ${kindLabel} 큐레이터다.
아래 조건에 맞춰 실존하는 현지 ${kindLabel}을 **반드시 12곳 이상(최소 10곳, 권장 12~14곳)** 추천해라.
이 목록은 앱에서 아키네이터처럼 질문으로 한 곳씩 좁혀 나가는 데 쓰이므로, 후보들이 한 가지 성향에 치우치지 않게 traits 값이 골고루 섞이도록 다양하게 뽑아라.

[조건]
- 유형: ${kindLabel} (${mealTime})
- 기준 위치: ${area} (중심좌표 참고: ${centerLat}, ${centerLng})
- 허용 반경: 중심에서 ${radius}m 이내
- 좋아하는 옵션 (우선 반영): ${likes}
- 싫어하는 옵션 (반드시 제외): ${dislikes}

[규칙]
1. 반드시 **10곳 이상(권장 12곳)**을 candidates 배열에 담아라.
2. 싫어하는 옵션에 해당하는 가게는 절대 포함하지 마라.
3. searchQuery는 지오코딩용이므로 "시/구(또는 동네) + 순수 상호명" 형태로 써라(괄호/수식어 금지).
4. 출력은 반드시 코드블록(\`\`\`json ... \`\`\`) 안에 아래 마커와 유효한 JSON 객체 하나만 출력하고, 앞뒤 설명이나 인사말을 붙이지 마라.

\`\`\`json
<<<PLOT_PICK_START>>>
{
  "schema": "plot.pick.v1",
  "kind": "${kind}",
  "meta": {
    "area": "${area}",
    "radiusMeters": ${radius},
    "mealTime": "${mealTime}"
  },
  "candidates": [
    {
      "id": "p1",
      "name": "상호명",
      "subCategory": "세부 장르 (예: 한식·국물 / 로스터리)",
      "priceRange": "1.5~2.0만원",
      "walkMin": 5,
      "signatureMenu": "대표 메뉴 1~2개",
      "vibeNote": "이 가게를 추천하는 한 줄 매력",
      "searchQuery": "서울 성동구 상호명",
      "landmarkHint": "가까운 역 출구 도보 N분",
      "approxLat": ${centerLat},
      "approxLng": ${centerLng},
      "traits": ${traitSpec}
    }
  ]
}
<<<PLOT_PICK_END>>>
\`\`\``;
}
