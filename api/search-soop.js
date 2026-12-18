// Vercel 서버 함수: SOOP 스트리머 닉네임/아이디 검색 → { items: [{ bid, nick, live }] }
// 브라우저는 CORS 때문에 SOOP 검색 서버를 직접 부를 수 없어서 이 함수가 대신 부른다.
//
// ※ SOOP 검색 서버(sch.sooplive...)는 공개 문서가 없는 내부 API 라서 아래 주소 · 파라미터는 아직 확인되지 않았다.
//    결과가 항상 비면 SOOP 사이트 검색창에 같은 닉네임을 넣을 때 나가는 요청(개발자도구 → 네트워크)을 보고
//    SEARCH_BASES / SEARCH_MODES 를 맞추면 된다.
// ※ package.json 에 "type": "module" 이 있으면 맨 아래 module.exports 줄을 `export default handler;` 로 바꾸세요.

const SEARCH_BASES = ['https://sch.sooplive.co.kr/api.php', 'https://sch.sooplive.com/api.php'];
const SEARCH_MODES = ['bjSearch', 'liveSearch'];
const ID_KEYS = ['user_id', 'bj_id', 'szBjId', 'station_id', 'userid'];
const NICK_KEYS = ['user_nick', 'bj_nick', 'szBjNick', 'station_name', 'nickname', 'nick', 'user_name'];
const ID_RE = /^[A-Za-z0-9_]{2,30}$/;

const pick = (o, keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return undefined;
};
const clean = (t) => String(t)
  .replace(/<[^>]*>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .trim();
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'Y' || v === 'y' || v === 'true';

// 응답 어디에 있든 "아이디 + 닉네임" 객체를 모은다
function collect(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return;
  if (Array.isArray(node)) { for (const x of node) collect(x, out, depth + 1); return; }
  const id = pick(node, ID_KEYS);
  const nick = pick(node, NICK_KEYS);
  if (typeof id === 'string' && ID_RE.test(id.trim()) && typeof nick === 'string') {
    const live = pick(node, ['is_live', 'isLive', 'onair', 'is_broad', 'broad_on']);
    out.push({
      bid: id.trim().toLowerCase(),
      nick: clean(nick) || id.trim(),
      live: live !== undefined ? truthy(live) : Boolean(node.broad_no || node.broad_info)
    });
  }
  for (const v of Object.values(node)) if (v && typeof v === 'object') collect(v, out, depth + 1);
}

function dedupe(list) {
  const map = new Map();
  for (const it of list) {
    const prev = map.get(it.bid);
    map.set(it.bid, prev ? { ...prev, live: prev.live || it.live } : it);
  }
  return [...map.values()];
}

async function search(q) {
  for (const base of SEARCH_BASES) {
    for (const mode of SEARCH_MODES) {
      const params = new URLSearchParams({
        m: mode, v: '1.0', szOrder: '', szKeyword: q, szFileType: '',
        nPageNo: '1', nListCnt: '12', hl: '1', onlyParent: '1', isMobile: '0'
      });
      try {
        const res = await fetch(`${base}?${params}`, {
          headers: { Referer: 'https://www.sooplive.com/', 'User-Agent': 'Mozilla/5.0' }
        });
        if (!res.ok) continue;
        const found = [];
        collect(await res.json(), found);
        const items = dedupe(found);
        if (items.length) return items;
      } catch (_) { /* 다음 후보 */ }
    }
  }
  return [];
}

async function handler(req, res) {
  const q = String((req.query && req.query.q) || '').trim();
  if (!q || q.length > 40) return res.status(200).json({ items: [] });
  try {
    const items = await search(q);
    // 같은 검색은 5분 동안 캐시 (SOOP 서버 부담 · 속도)
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({ items: items.slice(0, 10) });
  } catch (e) {
    return res.status(200).json({ items: [], error: 'search-failed' });
  }
}

module.exports = handler;
