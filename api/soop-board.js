const BOARD_URL = 'https://api-channel.sooplive.com/v1.1/channel/kirababy2/board';
const CHANNEL_ID = 'kirababy2';
const BOARD_ID = '105135779';
const htmlText = (value) => String(value || '')
  .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
  .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#0?39;/gi, "'")
  .replace(/\s+/g, ' ').trim();
const pick = (obj, keys) => {
  for (const key of keys) if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
  return '';
};
const toDate = (value) => {
  if (!value) return '';
  const text = String(value);
  const iso = text.match(/\d{4}-\d{2}-\d{2}/);
  if (iso) return iso[0];
  const digits = text.replace(/\D/g, '');
  return digits.length >= 8 ? `${digits.slice(0,4)}-${digits.slice(4,6)}-${digits.slice(6,8)}` : '';
};
module.exports = async function handler(req, res) {
  const date = String((req.query && req.query.date) || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ items: [] });
  const params = new URLSearchParams({
    perPage: '50', startDate: date, endDate: date,
    field: 'title,contents,user_nick,user_id,hashtags', keyword: '',
    type: 'all', orderBy: 'reg_date', page: '1', bbsNo: BOARD_ID
  });
  try {
    const response = await fetch(`${BOARD_URL}?${params}`, {
      headers: { Accept: 'application/json', Referer: `https://www.sooplive.com/station/${CHANNEL_ID}/board/${BOARD_ID}`, 'User-Agent': 'Mozilla/5.0' }
    });
    if (!response.ok) return res.status(502).json({ items: [], error: 'soop-board-unavailable' });
    const data = await response.json();
    const rows = [...(Array.isArray(data.contents) ? data.contents : []), ...(Array.isArray(data.noticeData) ? data.noticeData : [])];
    const items = rows.map(post => {
      const rawDate = pick(post, ['regDate', 'reg_date', 'writeDate', 'postDate', 'createdAt', 'date']);
      const postDate = toDate(rawDate);
      const titleNo = String(pick(post, ['titleNo', 'title_no', 'postNo', 'no']));
      const contents = pick(post, ['contents', 'content', 'description', 'summary']);
      const thumb = pick(post, ['thumb', 'thumbnail', 'imageUrl']) || (Array.isArray(post.photos) ? pick(post.photos[0], ['url', 'src']) : '');
      return {
        title: htmlText(pick(post, ['titleName', 'title', 'subject'])),
        description: htmlText(typeof contents === 'string' ? contents : pick(contents, ['textContent', 'summary', 'content'])),
        nickname: htmlText(pick(post, ['userNick', 'user_nick', 'nickname']) || CHANNEL_ID),
        avatar: pick(post, ['profileImage', 'profile_image', 'profileImg']),
        thumb, postDate,
        time: rawDate ? String(rawDate).replace(/^\d{4}-\d{2}-\d{2}[ T]?/, '').slice(0, 5) : '',
        link: titleNo ? `https://www.sooplive.com/station/${CHANNEL_ID}/post/${encodeURIComponent(titleNo)}` : `https://www.sooplive.com/station/${CHANNEL_ID}/board/${BOARD_ID}`
      };
    }).filter(post => post.postDate === date && post.title);
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    return res.status(200).json({ items });
  } catch (error) {
    console.error('SOOP board fetch failed:', error);
    return res.status(502).json({ items: [], error: 'soop-board-fetch-failed' });
  }
};