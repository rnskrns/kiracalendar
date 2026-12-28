// api/board-links.js
// SOOP 스테이션 게시판의 최신 글에서 삽입된 SOOP 게시글 링크를 뽑아 UP 항목으로 돌려주는 서버리스 함수.
// 응답: { items: [{ id, title, link, deadline, postDate, source: 'api' }] }
//
// 사용: /api/board-links            (기본: kirababy2 / 105135777)
//       /api/board-links?debug=1    (원본 응답 구조 확인용 - 주소/필드가 안 맞을 때 사용)
//
// ※ SOOP 게시판 목록 API는 공개 문서가 없어서 후보 주소를 순서대로 시도합니다.
//   debug=1 결과의 tried 항목에서 status 200 인 주소를 확인한 뒤, 맞는 것만 남겨도 됩니다.

const CHANNEL_ID = 'kirababy2';
const BOARD_NO = '105135777';
const DEADLINE_DAYS = 7;    // 글 작성일로부터 며칠 뒤에 마감할지
const POST_LIMIT = 3;       // 최근 글 몇 개까지 확인할지
const FETCH_COUNT = 10;     // SOOP에 요청하는 글 수 (perPage=3 은 515 오류 → 10으로 요청 후 앞의 POST_LIMIT개만 사용)

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': `https://www.sooplive.com/station/${CHANNEL_ID}/board/${BOARD_NO}`,
  'Accept': 'application/json, text/plain, */*'
};

function candidateUrls() {
  const base = `https://api-channel.sooplive.com/v1.1/channel/${CHANNEL_ID}`;
  return [
    // 햇비 사이트(api/get-notice.js)에서 실제로 쓰는 형식
    `${base}/board?perPage=${FETCH_COUNT}&bbsNo=${BOARD_NO}&field=title,contents,reg_date`,
    `${base}/board/${BOARD_NO}?page=1&perPage=${FETCH_COUNT}&orderby=reg_date`,
    `${base}/board/${BOARD_NO}/posts?page=1&perPage=${FETCH_COUNT}&orderby=reg_date`,
    `${base}/board/${BOARD_NO}/post?page=1&perPage=${FETCH_COUNT}&orderby=reg_date`,
    `${base}/home/section/board/${BOARD_NO}?page=1&perPage=${FETCH_COUNT}&orderby=reg_date`
  ];
}

const POST_ARRAY_KEYS = ['data', 'posts', 'list', 'result', 'items'];

function findPostArray(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 4) return null;
  if (Array.isArray(node)) {
    return node.length && typeof node[0] === 'object' && (node[0].title_no || node[0].titleNo || node[0].title || node[0].content) ? node : null;
  }
  for (const key of POST_ARRAY_KEYS) {
    const found = findPostArray(node[key], depth + 1);
    if (found) return found;
  }
  for (const value of Object.values(node)) {
    const found = findPostArray(value, depth + 1);
    if (found) return found;
  }
  return null;
}

const decode = (t = '') => String(t)
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ');

// 글 객체 안의 모든 문자열(본문 HTML, 텍스트, 첨부 링크 등)에서 SOOP 게시글 링크를 찾는다
function collectStrings(node, out, depth = 0) {
  if (depth > 6 || node === null || node === undefined) return;
  if (typeof node === 'string') { out.push(node); return; }
  if (Array.isArray(node)) { node.forEach(v => collectStrings(v, out, depth + 1)); return; }
  if (typeof node === 'object') Object.values(node).forEach(v => collectStrings(v, out, depth + 1));
}

const SOOP_POST_RE = /https?:\/\/(?:[A-Za-z0-9-]+\.)*(?:sooplive\.(?:com|co\.kr)|afreecatv\.com)\/[^\s"'<>)]*?\/post\/\d+(?:[?#][^\s"'<>)]*)?/gi;
const ANY_URL_RE = /https?:\/\/[^\s"'<>)]+/gi;

function extractPostLinks(post) {
  const strings = [];
  collectStrings(post, strings);
  const found = [];
  for (const s of strings) {
    const text = decode(s);
    const matches = text.match(SOOP_POST_RE);
    if (matches) matches.forEach(m => found.push(m.replace(/[.,;]+$/, '')));
  }
  return found;
}

function postNoOf(link) {
  const m = link.match(/\/post\/(\d+)/);
  return m ? m[1] : link;
}

function formatDate(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function parsePostDate(post) {
  const raw = post.reg_date || post.regDate || post.post_date || post.postedAt || post.createdAt || post.write_date;
  if (!raw) return null;
  const d = typeof raw === 'number'
    ? new Date(raw > 1e12 ? raw : raw * 1000)
    : new Date(String(raw).replace(' ', 'T') + (/[zZ+]|[+-]\d{2}:?\d{2}$/.test(String(raw)) ? '' : '+09:00'));
  return isNaN(d.getTime()) ? null : d;
}

async function fetchPosts(tried) {
  for (const url of candidateUrls()) {
    try {
      const response = await fetch(url, { headers: HEADERS });
      tried.push({ url, status: response.status });
      if (!response.ok) continue;
      const json = await response.json();
      const posts = findPostArray(json);
      if (posts) return { posts, raw: json };
    } catch (error) {
      tried.push({ url, error: String(error.message || error) });
    }
  }
  return { posts: [], raw: null };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const tried = [];
  try {
    const { posts, raw } = await fetchPosts(tried);

    if (req.query && String(req.query.debug) === '1') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        tried,
        postCount: posts.length,
        firstPostKeys: posts[0] ? Object.keys(posts[0]) : [],
        firstPost: posts[0] || null,
        rawTopKeys: raw ? Object.keys(raw) : []
      });
    }

    if (req.query && String(req.query.debug) === '2') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        tried,
        posts: posts.slice(0, POST_LIMIT).map(post => {
          const strs = []; collectStrings(post, strs);
          const urls = [...new Set(strs.flatMap(t => decode(t).match(ANY_URL_RE) || []))];
          const pd = parsePostDate(post);
          return {
            title: post.title || post.title_name || post.titleName || '',
            date: pd ? formatDate(pd) : null,
            matchedLinks: extractPostLinks(post),
            allUrls: urls
          };
        })
      });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const items = [];
    const seen = new Set();

    for (const post of posts.slice(0, POST_LIMIT)) {
      const postDate = parsePostDate(post);
      // 마감일 = 게시판 글 작성일 + DEADLINE_DAYS일 (한국 시간 기준). 관리자가 지정한 날짜가 있으면 그 날짜가 우선
      const deadline = postDate
        ? new Date(postDate.getTime() + (DEADLINE_DAYS * 24 + 9) * 3600000).toISOString().slice(0, 10)
        : '';

      const title = decode(post.title || post.title_name || post.titleName || '').trim() || 'UP 링크';
      for (const link of extractPostLinks(post)) {
        const no = postNoOf(link);
        // 게시판 글 자신을 가리키는 링크는 제외 (삽입된 "다른" 게시글 링크만 사용)
        if (String(no) === String(post.title_no || post.titleNo || post.no || '')) continue;
        if (seen.has(no)) continue;
        seen.add(no);
        items.push({
          id: `api_${no}`,
          title,
          link,
          deadline,
          postDate: postDate ? postDate.toISOString() : '',
          source: 'api'
        });
      }
    }

    // 5분 캐시 (SOOP 서버 부담 완화)
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({ items });
  } catch (error) {
    console.error('board-links 에러:', error);
    return res.status(200).json({ items: [], error: 'board-links-failed', tried });
  }
}
