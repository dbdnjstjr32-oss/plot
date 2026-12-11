// 주요 데이트/약속 상권 프리셋. 각 상권의 중심좌표, 기본 출발역, 랜드마크를 담는다.

export const DISTRICTS = [
  {
    id: 'seongsu',
    name: '성수·서울숲',
    shortName: '성수동',
    center: { lat: 37.5445, lng: 127.0558 },
    startStation: { name: '성수역 3번 출구', lat: 37.5446, lng: 127.0560 },
    landmarks: [
      { name: '성수역', lat: 37.5446, lng: 127.0560 },
      { name: '연무장길', lat: 37.5426, lng: 127.0556 },
      { name: '서울숲', lat: 37.5444, lng: 127.0374 },
    ],
  },
  {
    id: 'yeonnam',
    name: '연남·홍대',
    shortName: '연남동',
    center: { lat: 37.5618, lng: 126.9245 },
    startStation: { name: '홍대입구역 3번 출구', lat: 37.5582, lng: 126.9249 },
    landmarks: [
      { name: '연트럴파크', lat: 37.5625, lng: 126.9245 },
      { name: '홍대입구역', lat: 37.5575, lng: 126.9245 },
    ],
  },
  {
    id: 'euljiro',
    name: '을지로·종로',
    shortName: '을지로',
    center: { lat: 37.5663, lng: 126.9912 },
    startStation: { name: '을지로3가역 11번 출구', lat: 37.5662, lng: 126.9910 },
    landmarks: [
      { name: '을지로3가역', lat: 37.5662, lng: 126.9910 },
      { name: '익선동', lat: 37.5742, lng: 126.9896 },
    ],
  },
  {
    id: 'hannam',
    name: '한남·이태원',
    shortName: '한남동',
    center: { lat: 37.5356, lng: 127.0016 },
    startStation: { name: '한강진역 3번 출구', lat: 37.5396, lng: 127.0017 },
    landmarks: [
      { name: '한강진역', lat: 37.5396, lng: 127.0017 },
      { name: '이태원역', lat: 37.5345, lng: 126.9946 },
    ],
  },
  {
    id: 'gangnam',
    name: '강남·신사',
    shortName: '신사·압구정',
    center: { lat: 37.5208, lng: 127.0227 },
    startStation: { name: '신사역 8번 출구', lat: 37.5163, lng: 127.0201 },
    landmarks: [
      { name: '가로수길', lat: 37.5205, lng: 127.0229 },
      { name: '압구정로데오', lat: 37.5273, lng: 127.0391 },
    ],
  },
  {
    id: 'seomyeon',
    name: '서면·전포',
    shortName: '전포카페거리',
    center: { lat: 35.1558, lng: 129.0637 },
    startStation: { name: '전포역 7번 출구', lat: 35.1531, lng: 129.0653 },
    landmarks: [
      { name: '전포카페거리', lat: 35.1555, lng: 129.0639 },
      { name: '서면역', lat: 35.1578, lng: 129.0600 },
    ],
  },
];

export function findDistrict(queryOrId) {
  const q = String(queryOrId ?? '').trim().toLowerCase();
  if (!q) return null;
  return (
    DISTRICTS.find(
      (d) =>
        d.id === q ||
        d.name.toLowerCase().includes(q) ||
        d.shortName.toLowerCase().includes(q)
    ) ?? null
  );
}
