// 5단계 데이트·약속 조건을 plot.v1 JSON 생성 프롬프트로 조립한다. 순수 함수.

export const RELATIONSHIP_OPTIONS = [
  { id: '썸·소개팅', label: '썸·소개팅', desc: '어색함 없는 조도·소음' },
  { id: '연인', label: '연인', desc: '무드·포토스팟 우선' },
  { id: '찐친', label: '찐친', desc: '가성비·수다·노포 OK' },
  { id: '혼자', label: '혼자', desc: '눈치 ZERO·혼밥/작업' },
];

export const MOOD_TAGS = [
  '#느좋카페',
  '#야장·노포',
  '#실내피신',
  '#웨이팅극혐',
  '#구두신음',
  '#브레이크타임제외',
];

export const BUDGET_OPTIONS = [
  { id: 30000, label: '~3만' },
  { id: 50000, label: '~5만' },
  { id: 80000, label: '~8만' },
  { id: 120000, label: '10만+' },
];

export function buildPlotPrompt(input) {
  const area = String(input?.areaName ?? '성수·서울숲').trim();
  const centerLat = Number.isFinite(input?.center?.lat) ? input.center.lat.toFixed(4) : '37.5445';
  const centerLng = Number.isFinite(input?.center?.lng) ? input.center.lng.toFixed(4) : '127.0558';
  const radiusMeters = Number(input?.radiusMeters) || 600;
  const startTime = String(input?.startTime || '14:00').trim();
  const endTime = String(input?.endTime || '20:30').trim();
  const transportMode = input?.transportMode === 'car' ? '자차 (주차 가능한 곳 우선)' : '도보/지하철';
  const startPoint = String(input?.startPointName || `${area} 중심`).trim();
  const walkLimit = input?.walkLimit === 'short' ? '도보 10분 이내 위주' : '산책 포함 도보 15분 내외 OK';
  const relationship = String(input?.relationship || '연인').trim();
  const budgetCap = Number(input?.budgetCap) || 50000;
  const anchors = Array.isArray(input?.anchors) ? input.anchors.filter(Boolean) : [];
  const anchorsLine = anchors.length ? anchors.join(', ') : '없음 (AI 자유 구성)';
  const moodTags = Array.isArray(input?.moodTags) && input.moodTags.length
    ? input.moodTags.join(' ')
    : '자연스럽고 실패 없는 구성';
  const extraNote = String(input?.extraNote ?? '').trim();

  return `너는 한국 로컬 상권과 동선에 정통한 데이트/약속 코스 에디터다.
아래 조건에 맞춰 [메인 코스]와 각 스팟별 [반경 300m 이내의 결이 같은 플랜 B 2곳]을 설계해라.

[조건]
- 지역: ${area} (중심좌표 참고: ${centerLat}, ${centerLng}, 반경 ${radiusMeters}m 이내)
- 시간: ${startTime} ~ ${endTime}
- 출발/이동: ${startPoint} / ${transportMode} (${walkLimit})
- 동행 온도: ${relationship}
- 1인 예산 상한: ${budgetCap.toLocaleString('ko-KR')}원
- 필수 앵커 장소(반드시 해당 스팟 main에 포함하고 isAnchor: true): ${anchorsLine}
- 무드 & 제약: ${moodTags}${extraNote ? `\n- 추가 메모: ${extraNote}` : ''}

[규칙]
1. 반드시 실존 가능성이 높은 현지 매장을 선정하고, 폐업 추정 매장이나 뜬금없는 원거리 매장을 넣지 마라.
2. 각 stop의 backups 2곳은 main 가게에서 도보 5분(약 300m) 이내, 동일/유사 카테고리·비슷한 가격대·비슷한 무드로 구성해라.
3. searchQuery는 지오코딩 API 검색용이므로 반드시 "시/구(또는 동네) + 순수 상호명" 형태로 작성해라(괄호/수식어 금지).
4. category는 반드시 "cafe", "dining", "bar", "walk", "culture" 중 하나만 써라.
5. 출력은 반드시 코드블록(\`\`\`json ... \`\`\`) 안에 아래 마커와 유효한 JSON 객체 하나만 출력하고, JSON 앞뒤로 인사말이나 설명을 붙이지 마라.

\`\`\`json
<<<PLOT_JSON_START>>>
{
  "schema": "plot.v1",
  "meta": {
    "title": "한 줄 코스 제목",
    "area": "${area}",
    "timeWindow": { "start": "${startTime}", "end": "${endTime}" },
    "relationship": "${relationship}",
    "totalBudgetPerPerson": ${budgetCap}
  },
  "stops": [
    {
      "id": "stop_1",
      "timeStart": "${startTime}",
      "timeEnd": "15:30",
      "durationMin": 90,
      "isAnchor": false,
      "main": {
        "name": "상호명",
        "category": "cafe",
        "costPerPerson": 12000,
        "vibeNote": "선정 이유 한 줄",
        "searchQuery": "서울 성동구 상호명",
        "roadAddressHint": "서울 성동구 도로명",
        "landmarkHint": "가까운 역 출구 도보 N분",
        "approxLat": ${centerLat},
        "approxLng": ${centerLng}
      },
      "backups": [
        {
          "name": "백업1 상호명",
          "category": "cafe",
          "costPerPerson": 10000,
          "vibeNote": "대체 이유 한 줄",
          "searchQuery": "서울 성동구 백업1",
          "roadAddressHint": "서울 성동구 도로명",
          "landmarkHint": "도보 3분",
          "approxLat": ${centerLat},
          "approxLng": ${centerLng}
        },
        {
          "name": "백업2 상호명",
          "category": "cafe",
          "costPerPerson": 11000,
          "vibeNote": "대체 이유 한 줄",
          "searchQuery": "서울 성동구 백업2",
          "roadAddressHint": "서울 성동구 도로명",
          "landmarkHint": "도보 4분",
          "approxLat": ${centerLat},
          "approxLng": ${centerLng}
        }
      ]
    }
  ]
}
<<<PLOT_JSON_END>>>
\`\`\``;
}
