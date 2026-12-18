export default async function handler(req, res) {
    const { query } = req.query;
    if (!query) return res.status(400).json({ error: '검색어를 입력해주세요.' });

    try {
        const cleanText = (value = '') => value
            .replace(/<[^>]*>/g, '')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#39;|&#x27;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&nbsp;/g, ' ')
            .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
            .trim();

        const searchItems = new Map();
        const addSearchItem = (appId, name = '', image = '') => {
            if (!appId) return;
            const previous = searchItems.get(String(appId)) || {};
            searchItems.set(String(appId), {
                appid: String(appId),
                name: cleanText(name) || previous.name || '',
                image: image || previous.image || ''
            });
        };

        // 1. Steam 검색창 자동완성 결과를 조회합니다.
        const suggestUrl = `https://store.steampowered.com/search/suggest?term=${encodeURIComponent(query)}&f=games&cc=KR&l=korean`;
        const suggestRes = await fetch(suggestUrl);
        const htmlText = await suggestRes.text();

        const suggestRegex = /<a[^>]*data-ds-appid="(\d+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let match;
        while ((match = suggestRegex.exec(htmlText)) !== null) {
            const body = match[2];
            const name = body.match(/class="match_name"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || '';
            const image = body.match(/<img[^>]+src="([^"]+)"/i)?.[1] || '';
            addSearchItem(match[1], name, image);
        }

        // 2. 한국어 현지화 제목도 찾을 수 있도록 한국어 전체 상점 검색 결과를 합칩니다.
        const fullSearchUrl = `https://store.steampowered.com/search/?term=${encodeURIComponent(query)}&category1=998&cc=KR&l=korean`;
        const fullSearchRes = await fetch(fullSearchUrl);
        const fullSearchHtml = await fullSearchRes.text();
        const rowRegex = /<a([^>]*class="[^"]*search_result_row[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi;
        while ((match = rowRegex.exec(fullSearchHtml)) !== null) {
            const appId = match[1].match(/data-ds-appid="(\d+)"/i)?.[1] || '';
            const body = match[2];
            const name = body.match(/<span[^>]*class="title"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '';
            const image = body.match(/<img[^>]+src="([^"]+)"/i)?.[1] || '';
            addSearchItem(appId, name, image);
        }

        // 검색 결과가 없으면 빈 배열 반환
        if (searchItems.size === 0) {
            return res.status(200).json({ items: [] });
        }

        // 3. 상위 5개 결과 추출 및 상세 정보 병렬 조회
        const topItems = [...searchItems.values()].slice(0, 5);
        const detailedItems = await Promise.all(topItems.map(async (searchItem) => {
            const appId = searchItem.appid;
            let genres = '';
            let reviews = '';
            let gameName = searchItem.name;
            let gameImage = searchItem.image || `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
            
            try {
                // 뽑아낸 AppID를 통해 스팀 공식 DB에서 한국어 이름, 장르, 고화질 이미지를 가져옵니다.
                const detailRes = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=KR&l=korean`);
                if (!detailRes.ok) throw new Error(`appdetails HTTP ${detailRes.status}`);
                const detailData = await detailRes.json();
                
                if (detailData[appId]?.success) {
                    const d = detailData[appId].data;
                    if (d.name) gameName = d.name; 
                    if (d.genres) genres = d.genres.map(g => g.description).join(', ');
                    if (d.header_image) gameImage = d.header_image; 
                }

                // 스팀 유저 평가(리뷰) 가져오기
                const reviewRes = await fetch(`https://store.steampowered.com/appreviews/${appId}?json=1&language=all`);
                const reviewData = await reviewRes.json();
                reviews = reviewData.query_summary?.review_score_desc || '';
            } catch (e) {
                console.error(`상세 정보 조회 실패 (AppID: ${appId}):`, e);
            }

            if (!gameName) return null;

            return {
                appid: appId,
                name: gameName, 
                image: gameImage, 
                genres: genres,
                reviews: reviews
            };
        }));

        res.status(200).json({ items: detailedItems.filter(Boolean) });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: '스팀 데이터 조회에 실패했습니다.' });
    }
}
