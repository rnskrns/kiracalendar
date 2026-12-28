// 온라인 게임 검색: SOOP 방송 카테고리(비공식 API)에서 찾고, 실패해도 아래 기본 목록은 검색됩니다.
// 게임을 추가하려면 GAMES에 ['이름', '별칭 별칭'] 형식으로 한 줄 넣으세요.
const GAMES = [
  ['리그 오브 레전드', '롤 lol'], ['전략적 팀 전투', '롤토체스 tft'], ['발로란트', '발로 valorant'],
  ['배틀그라운드', '배그 pubg'], ['오버워치 2', '옵치 overwatch'], ['메이플스토리', '메이플'],
  ['로스트아크', '로아'], ['던전앤파이터', '던파'], ['FC 온라인', '피파 fc online'],
  ['서든어택', '서든'], ['스타크래프트', '스타 starcraft'], ['월드 오브 워크래프트', '와우 wow'],
  ['디아블로 4', '디아 diablo'], ['하스스톤', 'hearthstone'], ['마인크래프트', '마크 minecraft'],
  ['로블록스', '롭록스 roblox'], ['원신', 'genshin'], ['붕괴: 스타레일', '스타레일'],
  ['이터널 리턴', '이리'], ['카트라이더 러쉬플러스', '카트'], ['아이온2', 'aion'], ['포트나이트', 'fortnite']
];
const norm = (value = '') => String(value).toLowerCase().replace(/\s/g, '');

export default async function handler(req, res) {
  const query = norm(req.query.query);
  if (!query) return res.status(400).json({ items: [] });

  const builtIn = GAMES
    .filter(([name, alias]) => norm(name).includes(query) || alias.split(' ').some(a => norm(a).startsWith(query)))
    .map(([name]) => ({ name, image: '' }));

  let soop = [];
  try {
    const response = await fetch('https://sch.sooplive.co.kr/api.php?m=categoryList&szKeyword=&szOrder=view_cnt&szPlatform=pc&nPageNo=1&nListCnt=500', {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.sooplive.com/' },
      signal: AbortSignal.timeout(4000)
    });
    const json = await response.json();
    soop = (json?.data?.list || [])
      .filter(c => norm(c.category_name).includes(query) || builtIn.some(g => norm(g.name) === norm(c.category_name)))
      .map(c => ({ name: String(c.category_name), image: /^https:\/\/[^'"<>\s]+$/.test(c.cate_img || '') ? c.cate_img : '' }));
  } catch (error) {
    console.error('SOOP 카테고리 조회 실패:', error);
  }

  const seen = new Set();
  const items = [...soop, ...builtIn].filter(g => !seen.has(norm(g.name)) && seen.add(norm(g.name))).slice(0, 6);
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).json({ items });
}
