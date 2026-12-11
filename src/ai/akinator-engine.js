// 정보 이득(50:50 분할) 기반 아키네이터 질문 선택 및 필터링 엔진. 순수 함수.

const RESTAURANT_QUESTIONS = [
  { id: 'r_soup', text: '따끈한 국물이나 면 요리가 땡겨?', yesLabel: '응! 국물·면 좋아', noLabel: '아니, 국물 말고', test: (c) => Boolean(c.traits?.soup) },
  { id: 'r_spicy', text: '매콤하거나 얼큰하게 스트레스 풀고 싶어?', yesLabel: '응! 매콤한 거', noLabel: '아니, 순한 맛으로', test: (c) => Boolean(c.traits?.spicy) },
  { id: 'r_heavy', text: '배부르고 든든하게 묵직한 한 끼 어때?', yesLabel: '응! 든든하게', noLabel: '아니, 가볍게', test: (c) => Boolean(c.traits?.heavy) },
  { id: 'r_date', text: '조금 더 분위기·무드 챙기는 자리가 좋을까?', yesLabel: '응! 분위기 중요', noLabel: '아니, 편한 로컬픽', test: (c) => Boolean(c.traits?.dateMood) },
  { id: 'r_quiet', text: '대화하기 편하게 차분하고 조용한 곳이 좋아?', yesLabel: '응! 조용한 곳', noLabel: '활기차도 상관없어', test: (c) => Boolean(c.traits?.quiet) },
  { id: 'r_quick', text: '웨이팅 길면 싫고, 빨리 먹고 나오고 싶어?', yesLabel: '응! 빠른 회전', noLabel: '기다려도 맛집이면 OK', test: (c) => Boolean(c.traits?.quick) },
  { id: 'r_alcohol', text: '반주나 와인·맥주 한 잔 곁들일 생각 있어?', yesLabel: '응! 한 잔 곁들이기', noLabel: '아니, 밥만 깔끔하게', test: (c) => Boolean(c.traits?.alcohol) },
  { id: 'r_budget_low', text: '1인 1만원대 가성비 위주로 골라볼까?', yesLabel: '응! 가성비 좋게', noLabel: '예산 좀 써도 돼', test: (c) => c.traits?.budget === 'low' },
  { id: 'r_solo', text: '눈치 안 보고 편하게 먹을 수 있는 곳이 좋아?', yesLabel: '응! 편한 분위기', noLabel: '같이 쉐어하는 메뉴도 OK', test: (c) => Boolean(c.traits?.soloOk) },
];

const CAFE_QUESTIONS = [
  { id: 'c_dessert', text: '커피보다 맛있는 디저트·빵이 꼭 있어야 해?', yesLabel: '응! 디저트 필수', noLabel: '아니, 커피 중심', test: (c) => Boolean(c.traits?.dessert) },
  { id: 'c_specialty', text: '원두 맛 살아있는 스페셜티·핸드드립 쪽이 좋아?', yesLabel: '응! 커피 맛 중요', noLabel: '무드·공간이 더 중요', test: (c) => Boolean(c.traits?.specialty) },
  { id: 'c_quiet', text: '시끌벅적한 곳 말고 조용히 대화·집중하고 싶어?', yesLabel: '응! 조용한 곳', noLabel: '활기찬 핫플도 OK', test: (c) => Boolean(c.traits?.quiet) },
  { id: 'c_spacious', text: '좌석 넓고 쾌적한 대형·여유 공간이 좋을까?', yesLabel: '응! 넓은 공간', noLabel: '아담한 감성도 좋아', test: (c) => Boolean(c.traits?.spacious) },
  { id: 'c_view', text: '채광 좋거나 뷰·사진 잘 나오는 곳을 원해?', yesLabel: '응! 채광·뷰 중요', noLabel: '뷰는 상관없어', test: (c) => Boolean(c.traits?.view) },
  { id: 'c_laptop', text: '노트북 작업이나 오래 앉아있기 편해야 해?', yesLabel: '응! 오래 머물기', noLabel: '잠깐 쉬다 갈 거야', test: (c) => Boolean(c.traits?.laptop) },
  { id: 'c_decaf', text: '디카페인이나 논커피 메뉴가 꼭 필요해?', yesLabel: '응! 디카페인 필수', noLabel: '카페인 괜찮아', test: (c) => Boolean(c.traits?.decaf) },
  { id: 'c_budget_low', text: '부담 없는 5~7천원대 가성비 카페로 갈까?', yesLabel: '응! 가성비 쪽', noLabel: '조금 비싸도 좋아', test: (c) => c.traits?.budget === 'low' },
];

function buildDynamicCategoryQuestions(candidates, kind) {
  const key = kind === 'cafe' ? 'style' : 'cuisine';
  const counts = new Map();
  for (const c of candidates) {
    const val = c.traits?.[key];
    if (val) counts.set(val, (counts.get(val) || 0) + 1);
  }
  const dynamic = [];
  for (const [val, count] of counts.entries()) {
    if (count > 0 && count < candidates.length) {
      dynamic.push({
        id: `dyn_${key}_${val}`,
        text: kind === 'cafe' ? `'${val}' 느낌의 카페가 땡겨?` : `오늘은 '${val}' 쪽으로 가볼까?`,
        yesLabel: `응! ${val} 좋아`,
        noLabel: `아니, ${val} 말고`,
        test: (c) => c.traits?.[key] === val,
      });
    }
  }
  return dynamic;
}

/** 남은 후보를 가장 50:50에 가깝게 가르는(정보 이득 최대) 다음 질문을 반환한다. */
export function selectNextQuestion(candidates, askedIds = [], kind = 'restaurant') {
  if (!Array.isArray(candidates) || candidates.length <= 1) return null;
  const asked = new Set(askedIds);
  const base = kind === 'cafe' ? CAFE_QUESTIONS : RESTAURANT_QUESTIONS;
  const pool = [...base, ...buildDynamicCategoryQuestions(candidates, kind)];

  let best = null;
  let bestScore = Infinity; // 0에 가까울수록 완벽한 50:50 분할

  for (const q of pool) {
    if (asked.has(q.id)) continue;
    let yesCount = 0;
    for (const c of candidates) {
      if (q.test(c)) yesCount++;
    }
    const noCount = candidates.length - yesCount;
    if (yesCount === 0 || noCount === 0) continue; // 못 거르는 질문 제외

    const ratio = yesCount / candidates.length;
    const distanceFromHalf = Math.abs(ratio - 0.5);
    if (distanceFromHalf < bestScore) {
      bestScore = distanceFromHalf;
      best = { ...q, yesCount, noCount };
    }
  }

  return best;
}

/** 사용자의 Yes / No / Skip 응답에 따라 후보 목록을 필터링한다. (최소 1곳은 항상 보존) */
export function applyAkinatorAnswer(candidates, question, answer) {
  if (!question || answer === 'skip') return candidates;
  const filtered = candidates.filter((c) => (answer === 'yes' ? question.test(c) : !question.test(c)));
  return filtered.length > 0 ? filtered : candidates;
}
