import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, setPersistence, browserLocalPersistence, browserSessionPersistence } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc, query, orderBy, addDoc, updateDoc, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";// For Firebase JS SDK v7.20.0 and later, measurementId is optional

// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyB0XhFoDv6We2sZXruMWvXQ8v6431lA3YI",
  authDomain: "kiracalendar.firebaseapp.com",
  projectId: "kiracalendar",
  storageBucket: "kiracalendar.firebasestorage.app",
  messagingSenderId: "34956739519",
  appId: "1:34956739519:web:0b7a74c23133c5117dd70a",
  measurementId: "G-YZHSQ5RWMS"
};

const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
const db = getFirestore(app);
const auth = getAuth(app);

// 햇비 일정과 공유하는 멤버/크루 전용 Supabase
const MEMBER_SUPABASE_URL = 'https://yxpifubcykpwazjhisak.supabase.co';
const MEMBER_SUPABASE_KEY = 'sb_publishable_7Rtd60BWnbA3zIAgVdUBqQ_AskVdf31';

async function loadSharedMembers() {
    const response = await fetch(`${MEMBER_SUPABASE_URL}/rest/v1/members?select=name,type,img,soop_id&order=name.asc`, {
        headers: { apikey: MEMBER_SUPABASE_KEY }
    });
    if (!response.ok) throw new Error(`Supabase 멤버 조회 실패 (${response.status})`);
    return response.json();
}

async function manageSharedMembers(method, payload) {
    const token = await auth.currentUser?.getIdToken(false);
    if (!token || !isAdmin) throw new Error('관리자 로그인이 필요합니다.');
    const response = await fetch(`${MEMBER_SUPABASE_URL}/functions/v1/manage-danz-members`, {
        method,
        headers: {
            apikey: MEMBER_SUPABASE_KEY,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Supabase 멤버 저장 실패 (${response.status})`);
    return result;
}

async function upsertSharedMembers(memberList) {
    if (!memberList.length) return;
    return manageSharedMembers('POST', {
        members: memberList.map(member => ({
            name: member.name,
            type: member.type === 'crew' ? 'crew' : 'member',
            img: member.img || '',
            soop_id: member.soopId || ''
        }))
    });
}

async function deleteSharedMember(name) {
    return manageSharedMembers('DELETE', { name });
}

// 로컬 스토리지/세션 스토리지 기반 하이브리드 로그인 상태 관리
let isAdmin = false;
let currentAdminProfile = null;

let dayManagerItems = [];
let dayManagerActiveDateId = '';
let dayManagerFormattedDateId = '';

/* =========================================================
   📌 컨텐츠 기록 (index.html 기록 탭의 컨텐츠 서브탭 이식)
   ========================================================= */
let contentItems = [];
// 컨텐츠 등록 시 선택 가능한 유형: 개인컨텐츠 / 컨텐츠 / 종합게임 3개로 고정
// 색상은 일정(스케줄) 유형 색상과 동일하게 맞춤 (개인컨텐츠·컨텐츠는 해당 유형 색, 종합게임은 '게임' 유형 색 사용)
const CONTENT_TYPE_DEFS = [
    { key: '개인컨텐츠', color: '#ffe89c', text: '#704318' },
    { key: '컨텐츠', color: '#f3bad1', text: '#8f2158' },
    { key: '종합게임', color: '#e3d6f7', text: '#5c3a91' },
];
function getContentTypeDef(type) {
    return CONTENT_TYPE_DEFS.find(d => d.key === type) || null;
}
let contentTypes = CONTENT_TYPE_DEFS.map(d => d.key);
let isContentLoaded = false;
let contentSearchQuery = '';
let contentSortOption = 'latest';
let contentTypeFilters = [];
let contentYearFilter = '';

// OGQ 탭: '컨텐츠'와는 다른 컬렉션에서 데이터를 불러옵니다.
const OGQ_COLLECTION = 'ogq_contents';
let ogqItems = [];
let isOgqLoaded = false;
let isOgqTabActive = false;
let contentIsEditing = null;
let currentContentDetailId = null;
let selectedContentTypes = [];
let contentVodLinks = [{ label: '', url: '' }];
let contentImgPosX = 50;
let contentImgPosY = 50;
let contentImgDragState = null;

function getContentTypesArr(c) {
    if (Array.isArray(c.contentTypes) && c.contentTypes.length) return c.contentTypes;
    if (c.contentType) return String(c.contentType).split(',').map(s => s.trim()).filter(Boolean);
    return [];
}

function getContentVodLinksArr(c) {
    if (Array.isArray(c.vodLinks) && c.vodLinks.length) return c.vodLinks.filter(v => v && v.url);
    if (c.vodLink) return [{ label: '', url: c.vodLink }];
    return [];
}

function clampContentPct(v) { return Math.max(0, Math.min(100, v)); }

// yyyy-mm-dd 날짜 문자열을 'yy.mm.dd' 형식으로 표시
function formatContentDate(dateStr) {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const [y, m, d] = parts;
    return `${y.slice(2)}.${m}.${d}`;
}

function applyContentImgPosition() {
    const img = document.querySelector('#contentArtPreview img');
    if (img) img.style.objectPosition = `${contentImgPosX}% ${contentImgPosY}%`;
    const posInput = document.getElementById('newContentImagePosition');
    if (posInput) posInput.value = `${contentImgPosX}% ${contentImgPosY}%`;
}

window.startContentImgDrag = function(e) {
    const box = document.getElementById('contentArtPreview');
    const img = box ? box.querySelector('img') : null;
    if (!box || !img) return;
    const rect = box.getBoundingClientRect();
    const point = e.touches ? e.touches[0] : e;
    contentImgDragState = {
        startX: point.clientX,
        startY: point.clientY,
        startPosX: contentImgPosX,
        startPosY: contentImgPosY,
        rectW: rect.width,
        rectH: rect.height
    };
    box.classList.add('dragging');
    document.addEventListener('mousemove', window.duringContentImgDrag);
    document.addEventListener('mouseup', window.endContentImgDrag);
    document.addEventListener('touchmove', window.duringContentImgDrag, { passive: false });
    document.addEventListener('touchend', window.endContentImgDrag);
    e.preventDefault();
};

window.duringContentImgDrag = function(e) {
    if (!contentImgDragState) return;
    const point = e.touches ? e.touches[0] : e;
    const dx = point.clientX - contentImgDragState.startX;
    const dy = point.clientY - contentImgDragState.startY;
    const deltaPctX = (dx / contentImgDragState.rectW) * 100;
    const deltaPctY = (dy / contentImgDragState.rectH) * 100;
    contentImgPosX = clampContentPct(contentImgDragState.startPosX - deltaPctX);
    contentImgPosY = clampContentPct(contentImgDragState.startPosY - deltaPctY);
    applyContentImgPosition();
    if (e.cancelable) e.preventDefault();
};

window.endContentImgDrag = function() {
    contentImgDragState = null;
    const box = document.getElementById('contentArtPreview');
    if (box) box.classList.remove('dragging');
    document.removeEventListener('mousemove', window.duringContentImgDrag);
    document.removeEventListener('mouseup', window.endContentImgDrag);
    document.removeEventListener('touchmove', window.duringContentImgDrag);
    document.removeEventListener('touchend', window.endContentImgDrag);
};

// 실제 페이지 전환(캘린더 자리에 표시)은 아래쪽 라우팅 IIFE의 openContentPage()가 담당합니다.
async function loadAndRenderContentPage() {
    if (!isContentLoaded) {
        await loadContentTypes();
        await loadContentItems();
        isContentLoaded = true;
    }
    renderContentGallery();
}

/* ---------- 유형(카테고리) 관리 ---------- */
async function loadContentTypes() {
    // 유형은 개인컨텐츠 / 컨텐츠 / 종합게임 3개로 고정되어 있어 별도로 불러올 필요가 없습니다.
    contentTypes = CONTENT_TYPE_DEFS.map(d => d.key);
    renderContentTypeOptions();
}

function renderContentTypeOptions() {
    renderContentTypePicker();
}

function renderContentTypePicker() {
    const picker = document.getElementById('newContentTypePicker');
    if (!picker) return;
    const chipsHtml = CONTENT_TYPE_DEFS.map(d => {
        const active = selectedContentTypes.includes(d.key);
        const safeAttr = d.key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const safeLabel = d.key.replace(/</g, '&lt;');
        const style = active
            ? `background:${d.color}; border-color:${d.color}; color:${d.text};`
            : `background:#ffffff; border-color:${d.color}; color:${d.text};`;
        return `<button type="button" class="content-type-chip" style="${style}" onclick="toggleContentTypeSelection('${safeAttr}')">${safeLabel}</button>`;
    }).join('');
    picker.innerHTML = chipsHtml;
}

window.toggleContentTypeSelection = function(type) {
    const idx = selectedContentTypes.indexOf(type);
    if (idx >= 0) selectedContentTypes.splice(idx, 1);
    else selectedContentTypes.push(type);
    renderContentTypePicker();
};

function renderContentVodList() {
    const wrap = document.getElementById('newContentVodList');
    if (!wrap) return;
    if (!contentVodLinks.length) contentVodLinks = [{ label: '', url: '' }];
    wrap.innerHTML = contentVodLinks.map((v, i) => `
        <div class="content-vod-row">
            <input type="text" class="admin-input content-vod-label" placeholder="이름 (선택)" value="${(v.label || '').replace(/"/g, '&quot;')}" oninput="updateContentVodField(${i}, 'label', this.value)">
            <input type="text" class="admin-input content-vod-url" placeholder="다시보기 링크 (https://...)" value="${(v.url || '').replace(/"/g, '&quot;')}" oninput="updateContentVodField(${i}, 'url', this.value)">
            <button type="button" class="content-vod-remove-btn" onclick="removeContentVodField(${i})" title="삭제">✕</button>
        </div>
    `).join('');
}

window.updateContentVodField = function(idx, key, value) {
    if (!contentVodLinks[idx]) return;
    contentVodLinks[idx][key] = value;
};

window.addContentVodField = function() {
    contentVodLinks.push({ label: '', url: '' });
    renderContentVodList();
};

window.removeContentVodField = function(idx) {
    contentVodLinks.splice(idx, 1);
    if (!contentVodLinks.length) contentVodLinks.push({ label: '', url: '' });
    renderContentVodList();
};

window.promptAddContentType = async function() {
    if (!isAdmin) return;
    const name = window.prompt('추가할 유형 이름을 입력하세요 (예: 특별방송, 콜라보, 시청자참여)');
    if (!name) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    if (contentTypes.includes(trimmed)) { showToast('이미 있는 유형이에요.'); return; }
    contentTypes.push(trimmed);
    try {
        await setDoc(doc(db, 'app_meta', 'contentTypes'), { list: contentTypes }, { merge: true });
    } catch (e) {
        console.error(e);
        showToast('유형 저장에 실패했습니다.');
    }
    if (!selectedContentTypes.includes(trimmed)) selectedContentTypes.push(trimmed);
    renderContentTypeOptions();
    showToast('유형이 추가되었습니다.');
};

window.setContentTypeFilter = function(type) {
    const idx = contentTypeFilters.indexOf(type);
    if (idx >= 0) contentTypeFilters.splice(idx, 1);
    else contentTypeFilters.push(type);
    renderContentGallery();
};

window.removeContentTypeFilter = function(type) {
    contentTypeFilters = contentTypeFilters.filter(t => t !== type);
    renderContentGallery();
};

/* ---------- 로드 / 렌더링 / 검색 / 정렬 ---------- */
async function loadContentItems() {
    try {
        const snapshot = await getDocs(collection(db, 'stream_contents'));
        contentItems = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        contentItems.sort((a, b) => (b.createdAt?.seconds || b.createdAt || 0) - (a.createdAt?.seconds || a.createdAt || 0));
    } catch (e) {
        console.error('컨텐츠 로드 실패', e);
        contentItems = [];
    }
}

// OGQ 탭 전용: stream_contents가 아닌 별도 컬렉션(OGQ_COLLECTION)에서 불러옵니다.
async function loadOgqItems() {
    try {
        const snapshot = await getDocs(collection(db, OGQ_COLLECTION));
        ogqItems = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        ogqItems.sort((a, b) => (b.createdAt?.seconds || b.createdAt || 0) - (a.createdAt?.seconds || a.createdAt || 0));
    } catch (e) {
        console.error('OGQ 컨텐츠 로드 실패', e);
        ogqItems = [];
    }
}

function updateContentStatsBar() {
    const barEl = document.getElementById('contentStatsBar');
    if (!barEl) return;

    const counts = {};
    contentItems.forEach(c => {
        getContentTypesArr(c).forEach(t => {
            if (!t) return;
            counts[t] = (counts[t] || 0) + 1;
        });
    });
    contentTypeFilters = contentTypeFilters.filter(t => CONTENT_TYPE_DEFS.some(d => d.key === t));

    const allActive = contentTypeFilters.length === 0;
    let html = `<button type="button" class="game-stat-item${allActive ? ' active' : ''}" onclick="clearContentTypeFilters()">
        <span class="game-stat-label">전체</span>
        <span class="game-stat-value">${contentItems.length}<span class="game-stat-unit">개</span></span>
    </button>`;

    html += CONTENT_TYPE_DEFS.map(d => {
        const active = contentTypeFilters.includes(d.key);
        const count = counts[d.key] || 0;
        const safeAttr = d.key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const style = active ? ` style="background:${d.color}; color:${d.text};"` : '';
        return `<button type="button" class="game-stat-item${active ? ' active' : ''}" style="${active ? `background:${d.color};` : ''}" onclick="setContentTypeFilter('${safeAttr}')">
            <span class="game-stat-label"${active ? ` style="color:${d.text};"` : ''}>${d.key}</span>
            <span class="game-stat-value"${active ? ` style="color:${d.text};"` : ''}>${count}<span class="game-stat-unit"${active ? ` style="color:${d.text};"` : ''}>개</span></span>
        </button>`;
    }).join('');

    barEl.innerHTML = html;
}

window.clearContentTypeFilters = function() {
    contentTypeFilters = [];
    renderContentGallery();
};

// 검색창 바로 아래에 표시되는 연도별 탭. 맨 오른쪽은 항상 OGQ 탭(다른 컬렉션 데이터).
function renderContentYearTabs() {
    const wrap = document.getElementById('contentYearTabs');
    if (!wrap) return;

    const years = Array.from(new Set(
        contentItems.map(c => (c.date || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y))
    )).sort((a, b) => b.localeCompare(a));

    if (!isOgqTabActive && contentYearFilter && !years.includes(contentYearFilter)) contentYearFilter = '';

    let html = `<button type="button" class="content-year-tab${(!isOgqTabActive && contentYearFilter === '') ? ' active' : ''}" onclick="selectContentYear('')">전체</button>`;

    years.forEach(y => {
        const active = !isOgqTabActive && contentYearFilter === y;
        html += `<button type="button" class="content-year-tab${active ? ' active' : ''}" onclick="selectContentYear('${y}')">${y}</button>`;
    });

    html += `<button type="button" class="content-year-tab content-year-tab-ogq${isOgqTabActive ? ' active' : ''}" onclick="selectContentOgqTab()">OGQ</button>`;

    wrap.innerHTML = html;
}

// createdAt(Firestore Timestamp 또는 Date)을 비교 가능한 숫자값으로 변환
function getContentCreatedAtValue(c) {
    if (c.createdAt && typeof c.createdAt.seconds === 'number') return c.createdAt.seconds;
    if (c.createdAt instanceof Date) return c.createdAt.getTime();
    if (typeof c.createdAt === 'number') return c.createdAt;
    return 0;
}

// OGQ는 날짜 입력이 없으므로 '최신순/오래된순' 필터 이름은 그대로 두되,
// 실제 정렬 기준은 등록순(createdAt)으로 처리합니다. (가장 먼저 등록한 게 가장 오래된 것)
function sortContentItems(list) {
    const arr = list.slice();
    const useRegisteredOrder = isOgqTabActive;
    switch (contentSortOption) {
        case 'oldest':
            arr.sort((a, b) => useRegisteredOrder
                ? getContentCreatedAtValue(a) - getContentCreatedAtValue(b)
                : (a.date || '').localeCompare(b.date || ''));
            break;
        case 'latest':
        default:
            arr.sort((a, b) => useRegisteredOrder
                ? getContentCreatedAtValue(b) - getContentCreatedAtValue(a)
                : (b.date || '').localeCompare(a.date || ''));
            break;
    }
    return arr;
}

function renderContentActiveFilters() {
    const wrap = document.getElementById('contentActiveFilters');
    if (!wrap) return;
    if (!contentTypeFilters.length) {
        wrap.innerHTML = '';
        wrap.style.display = 'none';
        return;
    }
    wrap.style.display = 'flex';
    wrap.innerHTML = contentTypeFilters.map(t => {
        const def = getContentTypeDef(t);
        const safeAttr = t.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const safeLabel = t.replace(/</g, '&lt;');
        const style = def ? `background:${def.color}; color:${def.text};` : '';
        return `<span class="content-active-filter-tag" style="${style}">${safeLabel}<button type="button" onclick="removeContentTypeFilter('${safeAttr}')" aria-label="필터 해제">✕</button></span>`;
    }).join('');
}

function buildContentInfoBadge(c, typeArr, extraClass) {
    const parts = [];
    if (c.date) parts.push(formatContentDate(c.date));
    if (typeArr.length) parts.push(typeArr.join(', ').replace(/</g, '&lt;'));
    if (!parts.length) return '';
    const singleDef = typeArr.length === 1 ? getContentTypeDef(typeArr[0]) : null;
    const style = singleDef ? ` style="background:${singleDef.color}; color:${singleDef.text};"` : '';
    return `<span class="content-info-badge${extraClass ? ' ' + extraClass : ''}"${style}>${parts.join(' | ')}</span>`;
}

function renderContentGallery() {
    const gallery = document.getElementById('contentGallery');
    const emptyMsg = document.getElementById('contentEmptyMsg');
    const statsBar = document.getElementById('contentStatsBar');
    if (!gallery) return;
    gallery.innerHTML = '';

    renderContentYearTabs();

    // OGQ 탭은 다른 컬렉션에서 불러온 데이터라 유형 통계/필터는 숨기지만,
    // + 버튼은 그대로 노출해 OGQ 컬렉션에 바로 추가할 수 있게 합니다.
    if (statsBar) statsBar.style.display = isOgqTabActive ? 'none' : '';

    if (isOgqTabActive) {
        renderContentActiveFilters();
    } else {
        updateContentStatsBar();
        renderContentActiveFilters();
    }

    const sourceItems = isOgqTabActive ? ogqItems : contentItems;

    let filtered = (!isOgqTabActive && contentTypeFilters.length)
        ? sourceItems.filter(c => {
            const arr = getContentTypesArr(c);
            return contentTypeFilters.some(t => arr.includes(t));
        })
        : sourceItems.slice();

    if (!isOgqTabActive && contentYearFilter) {
        filtered = filtered.filter(c => (c.date || '').slice(0, 4) === contentYearFilter);
    }

    if (contentSearchQuery) {
        filtered = filtered.filter(c => {
            const haystack = `${c.title || ''} ${getContentTypesArr(c).join(' ')}`.toLowerCase();
            return haystack.includes(contentSearchQuery);
        });
    }

    filtered = sortContentItems(filtered);

    if (!filtered.length) {
        if (emptyMsg) {
            emptyMsg.textContent = (contentSearchQuery || contentYearFilter)
                ? '검색 결과가 없어요.'
                : (isOgqTabActive ? '등록된 OGQ 컨텐츠가 없어요.' : '아직 등록된 컨텐츠가 없어요.');
            emptyMsg.style.display = 'block';
        }
        return;
    }
    if (emptyMsg) emptyMsg.style.display = 'none';

    filtered.forEach(c => {
        const card = document.createElement('div');
        card.className = 'game-card';
        const safeTitle = (c.title || '').replace(/</g, '&lt;');
        const imgHtml = c.image
            ? `<img src="${c.image}" alt="${safeTitle}" style="object-position: ${c.imagePosition || '50% 50%'};" onerror="this.parentElement.classList.add('no-art'); this.remove();">`
            : `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>`;
        const typeArr = getContentTypesArr(c);
        const typeHtml = typeArr.length
            ? `<div class="game-card-genre">${typeArr.map(t => {
                const def = getContentTypeDef(t);
                const style = def ? ` style="background:${def.color}; color:${def.text}; border-color:${def.color};"` : '';
                return `<span class="game-genre-badge"${style}>${t.replace(/</g, '&lt;')}</span>`;
            }).join('')}</div>`
            : '';
        const metaHtml = c.date ? `<div class="game-card-meta">${formatContentDate(c.date)}</div>` : '';
        card.innerHTML = `
            <div class="game-card-img-wrap${c.image ? '' : ' no-art'}">${imgHtml}</div>
            <div class="game-card-body">
                <div class="game-card-title">${safeTitle}</div>
                <div class="game-card-meta-row">
                    ${metaHtml || '<div></div>'}
                    ${typeHtml}
                </div>
            </div>
        `;
        card.onclick = () => openContentDetail(c.id, isOgqTabActive ? 'ogq' : 'default');
        if (isAdmin) {
            card.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); openContentCardContextMenu(e, c.id, isOgqTabActive ? 'ogq' : 'default'); };
        }
        gallery.appendChild(card);
    });
}

window.handleContentSearchInput = function() {
    const input = document.getElementById('contentSearchInput');
    contentSearchQuery = (input ? input.value : '').trim().toLowerCase();
    renderContentGallery();
};

const CONTENT_SORT_OPTIONS = [
    { key: 'latest', label: '최신순' },
    { key: 'oldest', label: '오래된순' },
];
const CONTENT_SORT_LABELS = { latest: '최신순', oldest: '오래된순' };
let contentSortMenuBuilt = false;

function buildContentSortMenu() {
    const menu = document.getElementById('contentSortMenu');
    if (!menu) return;
    menu.innerHTML = '';
    CONTENT_SORT_OPTIONS.forEach(o => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'search-type-option' + (o.key === contentSortOption ? ' active' : '');
        option.innerHTML = `<span class="search-type-option-label">${o.label}</span><span class="search-type-option-check">✓</span>`;
        option.onclick = () => selectContentSort(o.key);
        menu.appendChild(option);
    });
    contentSortMenuBuilt = true;
}

window.toggleContentDropdown = function(which, e) {
    if (e) e.stopPropagation();
    const dd = document.getElementById('contentSortDD');
    if (!dd) return;
    const willOpen = !dd.classList.contains('open');
    if (willOpen && !contentSortMenuBuilt) buildContentSortMenu();
    dd.classList.toggle('open', willOpen);
    dd.querySelector('.content-filter-dd-btn')?.classList.toggle('menu-open', willOpen);
    dd.querySelector('.content-filter-dd-menu')?.classList.toggle('hidden', !willOpen);
};

window.closeContentDropdowns = function() {
    const dd = document.getElementById('contentSortDD');
    if (!dd) return;
    dd.classList.remove('open');
    dd.querySelector('.content-filter-dd-btn')?.classList.remove('menu-open');
    dd.querySelector('.content-filter-dd-menu')?.classList.add('hidden');
};

document.addEventListener('click', (e) => {
    const b = document.getElementById('contentSortDD');
    if (b && !b.contains(e.target)) {
        b.classList.remove('open');
        b.querySelector('.content-filter-dd-btn')?.classList.remove('menu-open');
        b.querySelector('.content-filter-dd-menu')?.classList.add('hidden');
    }
});

window.selectContentSort = function(value) {
    contentSortOption = value;
    const label = document.getElementById('contentSortLabel');
    if (label) label.textContent = CONTENT_SORT_LABELS[value] || CONTENT_SORT_LABELS.latest;
    document.querySelectorAll('#contentSortMenu .search-type-option').forEach(btn => {
        btn.classList.toggle('active', btn.querySelector('.search-type-option-label')?.textContent === (CONTENT_SORT_LABELS[value] || ''));
    });
    closeContentDropdowns();
    renderContentGallery();
};

window.selectContentYear = function(value) {
    isOgqTabActive = false;
    contentYearFilter = value;
    renderContentGallery();
};

// OGQ 탭 클릭: '컨텐츠'와 다른 컬렉션(OGQ_COLLECTION)에서 데이터를 불러와 보여줍니다.
// 이미 OGQ 탭이 활성화된 상태에서 한 번 더 누르면 '전체' 탭으로 돌아갑니다.
window.selectContentOgqTab = async function() {
    if (isOgqTabActive) {
        isOgqTabActive = false;
        contentYearFilter = '';
        renderContentGallery();
        return;
    }
    isOgqTabActive = true;
    contentYearFilter = '';
    if (!isOgqLoaded) {
        try {
            await loadOgqItems();
        } finally {
            isOgqLoaded = true;
        }
    }
    renderContentGallery();
};

/* ---------- 이미지 업로드 / 링크 입력 ---------- */
window.handleContentImgUpload = async function(input) {
    if (input.files && input.files[0]) {
        try {
            const file = input.files[0];
            showToast('컨텐츠 이미지를 업로드 중입니다...');
            const cloudName = "gho9zazj";
            const uploadPreset = "ml_default";

            const formData = new FormData();
            formData.append("file", file);
            formData.append("upload_preset", uploadPreset);

            const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
                method: "POST",
                body: formData
            });

            const data = await response.json();
            if (data.secure_url) {
                document.getElementById('newContentImage').value = data.secure_url;
                document.getElementById('contentArtUrlInput').value = data.secure_url;
                contentImgPosX = 50;
                contentImgPosY = 50;
                updateContentArtPreview(data.secure_url);
                showToast('이미지가 성공적으로 업로드되었습니다.');
            } else {
                throw new Error(data.error?.message || 'Cloudinary 응답 오류');
            }
        } catch (error) {
            console.error(error);
            showToast('컨텐츠 이미지 업로드에 실패했습니다.');
        }
    }
};

window.updateContentArtManual = function() {
    const url = document.getElementById('contentArtUrlInput').value.trim();
    document.getElementById('newContentImage').value = url;
    contentImgPosX = 50;
    contentImgPosY = 50;
    updateContentArtPreview(url);
};

window.clearContentArt = function() {
    document.getElementById('newContentImage').value = '';
    document.getElementById('contentArtUrlInput').value = '';
    contentImgPosX = 50;
    contentImgPosY = 50;
    const fileInput = document.getElementById('contentImgFileInput');
    if (fileInput) fileInput.value = '';
    updateContentArtPreview('');
};

function updateContentArtPreview(url) {
    const preview = document.getElementById('contentArtPreview');
    const hint = document.getElementById('contentArtPositionHint');
    if (!preview) return;
    if (url) {
        preview.innerHTML = `<img src="${url}" alt="컨텐츠 이미지" style="object-position: ${contentImgPosX}% ${contentImgPosY}%;" onerror="updateContentArtPreview('');">`;
        if (hint) hint.style.display = 'block';
    } else {
        preview.innerHTML = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>`;
        if (hint) hint.style.display = 'none';
    }
    const posInput = document.getElementById('newContentImagePosition');
    if (posInput) posInput.value = `${contentImgPosX}% ${contentImgPosY}%`;
}

/* ---------- 추가 / 수정 폼 ---------- */
// 새 항목을 추가할 때 어느 컬렉션(stream_contents / OGQ_COLLECTION)에 저장할지 기억합니다.
// 수정은 항상 기존 문서가 속한 default(stream_contents) 컬렉션 대상입니다.
let contentFormTargetSource = 'default';

// OGQ 모드에서는 유형/날짜 입력을 숨기고, 다시보기 링크 대신 네이버/SOOP 구매링크 2개만 노출합니다.
function applyContentFormFieldVisibility() {
    const isOgq = contentFormTargetSource === 'ogq';
    const typeRow = document.getElementById('contentTypeFieldRow');
    const dateRow = document.getElementById('contentDateFieldRow');
    const vodRow = document.getElementById('contentVodFieldRow');
    const ogqLinksRow = document.getElementById('contentOgqLinksRow');
    if (typeRow) typeRow.style.display = isOgq ? 'none' : '';
    if (dateRow) dateRow.style.display = isOgq ? 'none' : '';
    if (vodRow) vodRow.style.display = isOgq ? 'none' : '';
    if (ogqLinksRow) ogqLinksRow.style.display = isOgq ? '' : 'none';
}

window.openContentForm = function(id, source) {
    if (!isAdmin) return;
    const form = document.getElementById('adminContentFormModal');
    const titleEl = document.getElementById('adminContentFormTitle');
    const saveBtn = document.getElementById('saveContentBtn');
    if (id) {
        contentFormTargetSource = source === 'ogq' ? 'ogq' : 'default';
        const list = contentFormTargetSource === 'ogq' ? ogqItems : contentItems;
        const c = list.find(r => r.id === id);
        if (!c) return;
        contentIsEditing = id;
        document.getElementById('newContentTitle').value = c.title || '';
        document.getElementById('newContentImage').value = c.image || '';
        document.getElementById('contentArtUrlInput').value = c.image || '';
        const savedPos = (c.imagePosition || '50% 50%').split(' ');
        const parsedX = parseFloat(savedPos[0]);
        const parsedY = parseFloat(savedPos[1]);
        contentImgPosX = Number.isNaN(parsedX) ? 50 : parsedX;
        contentImgPosY = Number.isNaN(parsedY) ? 50 : parsedY;
        updateContentArtPreview(c.image || '');
        if (contentFormTargetSource === 'ogq') {
            document.getElementById('newContentDate').value = '';
            selectedContentTypes = [];
            contentVodLinks = [{ label: '', url: '' }];
            const existingLinks = getContentVodLinksArr(c);
            const naverLink = existingLinks.find(v => v.label === '네이버');
            const soopLink = existingLinks.find(v => v.label === 'SOOP');
            const naverInput = document.getElementById('newContentOgqNaverLink');
            const soopInput = document.getElementById('newContentOgqSoopLink');
            if (naverInput) naverInput.value = naverLink ? naverLink.url : '';
            if (soopInput) soopInput.value = soopLink ? soopLink.url : '';
            if (titleEl) titleEl.textContent = 'OGQ 컨텐츠 수정';
        } else {
            document.getElementById('newContentDate').value = c.date || '';
            selectedContentTypes = getContentTypesArr(c);
            const existingVodLinks = getContentVodLinksArr(c);
            contentVodLinks = existingVodLinks.length ? existingVodLinks.map(v => ({ label: v.label || '', url: v.url || '' })) : [{ label: '', url: '' }];
            if (titleEl) titleEl.textContent = '컨텐츠 수정';
        }
        if (saveBtn) saveBtn.textContent = '수정 완료';
    } else {
        contentFormTargetSource = isOgqTabActive ? 'ogq' : 'default';
        contentIsEditing = null;
        document.getElementById('newContentTitle').value = '';
        document.getElementById('newContentImage').value = '';
        document.getElementById('contentArtUrlInput').value = '';
        document.getElementById('newContentDate').value = new Date().toISOString().slice(0, 10);
        selectedContentTypes = [];
        contentVodLinks = [{ label: '', url: '' }];
        const naverInput = document.getElementById('newContentOgqNaverLink');
        const soopInput = document.getElementById('newContentOgqSoopLink');
        if (naverInput) naverInput.value = '';
        if (soopInput) soopInput.value = '';
        contentImgPosX = 50;
        contentImgPosY = 50;
        updateContentArtPreview('');
        if (titleEl) titleEl.textContent = contentFormTargetSource === 'ogq' ? 'OGQ 컨텐츠 추가' : '컨텐츠 추가';
        if (saveBtn) saveBtn.textContent = contentFormTargetSource === 'ogq' ? 'OGQ에 추가' : '컨텐츠 추가';
    }
    applyContentFormFieldVisibility();
    renderContentTypeOptions();
    renderContentVodList();
    if (form) form.style.display = 'flex';
};

window.cancelContentEdit = function() {
    contentIsEditing = null;
    const form = document.getElementById('adminContentFormModal');
    if (form) form.style.display = 'none';
};

window.saveContentItem = async function() {
    if (!isAdmin) return;
    const isOgq = contentFormTargetSource === 'ogq';
    const title = document.getElementById('newContentTitle').value.trim();
    const image = document.getElementById('newContentImage').value.trim();
    const imagePosition = document.getElementById('newContentImagePosition').value || '50% 50%';

    if (!title) { showToast('컨텐츠 이름을 입력해주세요.'); return; }

    try {
        let editedId = null;
        let savedToOgq = false;
        let data;

        if (isOgq) {
            // OGQ는 유형/날짜가 필요 없고, 다시보기 링크 대신 네이버/SOOP 구매링크 2개만 등록합니다.
            const naverUrl = (document.getElementById('newContentOgqNaverLink')?.value || '').trim();
            const soopUrl = (document.getElementById('newContentOgqSoopLink')?.value || '').trim();
            const vodLinks = [
                { label: '네이버', url: naverUrl },
                { label: 'SOOP', url: soopUrl },
            ].filter(v => v.url);
            data = { title, image, imagePosition, vodLinks, vodLink: vodLinks[0] ? vodLinks[0].url : '' };
        } else {
            const date = document.getElementById('newContentDate').value;
            const contentTypesSelected = selectedContentTypes.slice();
            const vodLinks = contentVodLinks
                .map(v => ({ label: (v.label || '').trim(), url: (v.url || '').trim() }))
                .filter(v => v.url);
            data = { title, image, date, contentTypes: contentTypesSelected, contentType: contentTypesSelected.join(', '), imagePosition, vodLinks, vodLink: vodLinks[0] ? vodLinks[0].url : '' };
        }

        if (contentIsEditing) {
            editedId = contentIsEditing;
            if (isOgq) {
                await updateDoc(doc(db, OGQ_COLLECTION, contentIsEditing), data);
                const existing = ogqItems.find(c => c.id === editedId);
                if (existing) Object.assign(existing, data);
                savedToOgq = true;
            } else {
                await updateDoc(doc(db, 'stream_contents', contentIsEditing), data);
                const existing = contentItems.find(c => c.id === editedId);
                if (existing) Object.assign(existing, data);
            }
            contentIsEditing = null;
        } else if (isOgq) {
            data.createdAt = new Date();
            const newDocRef = await addDoc(collection(db, OGQ_COLLECTION), data);
            editedId = newDocRef.id;
            ogqItems.unshift({ id: editedId, ...data });
            isOgqLoaded = true;
            savedToOgq = true;
        } else {
            data.createdAt = new Date();
            const newDocRef = await addDoc(collection(db, 'stream_contents'), data);
            editedId = newDocRef.id;
            contentItems.unshift({ id: editedId, ...data });
        }

        document.getElementById('adminContentFormModal').style.display = 'none';
        renderContentGallery();
        showToast(savedToOgq ? 'OGQ 컨텐츠가 저장되었습니다.' : '컨텐츠가 저장되었습니다.');
    } catch (e) {
        console.error(e);
        showToast('컨텐츠 저장에 실패했습니다.');
    }
};

/* ---------- 상세보기 (팝업 모달) ---------- */
let currentContentDetailSource = 'default';
window.openContentDetail = function(id, source) {
    currentContentDetailSource = source === 'ogq' ? 'ogq' : 'default';
    const list = currentContentDetailSource === 'ogq' ? ogqItems : contentItems;
    const c = list.find(r => r.id === id);
    if (!c) return;
    currentContentDetailId = id;
    document.getElementById('contentDetailTitle').textContent = c.title || '';
    const imgWrap = document.getElementById('contentDetailImgWrap');
    const imgEl = document.getElementById('contentDetailImg');
    if (c.image) { imgEl.src = c.image; if (imgWrap) imgWrap.style.display = 'flex'; } else { if (imgWrap) imgWrap.style.display = 'none'; }
    const typeArr = getContentTypesArr(c);
    document.getElementById('contentDetailBadge').innerHTML = buildContentInfoBadge(c, typeArr, 'content-detail-badge');
    const vodListEl = document.getElementById('contentDetailVodList');
    if (vodListEl) {
        const links = getContentVodLinksArr(c);
        const isOgqDetail = currentContentDetailSource === 'ogq';
        vodListEl.classList.toggle('content-detail-vod-list-row', isOgqDetail);
        const linkIcon = isOgqDetail
            ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"></path><path d="M3 6h18"></path><path d="M16 10a4 4 0 0 1-8 0"></path></svg>'
            : '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
        vodListEl.innerHTML = links.map((v, i) => {
            const label = v.label ? v.label.replace(/</g, '&lt;') : (isOgqDetail ? '구매링크' : (links.length > 1 ? `다시보기 ${i + 1}` : '다시보기'));
            let colorClass = '';
            if (isOgqDetail) {
                if (v.label === '네이버') colorClass = ' content-detail-vod-btn-naver';
                else if (v.label === 'SOOP') colorClass = ' content-detail-vod-btn-soop';
            }
            return `<button class="content-detail-vod-btn${colorClass}" type="button" onclick="openContentVodLink(${i})">${linkIcon}${label}</button>`;
        }).join('');
    }
    document.getElementById('contentDetailModal').style.display = 'flex';
};

window.closeContentDetail = function() {
    document.getElementById('contentDetailModal').style.display = 'none';
    currentContentDetailId = null;
};

window.openContentVodLink = function(idx) {
    const list = currentContentDetailSource === 'ogq' ? ogqItems : contentItems;
    const c = list.find(r => r.id === currentContentDetailId);
    if (!c) return;
    const links = getContentVodLinksArr(c);
    const link = links[idx] || links[0];
    if (!link || !link.url) return;
    window.open(link.url, '_blank', 'noopener');
};

window.editContentFromDetail = function(id) {
    const targetId = id || currentContentDetailId;
    if (!isAdmin || !targetId) return;
    const source = currentContentDetailSource;
    closeContentDetail();
    openContentForm(targetId, source);
};

window.deleteContentItem = async function(id, source) {
    const targetId = id || currentContentDetailId;
    const targetSource = source || (targetId === currentContentDetailId ? currentContentDetailSource : 'default');
    if (!isAdmin || !targetId) return;
    if (!confirm('이 컨텐츠를 삭제하시겠습니까?')) return;
    try {
        if (targetSource === 'ogq') {
            await deleteDoc(doc(db, OGQ_COLLECTION, targetId));
            ogqItems = ogqItems.filter(c => c.id !== targetId);
        } else {
            await deleteDoc(doc(db, 'stream_contents', targetId));
            contentItems = contentItems.filter(c => c.id !== targetId);
        }
        if (currentContentDetailId === targetId) closeContentDetail();
        renderContentGallery();
        showToast('컨텐츠가 삭제되었습니다.');
    } catch (e) {
        console.error(e);
        showToast('삭제에 실패했습니다.');
    }
};

/* ---------- 컨텐츠 카드 우클릭 메뉴 (수정/삭제) ---------- */
let contentCardContextMenuId = null;
let contentCardContextMenuSource = 'default';

window.openContentCardContextMenu = function(e, id, source) {
    if (!isAdmin) return;
    contentCardContextMenuId = id;
    contentCardContextMenuSource = source === 'ogq' ? 'ogq' : 'default';
    const menu = document.getElementById('contentCardContextMenu');
    if (!menu) return;
    menu.style.display = 'block';

    const x = e.clientX, y = e.clientY;
    const menuW = menu.offsetWidth || 130;
    const menuH = menu.offsetHeight || 90;
    const maxX = window.innerWidth - menuW - 8;
    const maxY = window.innerHeight - menuH - 8;
    menu.style.left = Math.max(8, Math.min(x, maxX)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, maxY)) + 'px';
};

window.closeContentCardContextMenu = function() {
    const menu = document.getElementById('contentCardContextMenu');
    if (menu) menu.style.display = 'none';
    contentCardContextMenuId = null;
};

window.handleContentCardEdit = function() {
    const id = contentCardContextMenuId;
    const source = contentCardContextMenuSource;
    closeContentCardContextMenu();
    if (id) openContentForm(id, source);
};

window.handleContentCardDelete = function() {
    const id = contentCardContextMenuId;
    const source = contentCardContextMenuSource;
    closeContentCardContextMenu();
    if (id) deleteContentItem(id, source);
};

document.addEventListener('click', (e) => {
    const menu = document.getElementById('contentCardContextMenu');
    if (menu && menu.style.display === 'block' && !menu.contains(e.target)) {
        closeContentCardContextMenu();
    }
});
document.addEventListener('scroll', () => closeContentCardContextMenu(), true);
window.addEventListener('resize', () => closeContentCardContextMenu());

/* 관리자 인증은 Firebase Authentication과 서버의 Firestore 규칙으로 검증합니다. */
function clearLegacyAdminSessions() {
    localStorage.removeItem('sompunch_admin_profiles');
    localStorage.removeItem('sompunch_admin_session');
    sessionStorage.removeItem('sompunch_admin_session');
}

function applyAdminUser(user) {
    isAdmin = Boolean(user);
    currentAdminProfile = user ? {
        id: user.email,
        uid: user.uid,
        name: user.displayName || 'KIRA',
        img: 'https://stimg.sooplive.com/LOGO/ki/kirababy2/kirababy2.jpg'
    } : null;
    updateAdminUI();
}

async function isAllowedAdminUser(user) {
    // Firebase Authentication에 로그인된 계정은 모두 관리자 기능을 사용합니다.
    return Boolean(user);
}

async function initAuth() {
    clearLegacyAdminSessions();
    return new Promise(resolve => {
        const unsubscribe = onAuthStateChanged(auth, async user => {
            try {
                if (await isAllowedAdminUser(user)) {
                    applyAdminUser(user);
                } else {
                    applyAdminUser(null);
                    if (user) await signOut(auth);
                }
            } catch (error) {
                console.error('Authentication error:', error);
                applyAdminUser(null);
            } finally {
                unsubscribe();
                resolve();
            }
        }, error => {
            console.error('Authentication error:', error);
            applyAdminUser(null);
            resolve();
        });
    });
}

window.loginWithPassword = async function() {
    const loginId = document.getElementById('adminId').value.trim();
    const email = loginId.includes('@') ? loginId : `${loginId}@gmail.com`;
    const password = document.getElementById('adminPw').value;
    const err = document.getElementById('pwError');
    if (!email || !password) {
        err.textContent = '이메일과 비밀번호를 모두 입력해 주세요.';
        err.classList.remove('hidden');
        return;
    }
    try {
        const stayLoggedIn = document.getElementById('stayLoggedIn')?.checked;
        await setPersistence(auth, stayLoggedIn ? browserLocalPersistence : browserSessionPersistence);
        const credential = await signInWithEmailAndPassword(auth, email, password);
        if (!(await isAllowedAdminUser(credential.user))) {
            await signOut(auth);
            err.textContent = '권한이 없는 계정입니다.';
            err.classList.remove('hidden');
            return;
        }
        applyAdminUser(credential.user);
        err.classList.add('hidden');
        document.getElementById('adminPw').value = '';
        closeModal('pwModal');
        renderCalendar();
        showToast(`${currentAdminProfile.name}님 환영합니다.`);
    } catch (error) {
        console.error('Login error:', error);
        err.textContent = '이메일 또는 비밀번호가 올바르지 않습니다.';
        err.classList.remove('hidden');
    }
};

window.renderAdminProfiles = function() {
    const area = document.getElementById('profileSelectionArea');
    if (area) area.style.display = 'none';
};

let modifiedDates = new Set();
let currentDate = new Date();
let events = {};
let loadedMonths = new Set();
let members = {};
let groups = {};
let pickerYear = currentDate.getFullYear();

let globalServerLastUpdated = null;

async function getServerLastUpdated() {
    if (globalServerLastUpdated !== null) return globalServerLastUpdated;
    try {
        const statusSnap = await getDoc(doc(db, 'settings', 'db_status'));
        if (statusSnap.exists()) {
            globalServerLastUpdated = statusSnap.data().lastUpdated || 0;
        } else {
            globalServerLastUpdated = 0;
        }
    } catch(e) {
        globalServerLastUpdated = 0;
    }
    return globalServerLastUpdated;
}

async function updateDbStatus() {
    try {
        const now = new Date().getTime();
        await setDoc(doc(db, 'settings', 'db_status'), { lastUpdated: now });
        globalServerLastUpdated = now;

        // 일정 검색은 월별 달력과 별도로 전체 일정 캐시를 사용합니다.
        // 수정/삭제 후 이 캐시를 비우지 않으면 검색에 이전 일정이 계속 남을 수 있습니다.
        await invalidateSearchEventsCache(true);
    } catch(e) { console.error("상태 업데이트 실패:", e); }
}

function updateBoardButtonsState() {
    const upOpen = document.getElementById('upPanel')?.classList.contains('open') || document.getElementById('upPanel')?.classList.contains('show-sheet');
    document.querySelectorAll('button[onclick*="toggleUpBoard"], button[onclick*="toggleMobileUpBoard"]').forEach(b => {
        b.classList.toggle('board-active', !!upOpen);
    });

    if (upOpen) {
        window.closeMobileMoreMenu();
    }
}

// =========================================
// 📱 모바일 하단 탭 - 더보기(⋮): 숲 / 유튜브 / 관리자
// =========================================
window.closeMobileMoreMenu = function() {
    const panel = document.getElementById('mobileMorePanel');
    const btn = document.getElementById('mobileMoreBtn');
    if (panel) panel.classList.remove('open');
    if (btn) btn.classList.remove('board-active');
};

window.toggleMobileMoreMenu = function(e) {
    if (e) e.stopPropagation();
    const panel = document.getElementById('mobileMorePanel');
    const btn = document.getElementById('mobileMoreBtn');
    if (!panel) return;

    if (panel.classList.contains('open')) {
        window.closeMobileMoreMenu();
        return;
    }

    // 더보기를 열 때는 UP 패널을 닫아 하나만 열리도록 합니다.
    const upPanel = document.getElementById('upPanel');
    if (upPanel) upPanel.classList.remove('open', 'show-sheet');
    updateBoardButtonsState();

    panel.classList.add('open');
    if (btn) btn.classList.add('board-active');
};

document.addEventListener('click', (e) => {
    const panel = document.getElementById('mobileMorePanel');
    const btn = document.getElementById('mobileMoreBtn');
    if (!panel || !panel.classList.contains('open')) return;
    if (panel.contains(e.target) || (btn && btn.contains(e.target))) return;
    window.closeMobileMoreMenu();
});

window.extractYtId = function(url) {
    if(!url) return null;
    const regExp = /^.*((youtu.be\/)|(v\/)|(\/u\/\w\/)|(embed\/)|(watch\?))\??v?=?([^#&?]*).*/;
    const match = url.match(regExp);
    return (match && match[7].length == 11) ? match[7] : null;
};

window.loadNoticePreview = async function(url, container, manualTitle, manualDesc) {
    if (!url || !container) return;
    container.style.display = 'block';

    if (manualTitle) {
        renderNoticeHTML(container, url, manualTitle, manualDesc);
        return;
    }
    
    const cacheDocId = btoa(url.replace(/[^a-zA-Z0-9]/g, '').substring(0, 50)); 
    const noticeRef = doc(db, 'notice_cache', cacheDocId);
    
    try {
        const cacheSnap = await getDoc(noticeRef);
        if (cacheSnap.exists()) {
            const data = cacheSnap.data();
            renderNoticeHTML(container, url, data.title, data.description);
            return;
        }
    } catch (e) {
        console.warn("DB 조회 실패");
    }

    container.innerHTML = '<div class="preview-loading" style="padding: 20px; text-align: center; color: #A09586; font-weight: 800;">공지 정보를 불러오는 중...</div>';

    try {
        const response = await fetch(`/api/get-notice?url=${encodeURIComponent(url)}`);
        const data = await response.json();
        
        if (response.ok && data.title) {
            const finalData = { title: data.title, description: data.description || '' };
            await setDoc(noticeRef, { ...finalData, createdAt: new Date() });
            renderNoticeHTML(container, url, finalData.title, finalData.description);
        } else {
            throw new Error();
        }
    } catch (error) {
        container.innerHTML = `
            <div style="margin-top: 15px; text-align: center;">
                <p style="color: #ef4444; font-size: 13px; font-weight: 800; margin-bottom: 10px;"></p>
                <a href="${url}" target="_blank" class="btn btn-save" style="display: block; text-decoration: none; padding: 15px; border-radius: 12px; background: #FFF3B0; color: #7A5A2F;">공지 원문 보러가기</a>
            </div>
        `;
    }
};

function renderNoticeHTML(container, url, title, desc) {
    container.innerHTML = `
        <a href="${url}" target="_blank" rel="noreferrer" class="premium-notice-card">
            <div class="premium-notice-header">
                <span class="premium-notice-badge">공지사항</span>
                <span class="premium-notice-date">바로가기 ↗</span>
            </div>
            <h3 class="premium-notice-title">${title}</h3>
            ${desc ? `<p class="premium-notice-desc">${desc}</p>` : ''}
        </a>
    `;
}

const NOTICE_ICON_LIKE = `<svg class="notice-post-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 20.5S3.5 15.4 3.5 9.4C3.5 6.4 5.9 4 8.8 4c1.7 0 3.2.8 4.2 2.1C14 4.8 15.5 4 17.2 4c2.9 0 5.3 2.4 5.3 5.4 0 6-8.5 11.1-8.5 11.1z" fill="currentColor"/></svg>`;
const NOTICE_ICON_VIEW = `<svg class="notice-post-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>`;
const NOTICE_ICON_COMMENT = `<svg class="notice-post-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M21 11.5c0 4.14-4.03 7.5-9 7.5-1.06 0-2.08-.15-3.02-.43L3 20l1.2-3.6C3.44 15.1 3 13.35 3 11.5 3 7.36 7.03 4 12 4s9 3.36 9 7.5z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>`;

function stripHtml(html) {
    if (!html) return '';
    return String(html)
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function getRelativeTimeStr(dateObj) {
    if (!dateObj || isNaN(dateObj.getTime())) return '';
    const diffMs = Date.now() - dateObj.getTime();
    if (diffMs < 0) return '';
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return '방금 전';
    if (diffMin < 60) return `${diffMin}분 전`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour}시간 전`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 7) return `${diffDay}일 전`;
    return `${dateObj.getFullYear()}.${String(dateObj.getMonth() + 1).padStart(2, '0')}.${String(dateObj.getDate()).padStart(2, '0')}`;
}

function getWeekOfMonth(date) {
    const target = new Date(date);
    const day = target.getDay();
    const diff = target.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(target.setDate(diff));
    const year = monday.getFullYear();
    const month = monday.getMonth();
    const firstDay = new Date(year, month, 1);
    const firstDayOfWeek = firstDay.getDay() === 0 ? 6 : firstDay.getDay() - 1;
    let firstMonday = new Date(year, month, 1 - firstDayOfWeek);
    const diffTime = monday.getTime() - firstMonday.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
    const weekNo = Math.floor(diffDays / 7) + 1;
    return { month: month + 1, week: weekNo };
}

// ===== 게임 유형: 스팀에서 게임 이미지 자동 검색 =====

// 이미지가 없는 게임은 이름이 적힌 카드 이미지를 만들어 씁니다.
function makeGameTile(name) {
    const text = name.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const size = Math.max(18, Math.min(44, Math.floor(420 / Math.max(name.length, 1))));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="215"><rect width="460" height="215" fill="#41522A"/><text x="230" y="108" fill="#fff" font-family="sans-serif" font-size="${size}" font-weight="bold" text-anchor="middle" dominant-baseline="middle">${text}</text></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}`;
}

async function searchSteamGames(query) {
    const load = async (url) => {
        try {
            const res = await fetch(url);
            return res.ok ? (await res.json()).items || [] : [];
        } catch (e) {
            return [];
        }
    };
    const q = encodeURIComponent(query);
    const [online, steam] = await Promise.all([load(`/api/search-online?query=${q}`), load(`/api/search-steam?query=${q}`)]);
    const toOnline = (game, label) => ({ appid: 'online', name: game.name, image: game.image || makeGameTile(game.name), genres: '온라인 게임', reviews: '', label });
    const items = [...online.map(game => toOnline(game, '온라인 게임')), ...steam];
    // 목록에 없는 게임은 입력한 이름 그대로 추가할 수 있습니다.
    const typed = query.replace(/[<>&"\\]/g, '').trim();
    if (typed) items.push(toOnline({ name: typed }, '입력한 이름 그대로 추가'));
    return { items, failed: false };
}

// ===== SOOP 스트리머 검색: 멤버 추가 입력창 자동완성 (/api/search-soop) =====
// 닉네임 또는 SOOP 아이디를 입력하면 검색 결과가 뜨고, 고르면 두 칸이 자동으로 채워진다.
// 대상: 멤버 관리의 새 멤버 추가(newMemberName / newMemberId), 일정 관리의 멤버 추가(dayMgrNewMemberName_N / dayMgrNewMemberId_N)
const soopSearch = { box: null, input: null, pair: null, items: [], active: -1, seq: 0, timer: null, controller: null, cache: new Map() };

function getSoopSearchPair(el) {
    if (!el || el.tagName !== 'INPUT' || !el.id) return null;
    let nameId = null, idId = null;
    if (el.id === 'newMemberName' || el.id === 'newMemberId') {
        nameId = 'newMemberName'; idId = 'newMemberId';
    } else {
        const m = /^dayMgrNewMember(?:Name|Id)_(.+)$/.exec(el.id);
        if (!m) return null;
        nameId = `dayMgrNewMemberName_${m[1]}`; idId = `dayMgrNewMemberId_${m[1]}`;
    }
    const nameInput = document.getElementById(nameId);
    const idInput = document.getElementById(idId);
    return nameInput && idInput ? { nameInput, idInput } : null;
}

function soopLogoUrl(bid) {
    return `https://stimg.sooplive.com/LOGO/${bid.substring(0, 2).toLowerCase()}/${bid}/${bid}.jpg`;
}

function ensureSoopSearchBox() {
    if (soopSearch.box && document.body.contains(soopSearch.box)) return soopSearch.box;
    const box = document.createElement('div');
    box.className = 'soop-search-box';
    box.addEventListener('mousedown', (e) => e.preventDefault()); // 클릭해도 입력창 포커스 유지
    document.body.appendChild(box);
    soopSearch.box = box;
    return box;
}

function positionSoopSearchBox() {
    const { box, input } = soopSearch;
    if (!box || !input || !box.classList.contains('open')) return;
    const rect = input.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 260), window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    box.style.width = `${width}px`;
    box.style.left = `${left}px`;
    if (spaceBelow < 200 && rect.top > spaceBelow) {
        box.style.top = 'auto';
        box.style.bottom = `${window.innerHeight - rect.top + 4}px`;
        box.style.maxHeight = `${Math.min(260, rect.top - 12)}px`;
    } else {
        box.style.bottom = 'auto';
        box.style.top = `${rect.bottom + 4}px`;
        box.style.maxHeight = `${Math.min(260, spaceBelow - 12)}px`;
    }
}

function closeSoopSearchBox() {
    clearTimeout(soopSearch.timer);
    soopSearch.seq++;
    if (soopSearch.controller) { soopSearch.controller.abort(); soopSearch.controller = null; }
    soopSearch.items = [];
    soopSearch.active = -1;
    if (soopSearch.box) soopSearch.box.classList.remove('open');
}

function showSoopSearchMessage(text) {
    const box = ensureSoopSearchBox();
    box.replaceChildren();
    const msg = document.createElement('div');
    msg.className = 'soop-search-msg';
    msg.textContent = text;
    box.appendChild(msg);
    box.classList.add('open');
    positionSoopSearchBox();
}

function isSoopRegistered(bid) {
    return Object.values(members).some(m => String(m.soopId || '').trim().toLowerCase() === bid);
}

function setSoopSearchActive(index) {
    soopSearch.active = index;
    soopSearch.box?.querySelectorAll('.soop-search-item').forEach((el, i) => {
        el.classList.toggle('active', i === index);
        if (i === index) el.scrollIntoView({ block: 'nearest' });
    });
}

function renderSoopSearchResults(items) {
    const box = ensureSoopSearchBox();
    box.replaceChildren();
    soopSearch.items = items;
    soopSearch.active = -1;
    items.forEach((item, index) => {
        const registered = isSoopRegistered(item.bid);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'soop-search-item' + (registered ? ' registered' : '');
        btn.disabled = registered;

        const img = document.createElement('img');
        img.alt = '';
        img.src = soopLogoUrl(item.bid);
        img.onerror = () => { img.style.visibility = 'hidden'; };

        const text = document.createElement('span');
        text.className = 'soop-search-text';
        const nick = document.createElement('strong');
        nick.textContent = item.nick;
        const bid = document.createElement('small');
        bid.textContent = `@${item.bid}`;
        text.append(nick, bid);

        btn.append(img, text);
        if (item.live) {
            const live = document.createElement('em');
            live.className = 'soop-search-live';
            live.textContent = 'LIVE';
            btn.appendChild(live);
        }
        if (registered) {
            const done = document.createElement('em');
            done.className = 'soop-search-done';
            done.textContent = '등록됨';
            btn.appendChild(done);
        }
        btn.addEventListener('click', () => selectSoopSearchItem(item));
        btn.addEventListener('mousemove', () => { if (!registered && soopSearch.active !== index) setSoopSearchActive(index); });
        box.appendChild(btn);
    });
    box.classList.add('open');
    positionSoopSearchBox();
}

function selectSoopSearchItem(item) {
    const pair = soopSearch.pair;
    if (!pair || isSoopRegistered(item.bid)) return;
    pair.nameInput.value = item.nick;
    pair.idInput.value = item.bid;
    closeSoopSearchBox();
    pair.nameInput.focus();
}

async function fetchSoopSearch(q, signal) {
    const key = q.toLowerCase();
    if (soopSearch.cache.has(key)) return soopSearch.cache.get(key);
    const res = await fetch(`/api/search-soop?q=${encodeURIComponent(q)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    const items = Array.isArray(data.items) ? data.items : [];
    soopSearch.cache.set(key, items);
    return items;
}

async function runSoopSearch(input) {
    const q = input.value.trim();
    if (!q || q.length > 40) return closeSoopSearchBox();
    const seq = ++soopSearch.seq;
    if (soopSearch.controller) soopSearch.controller.abort();
    const controller = new AbortController();
    soopSearch.controller = controller;
    if (!soopSearch.cache.has(q.toLowerCase())) showSoopSearchMessage('SOOP에서 검색 중...');
    try {
        const items = await fetchSoopSearch(q, controller.signal);
        if (seq !== soopSearch.seq || soopSearch.input !== input) return;
        if (!items.length) showSoopSearchMessage('검색 결과가 없어요. 직접 입력해도 돼요.');
        else renderSoopSearchResults(items);
    } catch (e) {
        if (e.name === 'AbortError' || seq !== soopSearch.seq) return;
        showSoopSearchMessage('검색에 실패했어요. 직접 입력해도 돼요.');
    }
}

function scheduleSoopSearch(input, delay) {
    const pair = getSoopSearchPair(input);
    if (!pair) return;
    soopSearch.input = input;
    soopSearch.pair = pair;
    clearTimeout(soopSearch.timer);
    soopSearch.timer = setTimeout(() => runSoopSearch(input), delay);
}

document.addEventListener('input', (e) => {
    if (getSoopSearchPair(e.target)) scheduleSoopSearch(e.target, 300);
});

document.addEventListener('focusin', (e) => {
    const pair = getSoopSearchPair(e.target);
    if (!pair) return;
    // 일정 관리에서 이름이 미리 채워져 열린 경우, 아직 아이디가 비어 있으면 바로 검색
    const other = e.target === pair.nameInput ? pair.idInput : pair.nameInput;
    if (e.target.value.trim() && !other.value.trim()) scheduleSoopSearch(e.target, 0);
});

document.addEventListener('focusout', (e) => {
    if (!getSoopSearchPair(e.target)) return;
    setTimeout(() => {
        if (!getSoopSearchPair(document.activeElement)) closeSoopSearchBox();
    }, 150);
});

document.addEventListener('keydown', (e) => {
    const box = soopSearch.box;
    if (!box || !box.classList.contains('open') || e.target !== soopSearch.input || e.isComposing) return;
    const items = soopSearch.items;
    if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        closeSoopSearchBox();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        let next = soopSearch.active;
        for (let n = 0; n < items.length; n++) {
            next = (next + step + items.length) % items.length;
            if (!isSoopRegistered(items[next].bid)) break;
        }
        setSoopSearchActive(next);
    } else if (e.key === 'Enter' && soopSearch.active >= 0 && items[soopSearch.active]) {
        e.preventDefault(); e.stopPropagation();
        selectSoopSearchItem(items[soopSearch.active]);
    }
}, true);

window.addEventListener('resize', positionSoopSearchBox);
window.addEventListener('scroll', positionSoopSearchBox, true);

// 이미지 주소를 직접 넣으면 그 이미지를, 비워두면 SOOP 프로필 이미지를 사용합니다.
// 주소 형식이 올바르지 않으면 null을 반환합니다.
function resolveMemberImg(soopId, imageUrl) {
    if (imageUrl) {
        try {
            const url = new URL(imageUrl);
            return /^https?:$/.test(url.protocol) ? url.href.replace(/'/g, '%27') : null;
        } catch { return null; }
    }
    return `https://stimg.sooplive.com/LOGO/${soopId.substring(0, 2).toLowerCase()}/${soopId}/${soopId}.jpg`;
}

async function addMember() {
    const name = document.getElementById('newMemberName').value.trim();
    const soopId = document.getElementById('newMemberId').value.trim();
    if (!name) return showToast('닉네임을 입력해주세요.');
    const imageUrl = document.getElementById('newMemberImgUrl')?.value.trim() || '';
    if (!soopId && !imageUrl) return showToast('SOOP 아이디나 이미지 주소를 입력해주세요.');
    if (Object.values(members).some(member => member.name.trim().toLowerCase() === name.toLowerCase())) {
        return showToast('이미 등록된 멤버입니다.');
    }

    const img = resolveMemberImg(soopId, imageUrl);
    if (!img) return showToast('이미지 주소는 http(s)://로 시작해야 합니다.');
    const data = { name, img, soopId };

    try {
        await upsertSharedMembers([data]);
        await loadMembersFromFirebase();
        document.getElementById('newMemberName').value = '';
        document.getElementById('newMemberId').value = '';
        const imageInput = document.getElementById('newMemberImgUrl');
        if (imageInput) imageInput.value = '';
        renderMemberGroupTabs();
        renderMemberList();
        showToast(`${name} 멤버가 추가되었습니다.`);
    } catch (error) { showToast(`멤버 저장 실패: ${error.message}`); }
}

function deleteMember(name) {
    const btn = document.getElementById('confirmBtn');
    document.getElementById('confirmMessage').innerText = `[${name}] 멤버를 삭제할까요?`;
    btn.onclick = async () => {
        try {
            await deleteSharedMember(name);
            delete members[name];
            renderMemberList();
            closeModal('confirmModal');
            showToast(`${name} 멤버가 삭제되었습니다.`);
        } catch (error) { console.error(error); showToast('멤버 삭제에 실패했습니다.'); }
    };
    document.getElementById('confirmModal').style.display = 'flex';
}

function ensureMemberModal() {
    const existing = document.getElementById('memberModal');
    if (existing && existing.dataset.injected === 'true') return;
    if (existing) existing.remove();

    const html = `
    <div id="memberModal" data-injected="true" style="display:none; position:fixed; inset:0; background:rgba(59,28,34,0.32); z-index:10000; justify-content:center; align-items:center; backdrop-filter:blur(4px);">
        <div class="member-manager-modal-box">
            <div class="member-manager-header">
                <h2>멤버 관리</h2>
                <button type="button" class="member-data-button" onclick="openMemberDataModal()" aria-label="멤버 데이터 내보내기 또는 불러오기" title="내보내기 / 불러오기">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M5 19.5h14"/></svg>
                    <span>다운로드</span>
                </button>
            </div>

            <div class="member-manager-layout">
                <aside class="member-group-sidebar">
                    <div id="memberGroupTabs" class="member-group-tabs"></div>
                    <button type="button" class="member-group-add-btn" onclick="openMemberGroupEditor()">+ 그룹 추가</button>
                </aside>
                <section class="member-manager-main">
                    <div id="memberManagerDefault" class="member-manager-default">
                        <input type="text" id="memberSearchInput" placeholder="🔍 멤버 검색..." oninput="filterMemberList()" class="member-manager-search">
                        <div id="memberList" class="member-manager-grid"></div>
                    </div>
                    <div id="memberGroupEditor" class="member-group-editor" hidden>
                        <div class="member-group-editor-heading">
                            <div><small>그룹 관리</small><h3 id="memberGroupEditorTitle">새 그룹 추가</h3></div>
                            <button type="button" onclick="closeMemberGroupEditor()" aria-label="닫기">×</button>
                        </div>
                        <input type="text" id="memberGroupName" class="member-manager-search" placeholder="그룹 이름">
                        <input type="text" id="memberGroupMemberSearch" class="member-manager-search" placeholder="🔍 그룹에 넣을 멤버 검색..." oninput="filterMemberGroupPicker()">
                        <div id="memberGroupMemberPicker" class="member-group-member-picker"></div>
                        <div id="memberGroupSelectedPreview" class="member-group-selected-preview"></div>
                        <div class="member-group-editor-actions">
                            <button type="button" id="memberGroupDeleteBtn" class="member-group-delete-btn" onclick="deleteMemberManagerGroup()" hidden>그룹 삭제</button>
                            <span></span>
                            <button type="button" class="member-group-cancel-btn" onclick="closeMemberGroupEditor()">취소</button>
                            <button type="button" class="member-group-save-btn" onclick="saveMemberManagerGroup()">저장</button>
                        </div>
                    </div>
                    <div class="member-manager-add-box">
                        <label>새 멤버 추가</label>
                        <div class="member-manager-add-row">
                            <input type="text" id="newMemberName" placeholder="닉네임">
                            <input type="text" id="newMemberId" placeholder="SOOP ID">
                            <input type="url" id="newMemberImgUrl" placeholder="이미지 주소 (선택)">
                            <button onclick="addMember()">추가</button>
                        </div>
                    </div>
                </section>
            </div>

            <div style="display:flex; justify-content:flex-end;">
                <button onclick="closeModal('memberModal')" style="min-width:140px; padding:12px; border:none; border-radius:30px; cursor:pointer; background:#fffdf7; color:#543c3c; border:1px solid #eec77d; font-weight:bold; font-size:15px;">닫기</button>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

function ensureMemberDataModal() {
    if (document.getElementById('memberDataModal')) return;
    const html = `
    <div id="memberDataModal" class="member-data-modal" style="display:none;" onclick="if(event.target===this) closeMemberDataModal()">
        <div class="member-data-modal-box" role="dialog" aria-modal="true" aria-labelledby="memberDataModalTitle">
            <button type="button" class="member-data-close" onclick="closeMemberDataModal()" aria-label="닫기">×</button>
            <div class="member-data-icon">⇩</div>
            <h3 id="memberDataModalTitle">멤버 데이터 관리</h3>
            <p>멤버와 그룹 정보를 JSON 파일로 보관하거나 다시 불러올 수 있어요.</p>
            <div class="member-data-actions">
                <button type="button" class="member-data-action export" onclick="exportMemberData()"><b>JSON으로 내보내기</b><span>현재 멤버·그룹을 파일로 저장</span></button>
                <button type="button" class="member-data-action import" onclick="chooseMemberDataFile()"><b>JSON 불러오기</b><span>기존 데이터에 안전하게 병합</span></button>
            </div>
            <input id="memberDataFileInput" type="file" accept="application/json,.json" hidden onchange="importMemberData(event)">
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

window.openMemberDataModal = function() {
    ensureMemberDataModal();
    document.getElementById('memberDataModal').style.display = 'flex';
};

window.closeMemberDataModal = function() {
    const modal = document.getElementById('memberDataModal');
    if (modal) modal.style.display = 'none';
};

window.exportMemberData = function() {
    const payload = {
        format: 'danz-member-data', version: 1, exportedAt: new Date().toISOString(),
        members: Object.values(members).map(({ name, img = '', soopId = '' }) => ({ name, img, soopId })).sort((a, b) => a.name.localeCompare(b.name, 'ko')),
        groups: Object.values(groups).map(group => ({ name: group.name, members: Array.isArray(group.members) ? group.members : [] })).sort((a, b) => a.name.localeCompare(b.name, 'ko'))
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const date = new Date();
    const dateText = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    link.href = url;
    link.download = `danz-members-${dateText}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    window.closeMemberDataModal();
    showToast(`멤버 ${payload.members.length}명, 그룹 ${payload.groups.length}개를 내보냈습니다.`);
};

window.chooseMemberDataFile = function() {
    const input = document.getElementById('memberDataFileInput');
    if (!input) return;
    input.value = '';
    input.click();
};

window.importMemberData = async function(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
        const parsed = JSON.parse(await file.text());
        if (!parsed || !Array.isArray(parsed.members) || !Array.isArray(parsed.groups)) throw new Error('멤버와 그룹 정보가 들어 있는 단즈 JSON 파일이 아닙니다.');
        const existingMemberNames = new Set(Object.keys(members).map(name => name.trim().toLowerCase()));
        const fileMemberNames = new Set();
        let skippedMemberCount = 0;
        const validMembers = parsed.members.map(item => {
            const name = String(item?.name || '').trim();
            if (!name) return null;
            const soopId = String(item?.soopId || '').trim();
            let img = String(item?.img || '').trim();
            if (!img && soopId) img = `https://stimg.sooplive.com/LOGO/${soopId.substring(0, 2).toLowerCase()}/${soopId}/${soopId}.jpg`;
            const normalizedName = name.toLowerCase();
            if (existingMemberNames.has(normalizedName) || fileMemberNames.has(normalizedName)) {
                skippedMemberCount += 1;
                return null;
            }
            fileMemberNames.add(normalizedName);
            return { name, type: item?.type === 'crew' ? 'crew' : 'member', img, soopId };
        }).filter(Boolean);
        const knownNames = new Set([...Object.keys(members), ...validMembers.map(member => member.name)]);
        const existingGroupNames = new Set(Object.keys(groups).map(name => name.trim().toLowerCase()));
        const fileGroupNames = new Set();
        let skippedGroupCount = 0;
        const validGroups = parsed.groups.map(item => {
            const name = String(item?.name || '').trim();
            if (!name || !Array.isArray(item.members)) return null;
            const normalizedName = name.toLowerCase();
            if (existingGroupNames.has(normalizedName) || fileGroupNames.has(normalizedName)) {
                skippedGroupCount += 1;
                return null;
            }
            fileGroupNames.add(normalizedName);
            const groupMembers = [...new Set(item.members.map(memberName => String(memberName || '').trim()).filter(memberName => knownNames.has(memberName)))];
            return { name, members: groupMembers };
        }).filter(Boolean);
        if (!validMembers.length && !validGroups.length) {
            return showToast(`모두 중복이라 추가하지 않았습니다. (멤버 ${skippedMemberCount}명, 그룹 ${skippedGroupCount}개)`);
        }
        await Promise.all([
            upsertSharedMembers(validMembers),
            ...validGroups.map(group => setDoc(doc(db, 'groups', `group_${encodeURIComponent(group.name)}`), group))
        ]);
        await Promise.all([loadMembersFromFirebase(), loadGroupsFromFirebase()]);
        renderMemberGroupTabs();
        renderMemberList();
        window.closeMemberDataModal();
        showToast(`추가: 멤버 ${validMembers.length}명 · 그룹 ${validGroups.length}개 / 중복 제외: ${skippedMemberCount + skippedGroupCount}개`);
    } catch (error) {
        console.error('멤버 데이터 불러오기 오류:', error);
        showToast(error instanceof SyntaxError ? 'JSON 파일 형식이 올바르지 않습니다.' : error.message);
    } finally {
        event.target.value = '';
    }
};

function ensureGroupModal() {
    const existing = document.getElementById('groupModal');
    if (existing && existing.dataset.injected === 'true') return;
    if (existing) existing.remove();

    const html = `
    <div id="groupModal" data-injected="true" style="display:none; position:fixed; inset:0; background:rgba(0,0,0,0.6); z-index:10001; justify-content:center; align-items:center; backdrop-filter:blur(2px);">
        <div style="background:#fff; padding:32px 40px; border-radius:30px; display:flex; flex-direction:column; gap:16px; min-width:500px; max-width:600px; width:90%; max-height:90vh; overflow-y:auto; box-shadow:0 10px 25px rgba(0,0,0,0.1);">
            <h2 style="margin:0; font-family:'TTTogether', sans-serif; color:#543c3c; font-size:25px; text-align:center;">그룹 관리</h2>

            <div id="groupList" style="margin-bottom:4px;"></div>

            <hr style="border:0; border-top:1px solid #eee; margin:0;">

            <div style="display:flex; flex-direction:column; gap:10px;">
                <label style="font-weight:bold; color:#7A5A2F;">새 그룹 추가</label>
                <input type="text" id="newGroupName" placeholder="그룹 이름 (예: 합방팀A)" style="padding:12px; border-radius:30px; border:1px solid #ddd; outline:none; font-weight:bold; box-sizing:border-box; width:100%;">
                <input type="text" id="groupMemberSearch" placeholder="🔍 멤버 검색..." oninput="filterGroupMemberPicker()" style="padding:12px; border-radius:30px; border:1px solid #ddd; outline:none; font-weight:bold; box-sizing:border-box; width:100%;">
                <div id="groupMemberPicker" style="display:flex; flex-wrap:wrap; gap:8px; max-height:180px; overflow-y:auto; padding:10px; background:#fafaf9; border:1px solid #e5e7eb; border-radius:16px;"></div>
                <div id="groupSelectedPreview" style="font-size:13px; color:#7A5A2F; font-weight:700; min-height:18px; padding:0 4px;"></div>
                <button id="groupSaveBtn" onclick="saveGroup()" style="width:100%; padding:12px; border:none; border-radius:30px; cursor:pointer; background:#ffeca2; color:white; font-weight:bold; font-size:15px;">그룹 저장</button>
                <button id="groupCancelEditBtn" onclick="cancelGroupEdit()" style="display:none; width:100%; padding:12px; border:none; border-radius:30px; cursor:pointer; background:#fffdf7; color:#543c3c; border:1px solid #eec77d; font-weight:bold; font-size:15px;">수정 취소</button>
            </div>

            <button onclick="closeModal('groupModal')" style="width:100%; padding:12px; border:none; border-radius:30px; cursor:pointer; background:#fffdf7; color:#543c3c; border:1px solid #eec77d; font-weight:bold; font-size:15px;">닫기</button>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

async function openMemberManager() { 
    if (!isAdmin) {
        showToast('관리자만 멤버를 관리할 수 있습니다.');
        return;
    }

    try {
        ensureMemberModal();
        await Promise.all([loadMembersFromFirebase(), loadGroupsFromFirebase()]);
        selectedMemberGroupName = null;
        window.closeMemberGroupEditor();
        renderMemberGroupTabs();
        renderMemberList();
        const memberModal = document.getElementById('memberModal');
        if (memberModal) {
            memberModal.style.setProperty('display', 'flex', 'important');
        } else {
            showToast('멤버 관리 모달을 찾을 수 없습니다.');
        }
    } catch (error) {
        console.error('멤버 관리자 열기 오류:', error);
        showToast('멤버 관리를 열 수 없습니다.');
    }
}

let selectedMemberGroupName = null;

function renderMemberGroupTabs() {
    const tabs = document.getElementById('memberGroupTabs');
    if (!tabs) return;
    const allActive = selectedMemberGroupName === null;
    const groupTabs = Object.values(groups)
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
        .map(group => {
            const encoded = encodeDayMgrMemberName(group.name);
            return `
                <div class="member-group-tab-row ${selectedMemberGroupName === group.name ? 'active' : ''}">
                    <button type="button" class="member-group-tab" onclick="selectMemberGroup('${encoded}')">
                        <span>${escapeDayMgrHtml(group.name)}</span><small>${(group.members || []).length}</small>
                    </button>
                    <button type="button" class="member-group-edit" title="그룹 수정" onclick="openGroupEditFromMemberManager('${encoded}')">✎</button>
                </div>`;
        }).join('');
    tabs.innerHTML = `
        <div class="member-group-tab-row ${allActive ? 'active' : ''}">
            <button type="button" class="member-group-tab" onclick="selectMemberGroup('')"><span>전체 멤버</span><small>${Object.keys(members).length}</small></button>
        </div>
        ${groupTabs || '<div class="member-group-none">등록된 그룹이 없습니다</div>'}
    `;
}

window.selectMemberGroup = function(encodedName) {
    selectedMemberGroupName = encodedName ? decodeURIComponent(encodedName) : null;
    renderMemberGroupTabs();
    renderMemberList();
};

window.openGroupEditFromMemberManager = function(encodedName) {
    const name = decodeURIComponent(encodedName);
    window.openMemberGroupEditor(name);
};

let memberEditingGroupOriginalName = null;
let memberGroupSelectedMembers = new Set();

function renderMemberGroupPicker(searchValue = '') {
    const picker = document.getElementById('memberGroupMemberPicker');
    if (!picker) return;
    const query = searchValue.trim().toLowerCase();
    const filtered = Object.values(members).filter(member => !query || member.name.toLowerCase().includes(query));
    picker.innerHTML = '';
    filtered.forEach(member => {
        const selected = memberGroupSelectedMembers.has(member.name);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `member-group-member-option${selected ? ' selected' : ''}`;
        button.innerHTML = `<img src="${escapeDayMgrHtml(member.img || '')}" alt="" onerror="this.style.visibility='hidden'"><span>${escapeDayMgrHtml(member.name)}</span><b>${selected ? '✓' : '+'}</b>`;
        button.onclick = () => {
            if (memberGroupSelectedMembers.has(member.name)) memberGroupSelectedMembers.delete(member.name);
            else memberGroupSelectedMembers.add(member.name);
            renderMemberGroupPicker(document.getElementById('memberGroupMemberSearch')?.value || '');
            updateMemberGroupSelectedPreview();
        };
        picker.appendChild(button);
    });
    if (!filtered.length) picker.innerHTML = '<div class="member-group-picker-empty">검색 결과가 없습니다</div>';
}

function updateMemberGroupSelectedPreview() {
    const preview = document.getElementById('memberGroupSelectedPreview');
    if (preview) preview.textContent = memberGroupSelectedMembers.size
        ? `선택 ${memberGroupSelectedMembers.size}명 · ${[...memberGroupSelectedMembers].join(', ')}`
        : '그룹에 포함할 멤버를 선택해주세요.';
}

window.filterMemberGroupPicker = function() {
    renderMemberGroupPicker(document.getElementById('memberGroupMemberSearch')?.value || '');
};

window.openMemberGroupEditor = function(name = '') {
    const group = name ? groups[name] : null;
    memberEditingGroupOriginalName = group ? group.name : null;
    memberGroupSelectedMembers = new Set(group?.members || []);
    const defaultView = document.getElementById('memberManagerDefault');
    const editor = document.getElementById('memberGroupEditor');
    if (defaultView) defaultView.hidden = true;
    if (editor) editor.hidden = false;
    document.getElementById('memberGroupEditorTitle').textContent = group ? `${group.name} 수정` : '새 그룹 추가';
    document.getElementById('memberGroupName').value = group?.name || '';
    document.getElementById('memberGroupMemberSearch').value = '';
    document.getElementById('memberGroupDeleteBtn').hidden = !group;
    renderMemberGroupPicker('');
    updateMemberGroupSelectedPreview();
    document.getElementById('memberGroupName')?.focus();
};

window.closeMemberGroupEditor = function() {
    const defaultView = document.getElementById('memberManagerDefault');
    const editor = document.getElementById('memberGroupEditor');
    if (editor) editor.hidden = true;
    if (defaultView) defaultView.hidden = false;
    memberEditingGroupOriginalName = null;
    memberGroupSelectedMembers.clear();
};

window.saveMemberManagerGroup = async function() {
    const name = document.getElementById('memberGroupName')?.value.trim() || '';
    if (!name) return showToast('그룹 이름을 입력해주세요.');
    if (name.includes(',')) return showToast('그룹 이름에는 쉼표를 사용할 수 없습니다.');
    if (!memberGroupSelectedMembers.size) return showToast('멤버를 1명 이상 선택해주세요.');
    if (groups[name] && name !== memberEditingGroupOriginalName) return showToast('이미 등록된 그룹 이름입니다.');
    const originalName = memberEditingGroupOriginalName;
    try {
        if (originalName && originalName !== name) {
            await deleteDoc(doc(db, 'groups', `group_${encodeURIComponent(originalName)}`));
        }
        await setDoc(doc(db, 'groups', `group_${encodeURIComponent(name)}`), { name, members: [...memberGroupSelectedMembers] });
        await loadGroupsFromFirebase();
        if (selectedMemberGroupName === originalName) selectedMemberGroupName = name;
        renderMemberGroupTabs();
        renderMemberList();
        window.closeMemberGroupEditor();
        showToast(originalName ? `그룹 "${name}" 이(가) 수정되었습니다.` : `그룹 "${name}" 이(가) 추가되었습니다.`);
    } catch (error) {
        console.error(error);
        showToast(`그룹 저장 실패: ${error.message}`);
    }
};

window.deleteMemberManagerGroup = async function() {
    const name = memberEditingGroupOriginalName;
    if (!name || !confirm(`[${name}] 그룹을 삭제할까요?`)) return;
    try {
        await deleteDoc(doc(db, 'groups', `group_${encodeURIComponent(name)}`));
        delete groups[name];
        if (selectedMemberGroupName === name) selectedMemberGroupName = null;
        renderMemberGroupTabs();
        renderMemberList();
        window.closeMemberGroupEditor();
        showToast(`그룹 "${name}" 이(가) 삭제되었습니다.`);
    } catch (error) {
        console.error(error);
        showToast('그룹 삭제에 실패했습니다.');
    }
};

function renderMemberList() {
    const list = document.getElementById('memberList');
    if (!list) return;
    const searchVal = (document.getElementById('memberSearchInput')?.value || '').trim().toLowerCase();
    list.innerHTML = '';
    const groupMemberNames = selectedMemberGroupName && groups[selectedMemberGroupName]
        ? new Set(groups[selectedMemberGroupName].members || [])
        : null;
    const filtered = Object.values(members).filter(m =>
        (!groupMemberNames || groupMemberNames.has(m.name)) &&
        (!searchVal || m.name.toLowerCase().includes(searchVal))
    );
    
    filtered.forEach(m => {
        const item = document.createElement('div');
        item.className = 'member-manager-card';
        item.style.cssText = 'position: relative; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px; background: #f8fafc; border-radius: 20px; border: 1px solid #e2e8f0; text-align: center;';
        
        item.innerHTML = `
            <img src="${m.img}" style="width: 60px; height: 60px; border-radius: 50%; object-fit: cover; background: #EEE;" onerror="this.src='https://placehold.co/100x100?text=?'">
            <div style="font-weight:800; color:#7A5A2F; font-size: 13px; overflow: hidden; text-overflow: ellipsis; width: 100%;">${m.name}</div>
        `;
        
        const delBtn = document.createElement('button');
        delBtn.className = 'member-manager-delete';
        delBtn.innerText = '✕';
        // z-index: 10을 추가해서 버튼이 무조건 제일 위에 오도록 확실히 고정
        delBtn.style.cssText = 'position: absolute; top: 6px; right: 6px; width: 22px; height: 22px; background: #fee2e2; color: #ef4444; border: none; border-radius: 50%; font-size: 12px; font-weight: 900; cursor: pointer; display: flex; justify-content: center; align-items: center; padding: 0; transition: 0.2s; z-index: 10;';
        
        delBtn.onmouseover = () => delBtn.style.background = '#fca5a5';
        delBtn.onmouseout = () => delBtn.style.background = '#fee2e2';
        
        // 커스텀 모달 대신 브라우저 기본 알림창으로 바로 삭제 처리
        delBtn.onclick = async (e) => {
            e.stopPropagation(); // 뒤에 있는 요소가 같이 클릭되는 걸 방지
            
            if (confirm(`[${m.name}] 멤버를 정말 삭제하시겠습니까?`)) {
                try {
                    await deleteSharedMember(m.name);
                    delete members[m.name];
                    
                    // 삭제 후 화면 즉시 새로고침
                    renderMemberGroupTabs();
                    renderMemberList(); 
                    showToast(`${m.name} 멤버가 삭제되었습니다.`);
                } catch (error) {
                    console.error("멤버 삭제 오류:", error);
                    showToast('멤버 삭제에 실패했습니다.');
                }
            }
        };
        
        item.appendChild(delBtn);
        list.appendChild(item);
    });
    
    if (list.children.length === 0) {
        list.innerHTML = `<div style="grid-column:1/-1; text-align:center; color:#aaa; padding:16px; font-size:13px;">${searchVal ? '검색 결과가 없습니다' : (selectedMemberGroupName ? '이 그룹에 등록된 멤버가 없습니다' : '등록된 멤버가 없습니다')}</div>`;
    }
}

window.filterMemberList = function() { renderMemberList(); };

function showToast(msg) {
    const toast = document.getElementById('toastMessage');
    if(!toast) return;
    toast.innerText = msg; toast.style.display = 'block';
    clearTimeout(showToast.timeout);
    showToast.timeout = setTimeout(() => { toast.style.display = 'none'; }, 2500);
}

function closeModal(id) { 
    if (id === 'dayManagerModal') {
        closeAllDayMgrTypeDropdowns();
    }
    const el = document.getElementById(id);
    if(el) {
        el.style.removeProperty('display');
        el.style.display = 'none'; 
    }
}

function parseTimeStr(timeStr) {
    if (!timeStr) return { ampm: '오후', hour: '', min: '' };
    const [h24, m] = timeStr.split(':').map(n => parseInt(n) || 0);
    const ampm = h24 >= 12 ? '오후' : '오전';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return { ampm, hour: h12, min: m };
}

// 시간이 없는 일정은 현재 자리를 그대로 유지하고, 시간이 입력된 일정이
// 차지하고 있는 자리들끼리만 빠른 시간순으로 재배치합니다.
function sortTimedItemsKeepingUntimedPositions(items) {
    const timedItems = items
        .map((item, originalIndex) => {
            const hasTime = item.hour !== '' || item.min !== '';
            if (!hasTime) return null;

            let hour = parseInt(item.hour, 10) || 0;
            const minute = parseInt(item.min, 10) || 0;
            if (item.ampm === '오후' && hour < 12) hour += 12;
            if (item.ampm === '오전' && hour === 12) hour = 0;

            return { item, originalIndex, minutes: hour * 60 + minute };
        })
        .filter(Boolean)
        .sort((a, b) => a.minutes - b.minutes || a.originalIndex - b.originalIndex)
        .map(entry => entry.item);

    let timedIndex = 0;
    return items.map(item => {
        const hasTime = item.hour !== '' || item.min !== '';
        return hasTime ? timedItems[timedIndex++] : item;
    });
}

window.setMgrAmPm = function(btn, type) {
    const parent = btn.parentElement;
    parent.querySelectorAll('.mgr-ampm-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
};

function formatTime12h(timeStr) {
    if (!timeStr) return '';
    const [h, m] = timeStr.split(':').map(Number);
    return `${h >= 12 ? '오후' : '오전'} ${h % 12 || 12}:${m.toString().padStart(2, '0')}`;
}

async function loadMembersFromFirebase() {
    members = {};
    const rows = await loadSharedMembers();
    rows.forEach(data => {
        if (!data || !data.name) return;
        let soopId = data.soop_id || '';
        if (!soopId && data.img?.includes('stimg.sooplive.com/LOGO/')) {
            // img URL 구조: https://stimg.sooplive.com/LOGO/앞2자/아이디/아이디.jpg
            const parts = data.img.split('/');
            if (parts.length >= 6) soopId = parts[5];
        }
        members[data.name] = { name: data.name, img: data.img || `https://placehold.co/100x100/FFD54F/ffffff?text=${encodeURIComponent(data.name[0] || '')}`, soopId };
    });
}

// 멤버 문자열에서 그룹명을 실제 멤버 이름들로 확장하는 헬퍼
function expandMembersWithGroups(membersStr) {
    if (!membersStr) return [];
    const result = [];
    const seen = new Set();
    membersStr.split(',').forEach(nameRaw => {
        const name = nameRaw.trim();
        if (!name) return;
        if (groups[name]) {
            (groups[name].members || []).forEach(mName => {
                if (!seen.has(mName)) { seen.add(mName); result.push(mName); }
            });
        } else {
            if (!seen.has(name)) { seen.add(name); result.push(name); }
        }
    });
    return result;
}

// =========================================
// 👥 팀 (일정별 팀 구성) 공통 헬퍼
// =========================================
// 아이콘을 추가하려면 TEAM_ICON_KEYS / TEAM_ICON_LABELS / teamIconSvg() 세 곳에만 항목을 더하면 됩니다.
const TEAM_ICON_KEYS = ['shield', 'sword', 'plus'];
const TEAM_ICON_LABELS = { shield: '방패', sword: '검', plus: '플러스', '': '없음' };

function teamIconSvg(key, size = 18) {
    const attrs = `viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;display:block;"`;
    switch (key) {
        case 'shield':
            return `<svg ${attrs} stroke="#3B82F6"><path d="M12 3 4.5 6v5.5c0 4.6 3.1 7.9 7.5 9.5 4.4-1.6 7.5-4.9 7.5-9.5V6L12 3z" fill="#DBEAFE"></path></svg>`;
        case 'sword':
            return `<svg ${attrs} stroke="#EF4444"><path d="M14.5 4H20v5.5L11 18.5 5.5 13z"></path><path d="M4 15l5 5"></path><path d="M4 20l-1.5 1.5"></path></svg>`;
        case 'plus':
            return `<svg ${attrs} stroke="#22C55E"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>`;
        default: // '없음' - 점선 원
            return `<svg ${attrs} stroke="#C0B7A9"><circle cx="12" cy="12" r="8.5" stroke-width="2" stroke-dasharray="3 3.4"></circle></svg>`;
    }
}

function uniqueNames(list) {
    return [...new Set((list || []).map(name => String(name).trim()).filter(Boolean))];
}

// 저장된 teams 값을 [{ name, icon, members: [] }] 형태로 정리합니다. (정의되지 않은 icon은 '')
function normalizeEventTeams(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter(team => team && typeof team === 'object')
        .map(team => ({
            name: String(team.name ?? '').trim(),
            icon: TEAM_ICON_KEYS.includes(team.icon) ? team.icon : '',
            members: uniqueNames(Array.isArray(team.members) ? team.members : String(team.members || '').split(','))
        }));
}

// 모든 팀의 멤버를 합친 목록 (기존 members 쉼표 문자열 호환용)
function flattenTeamMembers(teams) {
    return uniqueNames((teams || []).flatMap(team => team.members || []));
}

function buildProfileCardHtml(name, variant) {
    const m = members[name] || { name, img: `https://placehold.co/100x100?text=${encodeURIComponent(name[0] || '')}` };
    const safeName = escapeDayMgrHtml(m.name);
    const safeImg = escapeDayMgrHtml(m.img);
    if (variant === 'modal') {
        return `<div class="profile-card"><img src="${safeImg}" class="profile-img" onerror="this.src='https://placehold.co/100x100?text=?'"><div class="profile-name">${safeName}</div></div>`;
    }
    const stationUrl = m.soopId ? `https://www.sooplive.com/station/${encodeURIComponent(m.soopId)}` : null;
    const imgTag = `<img src="${safeImg}" class="profile-img" style="width: 80px; height: 80px;${stationUrl ? ' cursor:pointer;' : ''}" onerror="this.src='https://placehold.co/100x100?text=?'">`;
    return `
        <div class="profile-card" style="display: flex; flex-direction: column; align-items: center; width: 90px; gap: 8px;">
            ${stationUrl ? `<a href="${escapeDayMgrHtml(stationUrl)}" target="_blank" rel="noopener noreferrer" style="display:block; border-radius:50%; line-height:0;">${imgTag}</a>` : imgTag}
            <div class="profile-name" style="font-size: 16px;">${safeName}</div>
        </div>`;
}

// 일정 상세(variant 'modal') / 날짜별 상세 카드(variant 'day') 공용 프로필 렌더링.
// teams가 있으면 팀별로 묶어서, 없으면 예전처럼 members만 그대로 보여줍니다.
function buildEventProfilesHtml(ev, variant = 'day') {
    const renderCards = (names) => names.map(name => buildProfileCardHtml(name, variant)).join('');
    const teams = normalizeEventTeams(ev && ev.teams).filter(team => team.name || team.icon || team.members.length);

    if (teams.length) {
        const blocks = teams.map(team => {
            const names = expandMembersWithGroups(team.members.join(','));
            const pill = (team.name || team.icon)
                ? `<div class="info-team-pill">${team.icon ? teamIconSvg(team.icon, 18) : ''}${team.name ? `<span>${escapeDayMgrHtml(team.name)}</span>` : ''}</div>`
                : '';
            const cards = names.length ? `<div class="info-team-cards info-team-cards--${variant}">${renderCards(names)}</div>` : '';
            return `<div class="info-team">${pill}${cards}</div>`;
        });
        return `<div class="info-team-list">${blocks.join('<div class="info-team-divider"></div>')}</div>`;
    }

    const names = ev && ev.members ? expandMembersWithGroups(ev.members) : [];
    return renderCards(names);
}

async function loadGroupsFromFirebase() {
    groups = {};
    try {
        const snapshot = await getDocs(collection(db, 'groups'));
        snapshot.forEach(docSnap => {
            const data = docSnap.data();
            if (data && data.name) groups[data.name] = { ...data, docId: docSnap.id };
        });
    } catch(e) { console.log('그룹 로드 실패:', e); }
}

window.openGroupModal = function() {
    ensureGroupModal();
    resetGroupForm();
    renderGroupList();
    document.getElementById('groupModal').style.display = 'flex';
};

function renderGroupList() {
    const container = document.getElementById('groupList');
    if (!container) return;
    const groupArr = Object.values(groups);
    if (groupArr.length === 0) {
        container.innerHTML = '<div style="color:#aaa; font-size:13px; text-align:center; padding:8px;">등록된 그룹이 없습니다</div>';
        return;
    }
    container.innerHTML = '';
    groupArr.forEach(g => {
        const div = document.createElement('div');
        div.style.cssText = 'display:flex; align-items:center; gap:8px; padding:10px 12px; background:#fafaf9; border-radius:10px; margin-bottom:8px; border:1px solid #e5e7eb;';
        div.innerHTML = `
            <span style="font-weight:900; color:#7A5A2F; flex:1; min-width:0;">${g.name}</span>
            <span style="font-size:12px; color:#888; flex:2; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${(g.members||[]).join(', ')}</span>
            <button onclick="editGroup('${g.name}')" style="background:#ffeca2; border:none; color:white; font-size:12px; font-weight:900; padding:4px 10px; border-radius:7px; cursor:pointer; white-space:nowrap; flex-shrink:0;">수정</button>
            <button onclick="deleteGroup('${g.name}')" style="background:transparent; border:none; color:#e57373; font-size:18px; cursor:pointer; font-weight:900; line-height:1; padding:2px 4px; flex-shrink:0;">✕</button>
        `;
        container.appendChild(div);
    });
}

let editingGroupOriginalName = null;
let groupSelectedMembers = new Set();

function renderGroupMemberPicker(searchVal) {
    const picker = document.getElementById('groupMemberPicker');
    if (!picker) return;
    picker.innerHTML = '';
    const sv = (searchVal || '').toLowerCase();
    const allMembers = Object.values(members).filter(m => !sv || m.name.toLowerCase().includes(sv));
    if (allMembers.length === 0) {
        picker.innerHTML = '<div style="color:#aaa; font-size:13px;">검색 결과 없음</div>';
        return;
    }
    allMembers.forEach(m => {
        const isChecked = groupSelectedMembers.has(m.name);
        const label = document.createElement('label');
        label.style.cssText = `display:flex; flex-direction:column; align-items:center; gap:4px; cursor:pointer; padding:6px 8px; border-radius:10px; border:1.5px solid ${isChecked ? '#FDE047' : '#e5e7eb'}; background:${isChecked ? '#FFF9C4' : '#fff'}; transition:all 0.15s; min-width:64px;`;
        label.innerHTML = `
            <input type="checkbox" value="${m.name}" style="display:none;" ${isChecked ? 'checked' : ''}>
            <img src="${m.img}" style="width:40px; height:40px; border-radius:50%; object-fit:cover;" onerror="this.src='https://placehold.co/100x100?text=?'">
            <span style="font-size:11px; font-weight:800; color:#4E4942; text-align:center; word-break:break-all;">${m.name}</span>
        `;
        const cb = label.querySelector('input');
        cb.addEventListener('change', () => {
            if (cb.checked) {
                groupSelectedMembers.add(m.name);
                label.style.background = '#FFF9C4';
                label.style.borderColor = '#FDE047';
            } else {
                groupSelectedMembers.delete(m.name);
                label.style.background = '#fff';
                label.style.borderColor = '#e5e7eb';
            }
            updateGroupSelectedPreview();
        });
        picker.appendChild(label);
    });
}

window.filterGroupMemberPicker = function() {
    const sv = document.getElementById('groupMemberSearch').value;
    renderGroupMemberPicker(sv);
};

window.updateGroupSelectedPreview = function() {
    const preview = document.getElementById('groupSelectedPreview');
    if (preview) preview.textContent = groupSelectedMembers.size > 0 ? `선택: ${[...groupSelectedMembers].join(', ')}` : '';
};

function resetGroupForm() {
    groupSelectedMembers.clear();
    editingGroupOriginalName = null;
    const nameEl = document.getElementById('newGroupName');
    const searchEl = document.getElementById('groupMemberSearch');
    const saveBtn = document.getElementById('groupSaveBtn');
    const cancelBtn = document.getElementById('groupCancelEditBtn');
    if (nameEl) nameEl.value = '';
    if (searchEl) searchEl.value = '';
    if (saveBtn) saveBtn.textContent = '그룹 저장';
    if (cancelBtn) cancelBtn.style.display = 'none';
    renderGroupMemberPicker('');
    updateGroupSelectedPreview();
}

window.saveGroup = async function() {
    const name = document.getElementById('newGroupName').value.trim();
    if (!name) return showToast('그룹 이름을 입력해주세요.');
    if (groupSelectedMembers.size === 0) return showToast('멤버를 1명 이상 선택해주세요.');
    const selectedMembers = [...groupSelectedMembers];
    const data = { name, members: selectedMembers };
    try {
        if (editingGroupOriginalName !== null && editingGroupOriginalName !== name) {
            await deleteDoc(doc(db, 'groups', `group_${encodeURIComponent(editingGroupOriginalName)}`));
        }
        const id = `group_${encodeURIComponent(name)}`;
        await setDoc(doc(db, 'groups', id), data);
        await loadGroupsFromFirebase();
        if (editingGroupOriginalName && selectedMemberGroupName === editingGroupOriginalName) selectedMemberGroupName = name;
        renderGroupList();
        renderMemberGroupTabs();
        const msg = editingGroupOriginalName !== null ? `그룹 "${name}" 이(가) 수정되었습니다.` : `그룹 "${name}" 이(가) 저장되었습니다.`;
        resetGroupForm();
        showToast(msg);
    } catch(e) { showToast('저장 실패: ' + e.message); }
};

window.editGroup = function(name) {
    const g = groups[name];
    if (!g) return;
    editingGroupOriginalName = name;
    document.getElementById('newGroupName').value = g.name;
    document.getElementById('groupMemberSearch').value = '';
    groupSelectedMembers = new Set(g.members || []);
    renderGroupMemberPicker('');
    updateGroupSelectedPreview();
    const saveBtn = document.getElementById('groupSaveBtn');
    const cancelBtn = document.getElementById('groupCancelEditBtn');
    if (saveBtn) saveBtn.textContent = '수정 저장';
    if (cancelBtn) cancelBtn.style.display = 'block';
    document.getElementById('newGroupName').scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('newGroupName').focus();
};

window.cancelGroupEdit = function() { resetGroupForm(); };

window.deleteGroup = function(name) {
    const btn = document.getElementById('confirmBtn');
    document.getElementById('confirmMessage').innerText = `[${name}] 그룹을 삭제할까요?`;
    btn.onclick = async () => {
        try {
            await deleteDoc(doc(db, 'groups', `group_${encodeURIComponent(name)}`));
            delete groups[name];
            renderGroupList();
            if (selectedMemberGroupName === name) selectedMemberGroupName = null;
            renderMemberGroupTabs();
            renderMemberList();
            closeModal('confirmModal');
            showToast(`그룹 "${name}" 이(가) 삭제되었습니다.`);
        } catch(e) { showToast('삭제 실패'); }
    };
    document.getElementById('confirmModal').style.display = 'flex';
};

document.addEventListener('click', function(e) {
    const searchPanel = document.getElementById('scheduleSearchPanel');
    const searchBtn = document.getElementById('searchOpenBtn');
    const typeMenu = document.getElementById('searchTypeDropdownMenu');
    const typeBtn = document.getElementById('searchTypeDropdownBtn');
    const sortMenu = document.getElementById('searchSortDropdownMenu');
    const sortBtn = document.getElementById('searchSortDropdownBtn');
    if (typeMenu && !typeMenu.classList.contains('hidden')
        && !typeMenu.contains(e.target) && e.target !== typeBtn && !typeBtn?.contains(e.target)) {
        closeSearchTypeDropdown();
    }
    if (openDayMgrTypeMenuEl && !openDayMgrTypeMenuEl.contains(e.target)) {
        const openBtn = openDayMgrTypeIdx !== null ? document.getElementById(`dayMgrTypeBtn_${openDayMgrTypeIdx}`) : null;
        if (!openBtn || (e.target !== openBtn && !openBtn.contains(e.target))) {
            closeAllDayMgrTypeDropdowns();
        }
    }
    if (sortMenu && !sortMenu.classList.contains('hidden')
        && !sortMenu.contains(e.target) && e.target !== sortBtn && !sortBtn?.contains(e.target)) {
        closeSearchSortDropdown();
    }
    if (searchPanel && searchPanel.classList.contains('open')
        && !searchPanel.contains(e.target) && e.target !== searchBtn && !searchBtn?.contains(e.target)
        && !typeMenu?.contains(e.target) && !sortMenu?.contains(e.target)) {
        
        // 팝업 모달창(일정 상세, 관리자 메뉴 등) 내부를 클릭했을 때는 검색창을 닫지 않음
        if (e.target.closest('.modal') || e.target.closest('[id$="Modal"]')) {
            return;
        }
        
        closeSearchPanel();
    }
});

/* =========================================
   일정 검색 (돋보기 버튼 + 유형별 필터)
   ========================================= */
const DEFAULT_SCHEDULE_EVENT_TYPES = [
    { key: '개인방송', color: '#ffcfa8', text: '#ffeca2' },
    { key: '합방', color: '#ffe6f0', text: '#8c1b4f' },
    { key: '컨텐츠', color: '#f3bad1', text: '#8f2158' },
    { key: '개인컨텐츠', color: '#ffe89c', text: '#704318' },
    { key: '휴방', color: '#e2e2e2', text: '#7c7c7c' },
    { key: '같이보기', color: '#d4eaff', text: '#223c74' },
    { key: 'LCK', color: '#c8e6b0', text: '#355f13' },
    { key: '게임', color: '#e3d6f7', text: '#5c3a91' },
    { key: '구독플러스', color: '#c8f0e0', text: '#0f6b52' },
    { key: '미확정', color: '#f0ead9', text: '#9c8a63' },
];
let SEARCH_EVENT_TYPES = DEFAULT_SCHEDULE_EVENT_TYPES.map(type => ({ ...type }));
const SCHEDULE_TYPES_DOC = doc(db, 'settings', 'schedule_types');

function scheduleTypeTextColor() {
    return '#543c3c';
}

function scheduleTypeCssName(type) {
    return `type-${String(type || '개인방송').replace(/\s+/g, '')}`;
}

function applyScheduleTypeStyles() {
    let style = document.getElementById('dynamicScheduleTypeStyles');
    if (!style) {
        style = document.createElement('style');
        style.id = 'dynamicScheduleTypeStyles';
        document.head.appendChild(style);
    }
    style.textContent = SEARCH_EVENT_TYPES.map(type => {
        const selector = `.${CSS.escape(scheduleTypeCssName(type.key))}`;
        const eventSelector = `.event-tag${selector}, .week-row.today-row .event-tag${selector}`;
        return `${selector}{background-color:${type.color}!important;color:#543c3c!important;}` +
            `${eventSelector}{background-color:${type.color}!important;color:#543c3c!important;}` +
            `.summary-item${selector}::before{background-color:${type.color}!important;}`;
    }).join('\n');
}

async function loadScheduleTypes() {
    try {
        const snap = await getDoc(SCHEDULE_TYPES_DOC);
        const saved = snap.exists() ? snap.data().list : null;
        if (Array.isArray(saved) && saved.length) {
            SEARCH_EVENT_TYPES = saved
                .filter(type => type && typeof type.key === 'string' && /^#[0-9a-f]{6}$/i.test(type.color || ''))
                .map(type => ({
                    key: type.key.trim(),
                    color: type.color,
                    text: '#543c3c'
                }))
                .filter(type => type.key);
        }
    } catch (error) {
        console.warn('일정 유형 설정을 불러오지 못해 기본값을 사용합니다.', error);
    }
    applyScheduleTypeStyles();
}

function getEditableScheduleTypes() {
    return SEARCH_EVENT_TYPES.filter(type => type.key !== '미확정');
}
let activeSearchTypes = new Set();
let searchAllEventsCache = null;
let searchTypeFiltersBuilt = false;

const SEARCH_SORT_OPTIONS = [
    { key: 'latest', label: '최신순' },
    { key: 'oldest', label: '오래된순' },
    { key: 'alpha', label: '가나다순' },
];
let currentSearchSort = 'latest';
let searchSortOptionsBuilt = false;

function updateSearchSortDropdownLabel() {
    const label = document.getElementById('searchSortDropdownLabel');
    const option = SEARCH_SORT_OPTIONS.find(o => o.key === currentSearchSort);
    if (label && option) label.innerText = option.label;
}

function buildSearchSortOptions() {
    if (searchSortOptionsBuilt) return;
    const menu = document.getElementById('searchSortDropdownMenu');
    if (!menu) return;
    menu.innerHTML = '';

    SEARCH_SORT_OPTIONS.forEach(o => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'search-type-option' + (o.key === currentSearchSort ? ' active' : '');
        option.innerHTML = `
            <span class="search-type-option-label">${o.label}</span>
            <span class="search-type-option-check">✓</span>
        `;
        option.onclick = () => {
            currentSearchSort = o.key;
            menu.querySelectorAll('.search-type-option').forEach(el => el.classList.remove('active'));
            option.classList.add('active');
            updateSearchSortDropdownLabel();
            performSearch();
            closeSearchSortDropdown();
        };
        menu.appendChild(option);
    });

    searchSortOptionsBuilt = true;
}

function positionSearchSortDropdownMenu() {
    const menu = document.getElementById('searchSortDropdownMenu');
    const btn = document.getElementById('searchSortDropdownBtn');
    const anchor = document.querySelector('.calendar-top');
    if (!menu || !btn || !anchor) return;
    const btnRect = btn.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    let left = btnRect.left - anchorRect.left;
    const top = btnRect.bottom - anchorRect.top + 8;
    const maxLeft = anchor.clientWidth - Math.max(menu.offsetWidth, 140) - 4;
    if (left > maxLeft) left = Math.max(4, maxLeft);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    menu.style.minWidth = Math.max(btnRect.width, 140) + 'px';
}

window.toggleSearchSortDropdown = function(e) {
    e && e.stopPropagation();
    const menu = document.getElementById('searchSortDropdownMenu');
    const btn = document.getElementById('searchSortDropdownBtn');
    if (!menu || !btn) return;
    closeSearchTypeDropdown();
    const willOpen = menu.classList.contains('hidden');
    if (willOpen) {
        buildSearchSortOptions();
        positionSearchSortDropdownMenu();
        menu.classList.remove('hidden');
        btn.classList.add('menu-open');
    } else {
        closeSearchSortDropdown();
    }
};

function closeSearchSortDropdown() {
    const menu = document.getElementById('searchSortDropdownMenu');
    const btn = document.getElementById('searchSortDropdownBtn');
    menu?.classList.add('hidden');
    btn?.classList.remove('menu-open');
}


function updateSearchTypeDropdownLabel() {
    const btn = document.getElementById('searchTypeDropdownBtn');
    const label = document.getElementById('searchTypeDropdownLabel');
    if (!btn || !label) return;
    if (activeSearchTypes.size === 0) {
        label.innerText = '전체 유형';
        btn.classList.remove('active');
    } else if (activeSearchTypes.size === 1) {
        label.innerText = [...activeSearchTypes][0];
        btn.classList.add('active');
    } else {
        label.innerText = `${activeSearchTypes.size}개 유형`;
        btn.classList.add('active');
    }
}

function buildSearchTypeFilters() {
    if (searchTypeFiltersBuilt) return;
    const menu = document.getElementById('searchTypeDropdownMenu');
    if (!menu) return;
    menu.innerHTML = '';

    const resetOption = document.createElement('button');
    resetOption.type = 'button';
    resetOption.className = 'search-type-option reset-option active';
    resetOption.innerHTML = `<span class="search-type-option-label">전체 유형</span><span class="search-type-option-check">✓</span>`;
    resetOption.onclick = () => {
        activeSearchTypes.clear();
        menu.querySelectorAll('.search-type-option').forEach(o => o.classList.remove('active'));
        resetOption.classList.add('active');
        updateSearchTypeDropdownLabel();
        performSearch();
        closeSearchTypeDropdown();
    };
    menu.appendChild(resetOption);

    SEARCH_EVENT_TYPES.forEach(t => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'search-type-option';
        option.innerHTML = `
            <span class="search-type-option-dot" style="background:${t.color};"></span>
            <span class="search-type-option-label">${t.key}</span>
            <span class="search-type-option-check">✓</span>
        `;
        option.onclick = () => {
            const alreadyActive = activeSearchTypes.has(t.key);
            activeSearchTypes.clear();
            menu.querySelectorAll('.search-type-option').forEach(o => o.classList.remove('active'));
            if (!alreadyActive) {
                activeSearchTypes.add(t.key);
                option.classList.add('active');
            }
            resetOption.classList.toggle('active', activeSearchTypes.size === 0);
            updateSearchTypeDropdownLabel();
            performSearch();
            closeSearchTypeDropdown();
        };
        menu.appendChild(option);
    });

    searchTypeFiltersBuilt = true;
}

function positionSearchTypeDropdownMenu() {
    const menu = document.getElementById('searchTypeDropdownMenu');
    const btn = document.getElementById('searchTypeDropdownBtn');
    const anchor = document.querySelector('.calendar-top');
    if (!menu || !btn || !anchor) return;
    const btnRect = btn.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    let left = btnRect.left - anchorRect.left;
    const top = btnRect.bottom - anchorRect.top + 8;
    const maxLeft = anchor.clientWidth - Math.max(menu.offsetWidth, 168) - 4;
    if (left > maxLeft) left = Math.max(4, maxLeft);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    menu.style.minWidth = Math.max(btnRect.width, 168) + 'px';
}

window.toggleSearchTypeDropdown = function(e) {
    e && e.stopPropagation();
    const menu = document.getElementById('searchTypeDropdownMenu');
    const btn = document.getElementById('searchTypeDropdownBtn');
    if (!menu || !btn) return;
    closeSearchSortDropdown();
    const willOpen = menu.classList.contains('hidden');
    if (willOpen) {
        positionSearchTypeDropdownMenu();
        menu.classList.remove('hidden');
        btn.classList.add('menu-open');
    } else {
        closeSearchTypeDropdown();
    }
};

function closeSearchTypeDropdown() {
    const menu = document.getElementById('searchTypeDropdownMenu');
    const btn = document.getElementById('searchTypeDropdownBtn');
    menu?.classList.add('hidden');
    btn?.classList.remove('menu-open');
}

function showSearchGallery() {
    const grid = document.getElementById('calendarGrid');
    const gallery = document.getElementById('calendarGalleryGrid');
    if (grid) grid.style.display = 'none';
    if (gallery) gallery.style.display = 'grid';
}

function restoreCalendarView() {
    const grid = document.getElementById('calendarGrid');
    const gallery = document.getElementById('calendarGalleryGrid');
    if (gallery) { gallery.style.display = 'none'; gallery.innerHTML = ''; gallery.style.minHeight = ''; }
    if (grid) grid.style.display = '';
}

function isSearchActive() {
    const keyword = (document.getElementById('scheduleSearchInput')?.value || '').trim();
    return !!keyword || activeSearchTypes.size > 0;
}

let currentSearchLimit = 0;
let currentSearchCols = 1;
let currentSearchItems = [];

async function invalidateSearchEventsCache(reloadIfActive = false) {
    searchAllEventsCache = null;
    currentSearchItems = [];

    try {
        localStorage.removeItem('htvvi_search_all_events_cache');
    } catch (e) {
        console.warn('검색 일정 캐시를 삭제하지 못했습니다.', e);
    }

    // 검색 중인 화면에는 수정/삭제 결과를 바로 반영합니다.
    const isSearchPanelOpen = document.getElementById('scheduleSearchPanel')?.classList.contains('open');
    if (reloadIfActive && isSearchPanelOpen && isSearchActive()) {
        await loadAllEventsForSearch();
    }
}

window.loadMoreSearchResults = function() {
    currentSearchLimit += currentSearchCols * 4;
    renderSearchResultsGallery(currentSearchItems);
};

function renderSearchResultsGallery(results) {
    const gallery = document.getElementById('calendarGalleryGrid');
    if (!gallery) return;

    gallery.style.minHeight = '0px';
    gallery.style.position = 'relative'; // 결과 없음 메시지 절대 위치 지정을 위해 추가
    gallery.innerHTML = '';

    const displayResults = results.slice(0, currentSearchLimit);

    displayResults.forEach(ev => {
        const dateId = ev.startDate || ev.dateId || '';
        const parts = dateId.split('-');
        const dateLabel = parts.length === 3 ? `${parts[0]}.${('0' + parts[1]).slice(-2)}.${('0' + parts[2]).slice(-2)}` : '';
        const typeInfo = SEARCH_EVENT_TYPES.find(t => t.key === ev.type);
        const thumb = ev.imageUrl || ev.gameImage || '';
        const membersText = ev.members ? expandMembersWithGroups(ev.members).join(', ') : '';

        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'gallery-card';
        card.innerHTML = `
            <div class="gallery-card-thumb" style="${thumb ? '' : `background:${typeInfo?.color || '#F1ECE0'};`}">
                ${thumb
                    ? `<img src="${thumb}" alt="${ev.title}" loading="lazy" onerror="this.parentElement.style.background='${typeInfo?.color || '#F1ECE0'}'; this.remove();">`
                    : `<span class="gallery-card-thumb-fallback" style="color:${typeInfo?.text || '#8a8272'};">${ev.type || ''}</span>`
                }
            </div>
            <div class="gallery-card-body">
                <div class="gallery-card-top">
                    <span class="gallery-card-date">${dateLabel}</span>
                    ${ev.type ? `<span class="gallery-card-badge" style="background:${typeInfo?.color || '#eee'};color:${typeInfo?.text || '#666'};">${ev.type}</span>` : ''}
                </div>
                <div class="gallery-card-title">${ev.title}</div>
                ${membersText ? `<div class="gallery-card-members">${membersText}</div>` : ''}
            </div>
        `;
        card.onclick = (e) => {
            e.stopPropagation();
            jumpToSearchResult(dateId, ev.id);
        };
        gallery.appendChild(card);
    });

    // 4줄(currentSearchLimit) 개수를 맞추기 위해 투명한 더미 카드를 추가하여 높이 강제 고정
    const emptySpots = currentSearchLimit - displayResults.length;
    for (let i = 0; i < emptySpots; i++) {
        const dummy = document.createElement('div');
        dummy.className = 'gallery-card';
        dummy.style.visibility = 'hidden';
        dummy.style.pointerEvents = 'none';
        dummy.innerHTML = `
            <div class="gallery-card-thumb"></div>
            <div class="gallery-card-body">
                <div class="gallery-card-top"><span class="gallery-card-date">&nbsp;</span></div>
                <div class="gallery-card-title">&nbsp;<br>&nbsp;</div>
            </div>
        `;
        gallery.appendChild(dummy);
    }

    // 결과가 0개일 때 빈 메시지 표시 (더미 카드가 공간을 차지하고 있으므로 중앙에 띄움)
    if (results.length === 0) {
        const emptyMsg = document.createElement('div');
        emptyMsg.className = 'gallery-empty-msg';
        emptyMsg.style.position = 'absolute';
        emptyMsg.style.width = '100%';
        emptyMsg.style.top = '120px';
        emptyMsg.style.textAlign = 'center';
        emptyMsg.innerText = '일치하는 일정이 없습니다.';
        gallery.appendChild(emptyMsg);
        return;
    }

    if (results.length > currentSearchLimit) {
        const moreWrap = document.createElement('div');
        moreWrap.style.gridColumn = '1 / -1';
        moreWrap.style.display = 'flex';
        moreWrap.style.justifyContent = 'center';
        moreWrap.style.padding = '20px 0 10px 0';

        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.style.cssText = 'padding: 12px 32px; border-radius: 30px; font-size: 15px; font-weight: 800; border: none; cursor: pointer; background: #ffeca2; color: #fff; font-family: inherit; box-shadow: 0 4px 12px rgba(255, 197, 149, 0.3); transition: transform 0.2s;';
        moreBtn.onmouseover = () => moreBtn.style.transform = 'translateY(-2px)';
        moreBtn.onmouseout = () => moreBtn.style.transform = 'none';
        moreBtn.innerText = `더보기 (${currentSearchLimit} / ${results.length})`;
        moreBtn.onclick = (e) => {
            e.stopPropagation();
            window.loadMoreSearchResults();
        };

        moreWrap.appendChild(moreBtn);
        gallery.appendChild(moreWrap);
    }
}

async function loadAllEventsForSearch() {
    if (searchAllEventsCache) { performSearch(); return; }

    if (isSearchActive()) {
        showSearchGallery();
        const gallery = document.getElementById('calendarGalleryGrid');
        if (gallery) gallery.innerHTML = `<div class="gallery-empty-msg">불러오는 중...</div>`;
    }

    try {
        const serverTime = await getServerLastUpdated();
        const cacheKey = 'htvvi_search_all_events_cache';
        const localCache = JSON.parse(localStorage.getItem(cacheKey) || '{"time": 0, "data": []}');
        let docs;

        if (localCache.time >= serverTime && localCache.data.length > 0 && serverTime !== 0) {
            docs = localCache.data;
        } else {
            docs = [];
            const snapshot = await getDocs(collection(db, 'events'));
            snapshot.forEach(docSnap => docs.push({ ...docSnap.data(), id: docSnap.id }));
            localStorage.setItem(cacheKey, JSON.stringify({ time: serverTime || new Date().getTime(), data: docs }));
        }
        searchAllEventsCache = docs;
    } catch (e) {
        searchAllEventsCache = [];
    }
    performSearch();
}

function performSearch() {
    const gallery = document.getElementById('calendarGalleryGrid');
    if (!gallery) return;

    if (!isSearchActive()) {
        restoreCalendarView();
        return;
    }

    showSearchGallery();

    if (!searchAllEventsCache) {
        gallery.innerHTML = `<div class="gallery-empty-msg">불러오는 중...</div>`;
        return;
    }

    const input = document.getElementById('scheduleSearchInput');
    const keyword = (input?.value || '').trim().toLowerCase();

    const matchesBase = (ev) => {
        if (!ev.title || ev.title === '일정미정') return false;
        if (keyword) {
            const titleMatch = ev.title.toLowerCase().includes(keyword);
            const memberMatch = ev.members ? expandMembersWithGroups(ev.members).some(n => n.toLowerCase().includes(keyword)) : false;
            if (!titleMatch && !memberMatch) return false;
        }
        return true;
    };

    const results = searchAllEventsCache.filter(ev => matchesBase(ev) && (activeSearchTypes.size === 0 || activeSearchTypes.has(ev.type)));

    const getDateKey = (ev) => {
        const raw = ev.startDate || ev.dateId || '';
        const parts = raw.split('-');
        // 월/일이 0으로 채워지지 않은 값("2026-3-5")도 문자열 비교가 정확하도록 항상 2자리로 맞춤
        if (parts.length === 3) {
            return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
        }
        return raw;
    };
    const sortFns = {
        latest: (a, b) => getDateKey(b).localeCompare(getDateKey(a)),
        oldest: (a, b) => getDateKey(a).localeCompare(getDateKey(b)),
        alpha: (a, b) => (a.title || '').localeCompare((b.title || ''), 'ko'),
    };
    results.sort(sortFns[currentSearchSort] || sortFns.latest);

    const galleryWidth = gallery.clientWidth || window.innerWidth * 0.8;
    currentSearchCols = Math.max(1, Math.floor(galleryWidth / 196)); 
    currentSearchLimit = currentSearchCols * 4;
    currentSearchItems = results;

    renderSearchResultsGallery(currentSearchItems);
}

window.jumpToSearchResult = async function(dateId, selectedEventId = null) {
    if (!dateId) return;
    const parts = dateId.split('-').map(n => parseInt(n, 10));
    if (parts.length !== 3 || parts.some(isNaN)) return;
    const [y, m, d] = parts;

    currentDate = new Date(y, m - 1, d);
    await ensureMonthsLoadedForDate(currentDate);
    renderCalendar();
    // closeSearchPanel(); <-- 검색창이 강제로 닫히지 않도록 이 줄을 삭제/주석 처리했습니다.

    const allEventsRaw = [];
    const seenIds = new Set();
    Object.values(events).flat().forEach(ev => {
        if (!seenIds.has(ev.id)) { seenIds.add(ev.id); allEventsRaw.push(ev); }
    });
    const target = new Date(y, m - 1, d); target.setHours(0, 0, 0, 0);
    const dayEvents = allEventsRaw.filter(ev => {
        const start = new Date(ev.startDate || ev.dateId);
        const end = new Date(ev.endDate || ev.dateId);
        start.setHours(0, 0, 0, 0); end.setHours(0, 0, 0, 0);
        return target >= start && target <= end;
    });
    setTimeout(() => showDayInfo(dateId, dayEvents, selectedEventId), 60);
};

window.toggleSearchPanel = function() {
    const panel = document.getElementById('scheduleSearchPanel');
    const btn = document.getElementById('searchOpenBtn');
    if (!panel) return;
    const willOpen = !panel.classList.contains('open');
    if (willOpen) {
        panel.classList.add('open');
        btn?.classList.add('active');
        buildSearchTypeFilters();
        buildSearchSortOptions();
        updateSearchSortDropdownLabel();
        setTimeout(() => document.getElementById('scheduleSearchInput')?.focus(), 320);
        if (!searchAllEventsCache) loadAllEventsForSearch();
        else performSearch();
    } else {
        closeSearchPanel();
    }
};

window.closeSearchPanel = function() {
    const panel = document.getElementById('scheduleSearchPanel');
    const btn = document.getElementById('searchOpenBtn');
    panel?.classList.remove('open');
    btn?.classList.remove('active');
    closeSearchTypeDropdown();
    closeSearchSortDropdown();
    restoreCalendarView();
};

document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('scheduleSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', () => performSearch());
        searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSearchPanel(); });
        searchInput.addEventListener('click', (e) => e.stopPropagation());
    }
    window.addEventListener('resize', () => { closeSearchTypeDropdown(); closeSearchSortDropdown(); });
});

async function loadEventsForMonth(year, month) {
    const monthKey = `${year}-${month}`;
    if (loadedMonths.has(monthKey)) return;

    const serverTime = await getServerLastUpdated();
    
    // 1. 통째로 저장하던 로컬 캐시 키를 '월별'로 분리합니다.
    const cacheKey = `htvvi_events_cache_${monthKey}`;
    const localCache = JSON.parse(localStorage.getItem(cacheKey) || '{"time": 0, "data": []}');
    let docs = [];

    if (localCache.time >= serverTime && localCache.data.length > 0 && serverTime !== 0) {
        docs = localCache.data;
    } else {
        // 2. 전체를 불러오지 않고 해당 월(예: "2026-06-")로 시작하는 데이터만 가져옵니다.
        const paddedMonth = String(month).padStart(2, '0');
        const monthPrefix = `${year}-${paddedMonth}-`;
        
        const q = query(
            collection(db, 'events'),
            where("dateId", ">=", monthPrefix),
            where("dateId", "<=", monthPrefix + '\uf8ff')
        );
        
        const snapshot = await getDocs(q);
        snapshot.forEach(docSnap => docs.push({ ...docSnap.data(), id: docSnap.id }));
        
        // 가져온 월별 데이터를 분리된 캐시 키에 저장합니다.
        localStorage.setItem(cacheKey, JSON.stringify({ time: serverTime || new Date().getTime(), data: docs }));
    }

    // 3. 기존의 events = {}; (전체 초기화 코드)를 삭제하여 기존 달력 데이터가 날아가지 않게 합니다.
    
    docs.forEach(data => {
        const sDate = data.startDate || data.dateId;
        if (!events[sDate]) events[sDate] = [];
        
        // 배열에 중복된 데이터가 들어가는 것을 방지합니다.
        const exists = events[sDate].some(ev => ev.id === data.id);
        if (!exists) {
            events[sDate].push(data);
        }
    });
    
    loadedMonths.add(monthKey);
}

async function ensureMonthsLoadedForDate(date) {
    const y = date.getFullYear();
    const m = date.getMonth() + 1;
    await loadEventsForMonth(y, m);

    const isMobile = window.innerWidth < 1050;
    if (isMobile) {
        const target = new Date(date);
        const dayNum = target.getDay();
        const diff = target.getDate() - dayNum + (dayNum === 0 ? -6 : 1);
        const monday = new Date(target.setDate(diff));
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);

        if (monday.getMonth() !== date.getMonth()) await loadEventsForMonth(monday.getFullYear(), monday.getMonth() + 1);
        if (sunday.getMonth() !== date.getMonth()) await loadEventsForMonth(sunday.getFullYear(), sunday.getMonth() + 1);
    }
}

let directoryDataPromise = null;

function loadDirectoryData() {
    if (!directoryDataPromise) {
        directoryDataPromise = Promise.all([
            loadMembersFromFirebase(),
            loadGroupsFromFirebase()
        ]).catch(error => {
            directoryDataPromise = null;
            console.error('멤버/그룹 데이터 로드 오류:', error);
        });
    }
    return directoryDataPromise;
}

function scheduleDeferredDataLoad() {
    const load = async () => {
        await loadDirectoryData();
        renderCalendar();
        await Promise.allSettled([
            window.loadUpItems?.(),
            window.checkAndShowPopup?.()
        ]);
    };

    if ('requestIdleCallback' in window) {
        window.requestIdleCallback(() => load(), { timeout: 1500 });
    } else {
        setTimeout(load, 0);
    }
}

function ensureDayManagerModal() {
    if (document.getElementById('dayManagerModal')) return;
    const html = `
    <div id="dayManagerModal" style="display:none; position:fixed; inset:0; background:rgba(59,28,34,0.32); z-index:10000; justify-content:center; align-items:center; backdrop-filter:blur(4px); box-sizing:border-box; padding:10px;">
        <div class="event-modal-box mgr-modal-box" style="display:flex; flex-direction:column; padding:32px 40px; max-height:90vh; width:100%; max-width:850px; background:#fff; border-radius:30px; box-sizing:border-box;">
            <div class="mgr-modal-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:24px; flex-shrink:0; width:100%; gap:20px; flex-wrap:wrap;">
                <h2 id="dayManagerTitle" style="margin:0; font-family:'TMoneyDungunbaram', sans-serif; color:#7A5A2F; font-size:38px; font-weight:bold; text-align:left; letter-spacing:1px;">일정 관리</h2>
                <div class="mgr-global-controls" style="display:flex; gap:10px; align-items:center; margin-left:auto;">
                    <div id="dayGlobalTimeArea" style="display:flex; gap:4px; align-items:center;">
                        <button type="button" id="dayGlobalAmpm" value="오후" onclick="toggleDayGlobalAmpm()" aria-label="오전 또는 오후 전환" title="눌러서 오전/오후 전환" style="padding:6px 10px; border-radius:30px; border:1px solid #ddd; background:#fff; color:#7A5A2F; font-weight:bold; cursor:pointer; font-family:'DoolgiMayoGothic', sans-serif; flex-shrink:0; outline:none;">오후</button>
                        <input type="number" id="dayGlobalHour" placeholder="시" min="1" max="12" class="event-custom-input" style="width:60px; padding:6px; text-align:center;">
                        <span style="font-weight:bold; color:#7A5A2F;">:</span>
                        <input type="number" id="dayGlobalMin" placeholder="분" min="0" max="59" class="event-custom-input" style="width:60px; padding:6px; text-align:center;">
                    </div>
                    <div class="mgr-global-type-group" style="display:flex; background:#f1f5f9; border-radius:30px; padding:4px; flex-shrink:0;">
                        <button id="dayGlobalBangon" class="mgr-global-type active" onclick="setDayGlobalType('뱅온')" style="padding:6px 16px; border-radius:30px; border:none; background:#ffeca2; color:white; font-weight:bold; cursor:pointer; font-family:'DoolgiMayoGothic', sans-serif;">뱅온</button>
                        <button id="dayGlobalHubang" class="mgr-global-type" onclick="setDayGlobalType('휴방')" style="padding:6px 16px; border-radius:30px; border:none; background:transparent; color:#64748b; font-weight:bold; cursor:pointer; font-family:'DoolgiMayoGothic', sans-serif;">휴방</button>
                    </div>
                </div>
            </div>
            
            <div id="dayHubangDetailArea" style="display:none; flex-shrink:0; margin-bottom:16px;">
                <label for="dayHubangTitle" style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">제목</label>
                <input id="dayHubangTitle" class="event-custom-input" type="text" value="휴방" placeholder="휴방" style="margin-bottom:10px;">
                <label for="dayHubangDetail" style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">상세내용</label>
                <textarea id="dayHubangDetail" class="event-custom-input" rows="5" placeholder="휴방 안내 내용을 입력하세요" style="resize:vertical; min-height:100px; font-family:inherit;"></textarea>
            </div>
            <div id="dayManagerList" style="overflow-y:auto; flex:1; display:flex; flex-direction:column; gap:16px; padding-right:8px; min-height:300px;"></div>

            <div class="mgr-footer" style="display:flex; justify-content:space-between; align-items:center; margin-top:20px; padding-top:20px; border-top:1px solid #f1f5f9; flex-shrink:0;">
                <div class="mgr-footer-left" style="display:flex; gap:10px;">
                <button class="mgr-danger-btn" onclick="deleteAllDayManagerItems()" style="padding:12px 24px; background:#fee2e2; color:#ef4444; border:none; border-radius:30px; cursor:pointer; font-weight:800; font-family:'DoolgiMayoGothic', sans-serif;">일괄 삭제</button>
                <button class="mgr-add-btn" onclick="addDayManagerItem()" style="padding:12px 24px; background:#e0f2fe; color:#0284c7; border:none; border-radius:30px; cursor:pointer; font-weight:800; font-family:'DoolgiMayoGothic', sans-serif;">+ 새 일정</button>
                </div>
                <div class="mgr-footer-right" style="display:flex; gap:8px; align-items:center;">
                    <button class="mgr-close-btn" onclick="closeModal('dayManagerModal')" style="padding:12px 24px; background:#f1f5f9; color:#64748b; border:none; border-radius:30px; cursor:pointer; font-weight:800;">닫기</button>
                    <button class="mgr-save-btn" onclick="saveDayManager()" style="padding:12px 24px; background:#ffeca2; color:#ffffff; border:none; border-radius:30px; cursor:pointer; font-weight:800;">저장</button>
                </div>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

window.currentDayGlobalType = '뱅온';
window.setDayGlobalType = function(type) {
    window.currentDayGlobalType = type;
    const bangonBtn = document.getElementById('dayGlobalBangon');
    const hubangBtn = document.getElementById('dayGlobalHubang');
    const timeArea = document.getElementById('dayGlobalTimeArea');
    
    if (type === '뱅온') {
        bangonBtn.classList.add('active');
        hubangBtn.classList.remove('active');
        bangonBtn.style.background = '#ffeca2';
        bangonBtn.style.color = 'white';
        hubangBtn.style.background = 'transparent';
        hubangBtn.style.color = '#64748b';
        timeArea.style.display = 'flex';
    } else {
        hubangBtn.classList.add('active');
        bangonBtn.classList.remove('active');
        hubangBtn.style.background = '#ffeca2';
        hubangBtn.style.color = 'white';
        bangonBtn.style.background = 'transparent';
        bangonBtn.style.color = '#64748b';
        timeArea.style.display = 'none';
    }
    updateDayHubangDetailArea();
};

// 휴방인데 등록된 일정이 없을 때만 '휴방 상세내용' 칸을 보여줍니다.
function updateDayHubangDetailArea() {
    const area = document.getElementById('dayHubangDetailArea');
    if (!area) return;
    const hasItems = dayManagerItems.some(item => !item.isDeleted);
    const show = window.currentDayGlobalType === '휴방' && !hasItems;
    const titleInput = document.getElementById('dayHubangTitle');
    if (show && titleInput && !titleInput.value.trim()) titleInput.value = '휴방';
    area.style.display = show ? 'block' : 'none';
    const list = document.getElementById('dayManagerList');
    if (list) list.style.display = show ? 'none' : 'flex';
}

window.setDayGlobalAmpm = function(ampm) {
    const ampmBtn = document.getElementById('dayGlobalAmpm');
    if (!ampmBtn) return;
    ampmBtn.value = ampm;
    ampmBtn.innerText = ampm;
};

window.toggleDayGlobalAmpm = function() {
    const ampmBtn = document.getElementById('dayGlobalAmpm');
    if (!ampmBtn) return;
    window.setDayGlobalAmpm(ampmBtn.value === '오전' ? '오후' : '오전');
};

window.openDayManager = function(dateIdStr, targetEventId = null) {
    if (!isAdmin) return;
    ensureDayManagerModal();
    dayManagerActiveDateId = dateIdStr;

    document.getElementById('dayManagerModal').style.display = 'flex';
    
    const parts = dateIdStr.split('-');
    const titleStr = `${parts[0]}년 ${parts[1]}월 ${parts[2]}일 관리`;
    document.getElementById('dayManagerTitle').innerText = titleStr;
    
    const targetDate = new Date(parts[0], parseInt(parts[1])-1, parts[2]);
    targetDate.setHours(0,0,0,0);
    
    const allEventsRaw = [];
    const seenIds = new Set();
    Object.values(events).flat().forEach(ev => {
        if (!seenIds.has(ev.id)) { seenIds.add(ev.id); allEventsRaw.push(ev); }
    });
    
    const dayEvents = allEventsRaw.filter(ev => {
        const start = new Date(ev.startDate || ev.dateId);
        const end = new Date(ev.endDate || ev.dateId);
        start.setHours(0,0,0,0); end.setHours(0,0,0,0);
        return targetDate >= start && targetDate <= end;
    });

    window.currentDummyGlobalIds = [];
    let foundGlobalType = '뱅온';
    let foundGlobalTime = '';
    const hubangDummy = dayEvents.find(ev => ev.isDummyGlobal && ev.type === '휴방');
    document.getElementById('dayHubangTitle').value = hubangDummy?.title || '휴방';
    document.getElementById('dayHubangDetail').value = hubangDummy?.detail || dayEvents.find(ev => ev.isDummyGlobal && ev.detail)?.detail || '';
    dayEvents.forEach(ev => {
        if (ev.isDummyGlobal) window.currentDummyGlobalIds.push(ev.id);
        if (ev.dayGlobalType) foundGlobalType = ev.dayGlobalType;
        if (ev.dayGlobalTime) foundGlobalTime = ev.dayGlobalTime;
    });
    
    if (foundGlobalTime) {
        const [gh, gm] = foundGlobalTime.split(':');
        let h24 = parseInt(gh, 10);
        let ampm = h24 >= 12 ? '오후' : '오전';
        let h12 = h24 % 12 === 0 ? 12 : h24 % 12;
        document.getElementById('dayGlobalHour').value = h12 || '';
        document.getElementById('dayGlobalMin').value = gm || '';
        window.setDayGlobalAmpm(ampm);
    } else {
        document.getElementById('dayGlobalHour').value = '';
        document.getElementById('dayGlobalMin').value = '';
        window.setDayGlobalAmpm('오후');
    }
    dayManagerItems = dayEvents.filter(ev => !ev.isDummyGlobal).map((ev, idx) => {
        const timeData = parseTimeStr(ev.time);
        const teams = normalizeEventTeams(ev.teams);
        return {
            ...ev,
            teams,
            teamMode: teams.length > 0,
            ampm: timeData.ampm,
            hour: timeData.hour,
            min: timeData.min,
            isExpanded: targetEventId === ev.id || (targetEventId === null && idx === 0),
            isDeleted: false,
            originalId: ev.id
        };
    });
    
    dayManagerItems.sort((a, b) => {
        const startA = new Date(a.startDate || a.dateId).getTime();
        const startB = new Date(b.startDate || b.dateId).getTime();
        if (startA !== startB) return startA - startB;
        return (a.order ?? 9999) - (b.order ?? 9999);
    });
    
    dayManagerFormattedDateId = `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;

    setDayGlobalType(foundGlobalType);
    renderDayManagerList();
    document.getElementById('dayManagerModal').style.display = 'flex';
}

function escapeDayMgrHtml(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
}

function getDayMgrSelectedMembers(value = '') {
    return [...new Set(String(value).split(',').map(name => name.trim()).filter(Boolean))];
}

function encodeDayMgrMemberName(name = '') {
    return encodeURIComponent(name).replace(/'/g, '%27');
}

function dayMgrMemberPickerHtml(idx, value = '') {
    const selected = getDayMgrSelectedMembers(value);
    const chips = selected.map(name => `
        <span class="mgr-member-chip ${groups[name] ? 'is-group' : ''}">
            ${groups[name] ? '<span class="mgr-member-chip-badge">그룹</span>' : ''}${escapeDayMgrHtml(name)}
            <button type="button" onclick="removeDayMgrMember(${idx}, '${encodeDayMgrMemberName(name)}')" aria-label="${escapeDayMgrHtml(name)} 삭제">×</button>
        </span>
    `).join('');

    return `
        <div class="mgr-member-picker" id="dayMgrMemberPicker_${idx}">
            <input type="hidden" class="mgr-members" value="${escapeDayMgrHtml(selected.join(','))}">
            <div class="mgr-member-combobox" onclick="document.getElementById('dayMgrMemberSearch_${idx}')?.focus()">
                <div class="mgr-member-chips" id="dayMgrMemberChips_${idx}">${chips}</div>
                <input type="text" id="dayMgrMemberSearch_${idx}" class="mgr-member-search" placeholder="이름 검색" autocomplete="off"
                    onfocus="onDayMgrMemberInput(${idx}, this)" oninput="onDayMgrMemberInput(${idx}, this)"
                    onkeydown="onDayMgrMemberKeydown(${idx}, event)" onblur="setTimeout(() => closeDayMgrMemberResults(${idx}), 180)">
            </div>
            <div id="dayMgrMemberResults_${idx}" class="mgr-member-results"></div>
            <div id="dayMgrMemberAdd_${idx}" class="mgr-member-add-form" hidden>
                <input type="text" id="dayMgrNewMemberName_${idx}" class="event-custom-input" placeholder="멤버 이름">
                <input type="text" id="dayMgrNewMemberId_${idx}" class="event-custom-input" placeholder="SOOP 아이디">
                <input type="url" id="dayMgrNewMemberImg_${idx}" class="event-custom-input" placeholder="이미지 주소 (선택)">
                <div class="mgr-member-add-actions">
                    <button type="button" class="mgr-member-add-cancel" onclick="closeDayMgrMemberAdd(${idx})">취소</button>
                    <button type="button" class="mgr-member-add-submit" onclick="addDayMgrMember(${idx})">등록</button>
                </div>
            </div>
        </div>
    `;
}

function updateDayMgrMemberChips(idx) {
    const picker = document.getElementById(`dayMgrMemberPicker_${idx}`);
    const hidden = picker?.querySelector('.mgr-members');
    const chips = document.getElementById(`dayMgrMemberChips_${idx}`);
    if (!hidden || !chips) return;
    chips.innerHTML = getDayMgrSelectedMembers(hidden.value).map(name => `
        <span class="mgr-member-chip ${groups[name] ? 'is-group' : ''}">${groups[name] ? '<span class="mgr-member-chip-badge">그룹</span>' : ''}${escapeDayMgrHtml(name)}<button type="button" onclick="removeDayMgrMember(${idx}, '${encodeDayMgrMemberName(name)}')" aria-label="${escapeDayMgrHtml(name)} 삭제">×</button></span>
    `).join('');
}

function selectDayMgrMember(idx, encodedName) {
    const name = decodeURIComponent(encodedName);
    const hidden = document.querySelector(`#dayMgrMemberPicker_${idx} .mgr-members`);
    const input = document.getElementById(`dayMgrMemberSearch_${idx}`);
    if (!hidden || (!members[name] && !groups[name])) return;
    const selected = getDayMgrSelectedMembers(hidden.value);
    if (!selected.includes(name)) selected.push(name);
    hidden.value = selected.join(',');
    if (input) input.value = '';
    updateDayMgrMemberChips(idx);
    onDayMgrMemberInput(idx, input);
    input?.focus();
}
window.selectDayMgrMember = selectDayMgrMember;

window.removeDayMgrMember = function(idx, encodedName) {
    const name = decodeURIComponent(encodedName);
    const hidden = document.querySelector(`#dayMgrMemberPicker_${idx} .mgr-members`);
    if (!hidden) return;
    hidden.value = getDayMgrSelectedMembers(hidden.value).filter(item => item !== name).join(',');
    updateDayMgrMemberChips(idx);
};

window.onDayMgrMemberInput = function(idx, input) {
    const results = document.getElementById(`dayMgrMemberResults_${idx}`);
    const addForm = document.getElementById(`dayMgrMemberAdd_${idx}`);
    if (!input || !results) return;
    if (addForm) addForm.hidden = true;
    const query = input.value.trim().replace(/,$/, '').trim();
    if (!query) {
        results.classList.remove('open');
        results.innerHTML = '';
        return;
    }
    const normalizedQuery = query.toLowerCase();
    const selected = getDayMgrSelectedMembers(document.querySelector(`#dayMgrMemberPicker_${idx} .mgr-members`)?.value);
    const memberMatches = Object.values(members).map(member => ({ ...member, resultType: 'member' }));
    const groupMatches = Object.values(groups).map(group => ({ ...group, resultType: 'group' }));
    const matches = [...groupMatches, ...memberMatches]
        .filter(item => {
            if (selected.includes(item.name)) return false;
            if (item.name.toLowerCase().includes(normalizedQuery)) return true;
            return item.resultType === 'group' && (item.members || []).some(memberName =>
                memberName.toLowerCase().includes(normalizedQuery)
            );
        })
        .sort((a, b) => a.resultType === b.resultType ? a.name.localeCompare(b.name, 'ko') : (a.resultType === 'group' ? -1 : 1))
        .slice(0, 8);

    results.classList.add('open');
    if (matches.length) {
        results.innerHTML = matches.map(item => `
            <button type="button" class="mgr-member-result ${item.resultType === 'group' ? 'is-group' : ''}" onmousedown="event.preventDefault()" onclick="selectDayMgrMember(${idx}, '${encodeDayMgrMemberName(item.name)}')">
                ${item.resultType === 'group'
                    ? `<span class="mgr-member-group-avatar">${(item.members || []).slice(0, 3).map(memberName => `<img src="${escapeDayMgrHtml(members[memberName]?.img || '')}" alt="" onerror="this.style.display='none'">`).join('')}</span>`
                    : `<img src="${escapeDayMgrHtml(item.img || '')}" alt="" onerror="this.style.visibility='hidden'">`}
                <span><strong>${escapeDayMgrHtml(item.name)}${item.resultType === 'group' ? '<em>그룹</em>' : ''}</strong>${item.resultType === 'group' ? `<small>${(item.members || []).length}명 · ${(item.members || []).map(escapeDayMgrHtml).join(', ')}</small>` : (item.soopId ? `<small>@${escapeDayMgrHtml(item.soopId)}</small>` : '')}</span>
            </button>
        `).join('');
    } else {
        results.innerHTML = `
            <div class="mgr-member-empty">‘${escapeDayMgrHtml(query)}’ 멤버가 없습니다.</div>
            <button type="button" class="mgr-member-create" onmousedown="event.preventDefault()" onclick="openDayMgrMemberAdd(${idx})">+ 멤버 추가하기</button>
        `;
    }
};

window.onDayMgrMemberKeydown = function(idx, event) {
    if (event.key !== 'Enter' && event.key !== ',') return;
    event.preventDefault();
    const query = event.currentTarget.value.trim().replace(/,$/, '').trim().toLowerCase();
    if (!query) return;
    const searchable = [...Object.values(groups), ...Object.values(members)];
    const exact = searchable.find(item => item.name.toLowerCase() === query);
    const first = searchable.find(item => item.name.toLowerCase().includes(query));
    if (exact || first) selectDayMgrMember(idx, encodeDayMgrMemberName((exact || first).name));
    else onDayMgrMemberInput(idx, event.currentTarget);
};

window.closeDayMgrMemberResults = function(idx) {
    document.getElementById(`dayMgrMemberResults_${idx}`)?.classList.remove('open');
};

window.openDayMgrMemberAdd = function(idx) {
    const input = document.getElementById(`dayMgrMemberSearch_${idx}`);
    const form = document.getElementById(`dayMgrMemberAdd_${idx}`);
    const nameInput = document.getElementById(`dayMgrNewMemberName_${idx}`);
    document.getElementById(`dayMgrMemberResults_${idx}`)?.classList.remove('open');
    if (form) form.hidden = false;
    if (nameInput) {
        nameInput.value = input?.value.trim().replace(/,$/, '').trim() || '';
        nameInput.focus();
    }
};

window.closeDayMgrMemberAdd = function(idx) {
    const form = document.getElementById(`dayMgrMemberAdd_${idx}`);
    if (form) form.hidden = true;
    document.getElementById(`dayMgrMemberSearch_${idx}`)?.focus();
};

window.addDayMgrMember = async function(idx) {
    const nameInput = document.getElementById(`dayMgrNewMemberName_${idx}`);
    const idInput = document.getElementById(`dayMgrNewMemberId_${idx}`);
    const name = nameInput?.value.trim() || '';
    const soopId = idInput?.value.trim() || '';
    if (!name) return showToast('멤버 이름을 입력해주세요.');
    if (name.includes(',')) return showToast('멤버 이름에는 쉼표를 사용할 수 없습니다.');
    const imageUrl = document.getElementById(`dayMgrNewMemberImg_${idx}`)?.value.trim() || '';
    if (!soopId && !imageUrl) return showToast('SOOP 아이디나 이미지 주소를 입력해주세요.');
    const img = resolveMemberImg(soopId, imageUrl);
    if (!img) return showToast('이미지 주소는 http(s)://로 시작해야 합니다.');
    if (Object.values(members).some(member => member.name.trim().toLowerCase() === name.toLowerCase())) return showToast('이미 등록된 멤버입니다.');

    const submit = document.querySelector(`#dayMgrMemberAdd_${idx} .mgr-member-add-submit`);
    if (submit) submit.disabled = true;
    try {
        await upsertSharedMembers([{ name, img, soopId }]);
        await loadMembersFromFirebase();
        selectDayMgrMember(idx, encodeDayMgrMemberName(name));
        window.closeDayMgrMemberAdd(idx);
        showToast(`${name} 멤버가 추가되었습니다.`);
    } catch (error) {
        console.error(error);
        showToast(`멤버 저장 실패: ${error.message}`);
    } finally {
        if (submit) submit.disabled = false;
    }
};

// =========================================
// 👥 일정 관리창 - 참여 멤버 "팀별로 입력"
// =========================================
// 팀 블록 안의 멤버 검색 입력칸은 기존 picker를 그대로 쓰되,
// 팀마다 겹치지 않는 숫자 키(dayMgrTeamKeySeq)를 picker 번호로 사용합니다.
let dayMgrTeamKeySeq = 100000;

function ensureDayMgrTeamKeys(item) {
    if (!Array.isArray(item.teams)) item.teams = [];
    item.teams.forEach(team => {
        if (!team._key) team._key = ++dayMgrTeamKeySeq;
        if (!Array.isArray(team.members)) team.members = [];
    });
}

function dayMgrTeamBlockHtml(idx, team, ti, single) {
    const iconOptions = [...TEAM_ICON_KEYS, ''].map(key => `
        <button type="button" class="mgr-team-icon-option${team.icon === key ? ' active' : ''}" data-icon="${key}" onclick="selectDayMgrTeamIcon(${idx}, ${ti}, '${key}')">
            ${teamIconSvg(key, 18)}<span>${TEAM_ICON_LABELS[key]}</span>
        </button>`).join('');
    return `
        <div class="mgr-team-block" data-team-index="${ti}">
            <div class="mgr-team-head">
                <div class="mgr-team-icon-wrap">
                    <button type="button" class="mgr-team-icon-btn" id="dayMgrTeamIconBtn_${idx}_${ti}" title="팀 아이콘 선택" aria-label="팀 아이콘 선택" onclick="toggleDayMgrTeamIconMenu(${idx}, ${ti}, event)">${teamIconSvg(team.icon, 20)}</button>
                    <div class="mgr-team-icon-menu" id="dayMgrTeamIconMenu_${idx}_${ti}">${iconOptions}</div>
                </div>
                <input type="text" class="event-custom-input mgr-team-name" id="dayMgrTeamName_${idx}_${ti}" value="${escapeDayMgrHtml(team.name || '')}" placeholder="팀명 (선택)" maxlength="20" autocomplete="off">
                ${single ? '' : `<button type="button" class="mgr-team-delete-btn" title="팀 삭제" aria-label="팀 삭제" onclick="removeDayMgrTeam(${idx}, ${ti})">✕</button>`}
            </div>
            ${dayMgrMemberPickerHtml(team._key, (team.members || []).join(','))}
        </div>`;
}

function dayMgrMembersFieldHtml(idx, item) {
    const teamMode = !!item.teamMode;
    let body;
    if (teamMode) {
        ensureDayMgrTeamKeys(item);
        if (!item.teams.length) item.teams.push({ name: '', icon: '', members: [], _key: ++dayMgrTeamKeySeq });
        const single = item.teams.length <= 1;
        body = `
            <div class="mgr-team-list">${item.teams.map((team, ti) => dayMgrTeamBlockHtml(idx, team, ti, single)).join('')}</div>
            <button type="button" class="mgr-team-add-btn" onclick="addDayMgrTeam(${idx})">+ 팀 추가</button>`;
    } else {
        body = dayMgrMemberPickerHtml(idx, item.members || '');
    }
    return `
        <div class="mgr-members-field" id="dayMgrMembersField_${idx}">
            <div class="mgr-members-label-row">
                <label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px;">참여 멤버</label>
                <button type="button" class="mgr-team-mode-btn" onclick="toggleDayMgrTeamMode(${idx})">${teamMode ? '팀 없이 입력' : '팀별로 입력'}</button>
            </div>
            ${body}
        </div>`;
}

// 화면(DOM)에 입력된 값을 item에 반영 (팀명/팀별 멤버). item.members도 합친 목록으로 갱신
function syncDayMgrTeamsFromField(item, field) {
    if (!item || !item.teamMode || !field) return;
    ensureDayMgrTeamKeys(item);
    field.querySelectorAll('.mgr-team-block').forEach(block => {
        const team = item.teams[Number(block.dataset.teamIndex)];
        if (!team) return;
        const nameInput = block.querySelector('.mgr-team-name');
        if (nameInput) team.name = nameInput.value;
        team.members = getDayMgrSelectedMembers(block.querySelector('.mgr-members')?.value || '');
    });
    item.members = flattenTeamMembers(item.teams).join(',');
}

function syncDayMgrItemMembers(idx) {
    const item = dayManagerItems[idx];
    const field = document.getElementById(`dayMgrMembersField_${idx}`);
    if (!item || !field) return;
    if (item.teamMode) syncDayMgrTeamsFromField(item, field);
    else {
        const hidden = field.querySelector('.mgr-members');
        if (hidden) item.members = hidden.value;
    }
}

function refreshDayMgrMembersField(idx) {
    const field = document.getElementById(`dayMgrMembersField_${idx}`);
    const item = dayManagerItems[idx];
    if (field && item) field.outerHTML = dayMgrMembersFieldHtml(idx, item);
}

window.toggleDayMgrTeamMode = function(idx) {
    const item = dayManagerItems[idx];
    if (!item) return;
    syncDayMgrItemMembers(idx);
    if (!item.teamMode) {
        // 현재 선택된 멤버를 1팀으로 묶는다. (이전에 짠 팀이 같은 멤버 구성이면 그대로 복원)
        const current = getDayMgrSelectedMembers(item.members || '');
        const saved = Array.isArray(item.teams) ? item.teams : [];
        const savedFlat = flattenTeamMembers(saved);
        const sameMembers = savedFlat.length === current.length && current.every(name => savedFlat.includes(name));
        if (!(saved.length && sameMembers)) item.teams = [{ name: '', icon: '', members: current }];
        item.teamMode = true;
    } else {
        item.members = flattenTeamMembers(item.teams).join(',');
        item.teamMode = false;
    }
    refreshDayMgrMembersField(idx);
};

window.addDayMgrTeam = function(idx) {
    const item = dayManagerItems[idx];
    if (!item || !item.teamMode) return;
    syncDayMgrItemMembers(idx);
    ensureDayMgrTeamKeys(item);
    item.teams.push({ name: '', icon: '', members: [], _key: ++dayMgrTeamKeySeq });
    refreshDayMgrMembersField(idx);
    document.getElementById(`dayMgrTeamName_${idx}_${item.teams.length - 1}`)?.focus();
};

window.removeDayMgrTeam = function(idx, ti) {
    const item = dayManagerItems[idx];
    if (!item || !item.teamMode) return;
    syncDayMgrItemMembers(idx);
    if (item.teams.length <= 1) return;
    const team = item.teams[ti];
    if (!team) return;
    const teamName = String(team.name || '').trim();
    if ((team.members.length || teamName) && !confirm(`${teamName ? `"${teamName}"` : '이'} 팀을 삭제할까요?`)) return;
    item.teams.splice(ti, 1);
    item.members = flattenTeamMembers(item.teams).join(',');
    refreshDayMgrMembersField(idx);
};

function closeAllDayMgrTeamIconMenus() {
    document.querySelectorAll('.mgr-team-icon-menu.open').forEach(menu => menu.classList.remove('open'));
}

window.toggleDayMgrTeamIconMenu = function(idx, ti, event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById(`dayMgrTeamIconMenu_${idx}_${ti}`);
    if (!menu) return;
    const willOpen = !menu.classList.contains('open');
    closeAllDayMgrTeamIconMenus();
    if (willOpen) menu.classList.add('open');
};

window.selectDayMgrTeamIcon = function(idx, ti, key) {
    const item = dayManagerItems[idx];
    if (!item || !item.teamMode) return;
    syncDayMgrItemMembers(idx);
    const team = item.teams[ti];
    if (!team) return;
    team.icon = TEAM_ICON_KEYS.includes(key) ? key : '';
    const btn = document.getElementById(`dayMgrTeamIconBtn_${idx}_${ti}`);
    if (btn) btn.innerHTML = teamIconSvg(team.icon, 20);
    document.querySelectorAll(`#dayMgrTeamIconMenu_${idx}_${ti} .mgr-team-icon-option`).forEach(option => {
        option.classList.toggle('active', option.dataset.icon === team.icon);
    });
    closeAllDayMgrTeamIconMenus();
};

// 아이콘 메뉴 바깥을 클릭하면 닫기
document.addEventListener('click', (e) => {
    if (!e.target.closest('.mgr-team-icon-wrap')) closeAllDayMgrTeamIconMenus();
});

window.renderDayManagerList = function() {
    closeAllDayMgrTypeDropdowns();
    const list = document.getElementById('dayManagerList');
    list.innerHTML = '';
    
    const style = document.createElement('style');
    style.innerHTML = `
        .event-custom-input { width: 100%; box-sizing: border-box; padding: 8px; border: 1px solid #ddd; border-radius: 30px; color: #7A5A2F; font-weight: bold; }
        .mgr-ampm-btn { padding: 8px 12px; border: 1px solid #ddd; background: #fff; cursor: pointer; border-radius: 30px; font-weight: bold; color: #7A5A2F; flex-shrink: 0; }
        .mgr-ampm-btn.active { background: #ffeca2; border-color: #ffeca2; color: #ffffff; }
        .mgr-time-row { display: flex; gap: 6px; align-items: center; }
        .mgr-date-row { display: flex; gap: 10px; }

        .mgr-modal-box { overflow: hidden !important; display: flex !important; flex-direction: column !important; }
        #dayManagerList { flex: 1 1 auto !important; min-height: 0 !important; overflow-y: auto !important; -webkit-overflow-scrolling: touch; padding-right: 5px; }

        @media (max-width: 768px) {
            #dayManagerModal { padding: 15px 10px !important; align-items: flex-start !important; }
            .mgr-modal-box { padding: 20px 15px !important; width: 100% !important; max-height: calc(100vh - 30px) !important; box-sizing: border-box; }            .mgr-body { padding: 15px !important; display: flex !important; flex-direction: column !important; gap: 15px !important; }
            .mgr-col { width: 100% !important; min-width: 0 !important; margin-bottom: 0 !important; box-sizing: border-box; display: flex !important; flex-direction: column !important; gap: 12px !important; }
            .mgr-divider { display: none !important; }
            
            .mgr-time-row { flex-wrap: wrap; gap: 8px; }
            .mgr-date-row { flex-direction: column; gap: 12px; }

            .mgr-footer { flex-shrink: 0 !important; flex-direction: column; gap: 12px; align-items: stretch !important; height: auto !important; margin-top: 10px !important; padding-top: 15px !important; }
            .mgr-footer-left { justify-content: space-between; width: 100%; box-sizing: border-box; }
            .mgr-footer-right { flex-wrap: wrap; justify-content: space-between; width: 100%; gap: 6px; box-sizing: border-box; }
            .mgr-footer-left button { flex: 1; padding: 12px 5px !important; font-size: 13px !important; margin: 0 4px; }
            .mgr-footer-right input { width: 100% !important; margin-bottom: 8px; order: -1; box-sizing: border-box; }
            .mgr-footer-right button { flex: 1; padding: 12px 5px !important; font-size: 13px !important; white-space: nowrap; margin: 0; }
        }
    `;
    if (!document.getElementById('mgr-style')) { style.id = 'mgr-style'; document.head.appendChild(style); }

    dayManagerItems.forEach((item, idx) => {
        if (item.isDeleted) return;
        
        const card = document.createElement('div');
        card.style.cssText = 'background:#ffffff; border:1px solid #e2e8f0; border-radius:30px; overflow:hidden; transition:all 0.2s; flex-shrink: 0;';
        card.dataset.itemIdx = idx;
        
        if (item.isExpanded) {
            card.style.borderColor = '#e2e8f0'; 
            card.style.boxShadow = 'none'; 
        }
        
        const header = document.createElement('div');
        header.style.cssText = `display:flex; align-items:center; padding:16px; cursor:pointer; gap:12px; ${item.isExpanded ? 'background:#fafaf9; border-bottom:1px solid #e2e8f0;' : 'background:#ffffff;'}`;
        header.onclick = () => { 
            saveTempValues(card, idx);
            item.isExpanded = !item.isExpanded; 
            renderDayManagerList(); 
        };
        
        const orderDiv = document.createElement('div');
        orderDiv.style.cssText = 'display:flex; flex-direction:column; gap:4px; align-items:center;';
        orderDiv.innerHTML = `<button onclick="event.stopPropagation(); moveDayManagerItem(${idx}, -1)" style="border:none; background:none; cursor:pointer; padding:2px; line-height:1; font-size:12px; color:#94a3b8; ${idx === 0 ? 'opacity:0.3; pointer-events:none;' : ''}">▲</button><button onclick="event.stopPropagation(); moveDayManagerItem(${idx}, 1)" style="border:none; background:none; cursor:pointer; padding:2px; line-height:1; font-size:12px; color:#94a3b8; ${idx === dayManagerItems.length - 1 ? 'opacity:0.3; pointer-events:none;' : ''}">▼</button>`;
        
        const titleSpan = document.createElement('div');
        titleSpan.style.cssText = 'flex:1; font-weight:800; font-size:16px; color:#7A5A2F; overflow:hidden; text-overflow:ellipsis; font-family:"TMoneyDungunbaram", sans-serif;';
        titleSpan.innerText = item.title || '(새 일정)';
        
        const deleteBtn = document.createElement('button');
        deleteBtn.innerText = '✕';
        deleteBtn.style.cssText = 'background:none; color:#7A5A2F; border:none; padding:4px 8px; font-weight:900; font-size:18px; cursor:pointer;';
        deleteBtn.onclick = (e) => { e.stopPropagation(); if(confirm('이 일정을 지우시겠습니까?')) removeDayManagerItem(idx); };
        
        header.appendChild(orderDiv); header.appendChild(titleSpan); header.appendChild(deleteBtn);
        card.appendChild(header);
        
        if (item.isExpanded) {
            const body = document.createElement('div');
            body.className = 'mgr-body';
            body.style.cssText = 'padding:24px; display:flex; gap:20px; flex-wrap:wrap; background:#ffffff;';
            
            const types = getEditableScheduleTypes().map(type => type.key);
            if (item.type && !types.includes(item.type)) types.push(item.type);
            let typeOpts = types.map(t => `<option value="${t}" ${item.type === t ? 'selected' : ''}>${t}</option>`).join('');
            
            body.innerHTML = `
                <div class="mgr-col" style="flex:1; min-width:300px; display:flex; flex-direction:column; gap:12px;">
                    <div><label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">일정 제목 *</label><textarea class="event-custom-input mgr-title" style="resize: vertical; min-height: 42px; font-family: inherit;">${item.title || ''}</textarea></div>
                    <div>
                        <label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">시간</label>
                        <div class="mgr-time-row">
                            <button class="mgr-ampm-btn ${item.ampm === '오전' ? 'active' : ''}" onclick="setMgrAmPm(this, '오전')">오전</button>
                            <button class="mgr-ampm-btn ${item.ampm === '오후' ? 'active' : ''}" onclick="setMgrAmPm(this, '오후')">오후</button>
                            <input type="number" class="event-custom-input mgr-hour" value="${item.hour || ''}" placeholder="시" style="width:70px; min-width:60px; flex:1;">
                            <input type="number" class="event-custom-input mgr-min" value="${item.min || ''}" placeholder="분" style="width:70px; min-width:60px; flex:1;">
                        </div>
                    </div>
                    <div class="mgr-date-row">
                        <div style="flex:1;"><label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">시작</label><input type="date" class="event-custom-input mgr-start" value="${item.startDate || dayManagerFormattedDateId}"></div>
                        <div style="flex:1;"><label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">종료</label><input type="date" class="event-custom-input mgr-end" value="${item.endDate || dayManagerFormattedDateId}"></div>
                    </div>
                    <div>
                        <label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">유형</label>
                        <div class="event-type-dd mgr-type-dd" id="dayMgrTypeDD_${idx}">
                            <select class="mgr-type" id="dayMgrType_${idx}" style="display:none;">${typeOpts}</select>
                            <button type="button" id="dayMgrTypeBtn_${idx}" class="search-type-dropdown-btn event-type-dropdown-btn mgr-type-btn" onclick="toggleDayMgrTypeDropdown(${idx}, event)">
                                <span class="search-type-option-dot" id="dayMgrTypeDot_${idx}" style="background:${dayMgrTypeColor(item.type || '개인방송')};"></span>
                                <span id="dayMgrTypeLabel_${idx}" style="flex:1; text-align:left;">${item.type || '개인방송'}</span>
                                <svg class="search-type-dropdown-chevron" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
                            </button>
                        </div>
                    </div>
                </div>
                <div class="mgr-divider" style="border-left: 1px solid #e2e8f0; margin: 0 10px;"></div>
                <div class="mgr-col" style="flex:1; min-width:300px; display:flex; flex-direction:column; gap:12px;">
                    ${dayMgrMembersFieldHtml(idx, item)}
                    <div style="position:relative;"><label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">게임명</label><input type="text" id="dayMgrGameName_${idx}" class="event-custom-input mgr-gamename" value="${item.gameName || ''}" placeholder="게임 이름을 검색하세요" autocomplete="off" oninput="onDayMgrGameNameInput(${idx}, this)"><div id="dayMgrGameResults_${idx}" style="display:none; position:absolute; left:0; right:0; top:calc(100% + 4px); background:#fff; border:1px solid #e5e7eb; border-radius:12px; box-shadow:0 8px 20px rgba(0,0,0,0.1); max-height:260px; overflow-y:auto; z-index:50; padding:6px;"></div>
                    
                    <!-- 👇 새로 추가되는 게임 전용 미리보기 영역 -->
                    <div id="dayMgrGamePreview_${idx}" style="display: ${item.gameImage ? 'flex' : 'none'}; margin-top:10px; background:#ffeca2; border:1px solid #ffeca2; border-radius:12px; padding:10px; align-items:center; gap:10px;">
                        <img id="dayMgrGameImgPreview_${idx}" src="${item.gameImage || ''}" style="width:70px; height:auto; border-radius:6px; object-fit:cover;">
                        <div style="display:flex; flex-direction:column; font-size:11px; line-height:1.4; flex:1;">
                            <span id="dayMgrGameNameText_${idx}" style="font-weight:bold; color:#634b39; font-size:13px;">${item.gameName || ''}</span>
                            <span id="dayMgrGameGenresText_${idx}" style="color:#ffeca2;">${item.gameGenres ? '📂 ' + item.gameGenres : ''}</span>
                            <span id="dayMgrGameReviewsText_${idx}" style="color:#3b82f6;">${item.gameReviews ? '⭐ ' + item.gameReviews : ''}</span>
                        </div>
                        <button type="button" onclick="clearDayMgrGame(${idx})" style="background:#fee2e2; color:#ef4444; border:none; border-radius:6px; padding:4px 8px; font-weight:bold; cursor:pointer;">✕</button>
                    </div>
                    </div>
                    <div>
                        <label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">이미지 URL</label>
                        <div style="display:flex; gap:8px;">
                            <input type="text" id="dayMgrImg_${idx}" class="event-custom-input mgr-image" value="${item.imageUrl || ''}">
                            <label style="background:#e2e8f0; color:#475569; padding:0 14px; border-radius:30px; cursor:pointer; font-weight:bold; font-size:13px; display:flex; align-items:center; white-space:nowrap; flex-shrink:0;">
                                첨부<input type="file" accept="image/*" style="display:none;" onchange="uploadDayManagerImg(this, ${idx})">
                            </label>
                        </div>
                    </div>
                    <div><label style="display:block; font-weight:800; color:#7A5A2F; font-size:14px; margin-bottom:4px;">상세내용</label><textarea class="event-custom-input mgr-detail" rows="4" placeholder="상세내용을 입력하세요 (선택)" style="resize: vertical; min-height: 90px; font-family: inherit;">${escapeDayMgrHtml(item.detail || '')}</textarea></div>
                </div>
            `;
            card.appendChild(body);
        }
        list.appendChild(card);
    });
    updateDayHubangDetailArea();
}

/* ---------- 일정 관리 모달: 유형 드롭다운 (검색 유형 필터와 동일 스타일) ----------
   목록(#dayManagerList)이 overflow-y:auto 스크롤 영역이라 메뉴를 그 안에 절대배치하면
   잘려 보이므로, 열릴 때 document.body에 position:fixed로 붙여서 스크롤 클리핑을 피한다. */
function dayMgrTypeColor(type) {
    const info = SEARCH_EVENT_TYPES.find(t => t.key === type);
    return info ? info.color : '#ccc';
}

function updateDayMgrTypeDropdownUI(idx) {
    const select = document.getElementById(`dayMgrType_${idx}`);
    const label = document.getElementById(`dayMgrTypeLabel_${idx}`);
    const dot = document.getElementById(`dayMgrTypeDot_${idx}`);
    if (!select || !label) return;
    const value = select.value || '개인방송';
    label.innerText = value;
    if (dot) dot.style.background = dayMgrTypeColor(value);
}

let openDayMgrTypeMenuEl = null;
let openDayMgrTypeIdx = null;
let openDayMgrTypeScrollTarget = null;
let openDayMgrTypeScrollHandler = null;

function closeAllDayMgrTypeDropdowns() {
    if (openDayMgrTypeScrollTarget && openDayMgrTypeScrollHandler) {
        openDayMgrTypeScrollTarget.removeEventListener('scroll', openDayMgrTypeScrollHandler);
    }
    openDayMgrTypeScrollTarget = null;
    openDayMgrTypeScrollHandler = null;
    if (openDayMgrTypeMenuEl) {
        openDayMgrTypeMenuEl.remove();
        openDayMgrTypeMenuEl = null;
    }
    if (openDayMgrTypeIdx !== null) {
        document.getElementById(`dayMgrTypeBtn_${openDayMgrTypeIdx}`)?.classList.remove('menu-open');
        openDayMgrTypeIdx = null;
    }
}

window.toggleDayMgrTypeDropdown = function(idx, e) {
    e && e.stopPropagation();
    const btn = document.getElementById(`dayMgrTypeBtn_${idx}`);
    const select = document.getElementById(`dayMgrType_${idx}`);
    if (!btn || !select) return;

    const alreadyOpen = openDayMgrTypeIdx === idx;
    closeAllDayMgrTypeDropdowns();
    if (alreadyOpen) return;

    const menu = document.createElement('div');
    menu.className = 'search-type-dropdown-menu event-type-dropdown-menu mgr-type-menu';
    menu.style.position = 'fixed';
    menu.style.zIndex = '11000';

    const types = getEditableScheduleTypes().map(type => type.key);
    if (select.value && !types.includes(select.value)) types.push(select.value);
    types.forEach(key => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'search-type-option' + (select.value === key ? ' active' : '');
        option.innerHTML = `
            <span class="search-type-option-dot" style="background:${dayMgrTypeColor(key)};"></span>
            <span class="search-type-option-label">${key}</span>
            <span class="search-type-option-check">✓</span>
        `;
        option.onclick = () => {
            select.value = key;
            updateDayMgrTypeDropdownUI(idx);
            closeAllDayMgrTypeDropdowns();
        };
        menu.appendChild(option);
    });

    document.body.appendChild(menu);

    const positionMenu = () => {
        const rect = btn.getBoundingClientRect();
        const viewportH = window.innerHeight;
        const menuHeight = Math.min(menu.offsetHeight || 320, 320);
        const spaceBelow = viewportH - rect.bottom;
        const openUpward = spaceBelow < menuHeight && rect.top > spaceBelow;

        menu.style.left = rect.left + 'px';
        menu.style.width = rect.width + 'px';
        menu.style.minWidth = '0';
        if (openUpward) {
            menu.style.top = 'auto';
            menu.style.bottom = (viewportH - rect.top + 6) + 'px';
        } else {
            menu.style.bottom = 'auto';
            menu.style.top = (rect.bottom + 6) + 'px';
        }
    };
    positionMenu();

    btn.classList.add('menu-open');
    openDayMgrTypeMenuEl = menu;
    openDayMgrTypeIdx = idx;

    // 목록을 스크롤하면 위치가 어긋나므로 스크롤 시 닫아준다.
    const scrollTarget = document.getElementById('dayManagerList');
    if (scrollTarget) {
        const handler = () => closeAllDayMgrTypeDropdowns();
        scrollTarget.addEventListener('scroll', handler, { passive: true });
        openDayMgrTypeScrollTarget = scrollTarget;
        openDayMgrTypeScrollHandler = handler;
    }
};

function saveTempValues(card, idx) {
    const item = dayManagerItems[idx];
    if (!card.querySelector('.mgr-title')) return;
    item.title = card.querySelector('.mgr-title').value;
    item.detail = card.querySelector('.mgr-detail').value;
    
    const activeBtn = card.querySelector('.mgr-ampm-btn.active');
    item.ampm = activeBtn ? activeBtn.innerText : '오전';
    
    item.hour = card.querySelector('.mgr-hour').value;
    item.min = card.querySelector('.mgr-min').value;
    item.startDate = card.querySelector('.mgr-start').value;
    item.endDate = card.querySelector('.mgr-end').value;
    item.type = card.querySelector('.mgr-type').value;
    const membersField = card.querySelector('.mgr-members-field');
    if (item.teamMode) {
        syncDayMgrTeamsFromField(item, membersField);
    } else {
        item.members = card.querySelector('.mgr-members').value;
    }
    item.imageUrl = card.querySelector('.mgr-image').value;
    const gameNameEl = card.querySelector('.mgr-gamename');
    item.gameName = gameNameEl ? gameNameEl.value : '';
}

window.moveDayManagerItem = function(idx, dir) {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= dayManagerItems.length) return;
    const temp = dayManagerItems[idx];
    dayManagerItems[idx] = dayManagerItems[targetIdx];
    dayManagerItems[targetIdx] = temp;
    renderDayManagerList();
}

window.removeDayManagerItem = function(idx) {
    dayManagerItems[idx].isDeleted = true;
    renderDayManagerList();
}

window.addDayManagerItem = function() {
    const cards = document.querySelectorAll('#dayManagerList > div');
    cards.forEach(card => saveTempValues(card, Number(card.dataset.itemIdx)));

    const hubangBox = document.getElementById('dayHubangDetail');
    let carriedDetail = '';
    if (window.currentDayGlobalType === '휴방' && !dayManagerItems.some(i => !i.isDeleted)) {
        carriedDetail = hubangBox.value;
        hubangBox.value = '';
    }

    dayManagerItems.forEach(i => i.isExpanded = false);
    dayManagerItems.push({
        id: null, title: '', detail: carriedDetail, time: '', type: '개인방송',
        ampm: '오후', hour: '', min: '',
        startDate: dayManagerFormattedDateId, endDate: dayManagerFormattedDateId,
        members: '', teams: [], teamMode: false, noticeLink: '', imageUrl: '', gameName: '',
        isExpanded: true, isDeleted: false
    });
    renderDayManagerList();
    setTimeout(() => {
        const list = document.getElementById('dayManagerList');
        if (list) list.scrollTop = list.scrollHeight;
    }, 50);
}

let dayMgrSteamTimers = {};
let dayMgrSteamTokens = {};

// 검색 결과를 리스트로 그려주는 부분 수정
window.onDayMgrGameNameInput = function(idx, inputEl) {
    const resultsBox = document.getElementById(`dayMgrGameResults_${idx}`);
    if (!inputEl || !resultsBox) return;

    const query = inputEl.value.trim();
    clearTimeout(dayMgrSteamTimers[idx]);

    if (!query) {
        resultsBox.style.display = 'none';
        resultsBox.innerHTML = '';
        return;
    }

    const myToken = (dayMgrSteamTokens[idx] || 0) + 1;
    dayMgrSteamTokens[idx] = myToken;
    resultsBox.style.display = 'block';
    resultsBox.innerHTML = '<div style="padding:10px 6px; font-size:12px; color:#94a3b8; font-weight:700;">검색 중...</div>';

    dayMgrSteamTimers[idx] = setTimeout(async () => {
        const { items, failed } = await searchSteamGames(query);
        if (myToken !== dayMgrSteamTokens[idx]) return;

        if (failed) {
            resultsBox.innerHTML = '<div style="padding:10px 6px; font-size:12px; color:#ef4444; font-weight:700;">검색 실패. 잠시 후 다시 시도해주세요.</div>';
            return;
        }
        if (!items.length) {
            resultsBox.innerHTML = '<div style="padding:10px 6px; font-size:12px; color:#94a3b8; font-weight:700;">검색 결과가 없습니다.</div>';
            return;
        }

        resultsBox.innerHTML = items.map(item => {
            const safeName = item.name.replace(/'/g, "\\'").replace(/"/g, '&quot;');
            const safeGenres = (item.genres || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
            const safeReviews = (item.reviews || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
            // 안정적인 Akamai 서버 이미지로 교체
            const imgUrl = item.image || `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${item.id || item.appid}/header.jpg`;
            
            return `
                <div class="steam-result-item" onclick="selectDayMgrSteamGame(${idx}, '${item.id || item.appid}', '${safeName}', '${imgUrl}', '${safeGenres}', '${safeReviews}')"
                     style="display:flex; align-items:center; gap:10px; padding:8px; border-radius:8px; cursor:pointer; transition:0.15s;"
                     onmouseover="this.style.background='#f3f4f6'" onmouseout="this.style.background='transparent'">
                    <img src="${imgUrl}" alt="${safeName}" style="width:60px; height:auto; border-radius:6px; flex-shrink:0;">
                    <div style="display:flex; flex-direction:column; gap:2px;">
                        <span style="font-size:13px; font-weight:800; color:#4E4942;">${item.name}</span>
                        <span style="font-size:11px; font-weight:700; color:#94a3b8;">${item.label || item.reviews || ''}</span>
                    </div>
                </div>
            `;
        }).join('');
    }, 450);
};

// 선택했을 때 일반 이미지 URL 칸을 건드리지 않고 독립적으로 저장
window.selectDayMgrSteamGame = function(idx, appid, name, image, genres, reviews) {
    const item = dayManagerItems[idx];
    if (item) { 
        item.gameName = name; 
        item.gameImage = image || `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`;
        item.gameGenres = genres || '';
        item.gameReviews = reviews || '';
        // 👇 스팀 상점 링크 추가!
        item.gameLink = appid === 'online' ? '' : `https://store.steampowered.com/app/${appid}`; 
    }

    const nameInput = document.getElementById(`dayMgrGameName_${idx}`);
    if (nameInput) nameInput.value = name;

    // 게임 전용 미리보기 카드 업데이트
    const previewBox = document.getElementById(`dayMgrGamePreview_${idx}`);
    if (previewBox) {
        previewBox.style.display = 'flex';
        document.getElementById(`dayMgrGameImgPreview_${idx}`).src = item.gameImage;
        document.getElementById(`dayMgrGameNameText_${idx}`).innerText = item.gameName;
        document.getElementById(`dayMgrGameGenresText_${idx}`).innerText = item.gameGenres ? `📂 ${item.gameGenres}` : '';
        document.getElementById(`dayMgrGameReviewsText_${idx}`).innerText = item.gameReviews ? `⭐ ${item.gameReviews}` : '';
    }

    const resultsBox = document.getElementById(`dayMgrGameResults_${idx}`);
    if (resultsBox) { resultsBox.style.display = 'none'; resultsBox.innerHTML = ''; }

    showToast(`'${name}' 게임 정보를 추가했습니다.`);
};

// 게임 지우기 버튼 함수 추가
window.clearDayMgrGame = function(idx) {
    const item = dayManagerItems[idx];
    if (item) {
        // 👇 gameLink 지우기 추가!
        item.gameName = ''; item.gameImage = ''; item.gameGenres = ''; item.gameReviews = ''; item.gameLink = '';
    }
    const nameInput = document.getElementById(`dayMgrGameName_${idx}`);
    if (nameInput) nameInput.value = '';
    
    const previewBox = document.getElementById(`dayMgrGamePreview_${idx}`);
    if (previewBox) previewBox.style.display = 'none';
};

document.addEventListener('click', function(e) {
    document.querySelectorAll('[id^="dayMgrGameResults_"]').forEach(box => {
        const idx = box.id.replace('dayMgrGameResults_', '');
        const pairedInput = document.getElementById(`dayMgrGameName_${idx}`);
        if (!box.contains(e.target) && e.target !== pairedInput) {
            box.style.display = 'none';
        }
    });
});

window.uploadDayManagerImg = async function(input, idx) {
    if (input.files && input.files[0]) {
        try {
            showToast('이미지 업로드 중...');
            const formData = new FormData();
            formData.append("file", input.files[0]);
            formData.append("upload_preset", "ml_default");
            const res = await fetch(`https://api.cloudinary.com/v1_1/gho9zazj/image/upload`, { method: "POST", body: formData });
            const data = await res.json();
            if (data.secure_url) {
                dayManagerItems[idx].imageUrl = data.secure_url;
                document.getElementById(`dayMgrImg_${idx}`).value = data.secure_url;
                showToast('업로드 완료');
            }
        } catch(e) { showToast('업로드 실패'); }
    }
}

window.saveDayManager = async function() {
    if (!isAdmin) return;

    const cards = document.querySelectorAll('#dayManagerList > div');
    cards.forEach(card => { saveTempValues(card, Number(card.dataset.itemIdx)); });

    // 제목 없이 상세내용만 적은 일정은 휴방(일정 없음)일 때만 저장할 수 있습니다.
    const liveItems = dayManagerItems.filter(item => !item.isDeleted);
    const untitledDetails = liveItems.filter(item => !(item.title || '').trim() && (item.detail || '').trim());
    const hasTitledItem = liveItems.some(item => (item.title || '').trim());
    const isHubangOnly = window.currentDayGlobalType === '휴방' && !hasTitledItem;
    if (untitledDetails.length && !isHubangOnly) {
        showToast('일정 제목을 입력해주세요.');
        return;
    }
    const hubangDetail = isHubangOnly
        ? [document.getElementById('dayHubangDetail').value, ...untitledDetails.map(item => item.detail)]
            .map(text => text.trim()).filter(Boolean).join('\n\n')
        : '';

    const btn = document.querySelector('#dayManagerModal button[onclick="saveDayManager()"]');
    if (btn) { btn.innerText = '저장 중...'; btn.disabled = true; }
    
    let gHour = document.getElementById('dayGlobalHour').value.trim();
    let gMin = document.getElementById('dayGlobalMin').value.trim();
    let gAmpm = document.getElementById('dayGlobalAmpm') ? document.getElementById('dayGlobalAmpm').value : '오후';
    let globalTimeStr = '';
    if (window.currentDayGlobalType === '뱅온' && (gHour || gMin)) {
        let h = parseInt(gHour) || 0;
        if (gAmpm === '오후' && h < 12) h += 12;
        if (gAmpm === '오전' && h === 12) h = 0;
        globalTimeStr = `${String(h).padStart(2, '0')}:${(gMin || '0').padStart(2, '0')}`;
    }

    try {
        const promises = [];
        const validItems = dayManagerItems.filter(item =>
            !item.isDeleted && item.title && item.title.trim() !== ''
        );
        const sortedValidItems = sortTimedItemsKeepingUntimedPositions(validItems);
        const orderByItem = new Map(sortedValidItems.map((item, index) => [item, index]));
        
        window.currentDummyGlobalIds.forEach(id => {
            promises.push(deleteDoc(doc(db, 'events', id)));
        });
        
        for (let i = 0; i < dayManagerItems.length; i++) {
            const item = dayManagerItems[i];
            const isTitleEmpty = !item.title || item.title.trim() === '';
            if (item.isDeleted || isTitleEmpty) {
                if (item.originalId) promises.push(deleteDoc(doc(db, 'events', item.originalId)));
            } else {
                let timeStr = '';
                if (item.hour || item.min) {
                    let h = parseInt(item.hour) || 0;
                    if (item.ampm === '오후' && h < 12) h += 12;
                    if (item.ampm === '오전' && h === 12) h = 0;
                    timeStr = `${String(h).padStart(2, '0')}:${String(item.min || 0).padStart(2, '0')}`;
                }

                // 팀 모드: 비어 있는 팀은 버리고, members는 모든 팀 멤버를 합친 목록으로 함께 저장
                const teamsToSave = item.teamMode
                    ? normalizeEventTeams(item.teams).filter(team => team.name || team.icon || team.members.length)
                    : [];
                const membersToSave = item.teamMode ? flattenTeamMembers(teamsToSave).join(',') : (item.members || '');

                const data = {
                    title: item.title.trim(), detail: (item.detail || '').trim(), time: timeStr, type: item.type || '개인방송',
                    members: membersToSave, teams: teamsToSave, imageUrl: item.imageUrl || '',
                    gameName: item.gameName || '',
                    gameImage: item.gameImage || '',
                    gameGenres: item.gameGenres || '',
                    gameReviews: item.gameReviews || '',
                    gameLink: item.gameLink || '',
                    startDate: item.startDate || dayManagerFormattedDateId, endDate: item.endDate || dayManagerFormattedDateId,
                    dateId: item.startDate || dayManagerFormattedDateId, order: orderByItem.get(item),
                    dayGlobalType: window.currentDayGlobalType, dayGlobalTime: globalTimeStr
                };
                
                if (item.originalId) { promises.push(setDoc(doc(db, 'events', item.originalId), data)); }
                else {
                    const customDocId = `${data.startDate}_${data.title.replace(/\//g, '-')}_${new Date().getTime()}`;
                    promises.push(setDoc(doc(db, 'events', customDocId), data));
                }
            }
        }
        
        if (validItems.length === 0) {
            let fallbackTitle = window.currentDayGlobalType === '휴방' ? (document.getElementById('dayHubangTitle').value.trim() || '휴방') : '일정미정';
            let fallbackType = window.currentDayGlobalType === '휴방' ? '휴방' : '미확정';
            
            const dummyData = {
                title: fallbackTitle, type: fallbackType, isDummyGlobal: true, time: globalTimeStr,
                detail: hubangDetail,
                dayGlobalType: window.currentDayGlobalType, dayGlobalTime: globalTimeStr,
                startDate: dayManagerFormattedDateId, endDate: dayManagerFormattedDateId,
                dateId: dayManagerFormattedDateId, order: -1
            };
            const customDocId = `${dayManagerFormattedDateId}_global_${new Date().getTime()}`;
            promises.push(setDoc(doc(db, 'events', customDocId), dummyData));
        }
        
        await Promise.all(promises);
        await updateDbStatus();
        loadedMonths.clear(); events = {};
        await ensureMonthsLoadedForDate(currentDate);
        renderCalendar();
        closeModal('dayManagerModal');
        showToast('일정이 저장되었습니다.');
    } catch (error) { showToast('저장 중 오류가 발생했습니다.'); } finally { if (btn) { btn.innerText = '저장'; btn.disabled = false; } }
}

window.deleteAllDayManagerItems = async function() {
    if (!isAdmin) return;
    const hasVisibleItems = dayManagerItems.some(item => !item.isDeleted);
    if (!hasVisibleItems) { showToast('삭제할 일정이 없습니다.'); return; }
    if (!confirm('이 날짜의 모든 일정과 공지사항을 일괄 삭제하시겠습니까?')) return;

    dayManagerItems.forEach(item => { item.isDeleted = true; });

    document.getElementById('dayGlobalHour').value = '';
    document.getElementById('dayGlobalMin').value = '';
    document.getElementById('dayHubangTitle').value = '휴방';
    document.getElementById('dayHubangDetail').value = '';
    window.setDayGlobalAmpm('오후');
    setDayGlobalType('뱅온');

    renderDayManagerList();
    await window.saveDayManager();
}

function renderCalendar() {
    const grid = document.getElementById('calendarGrid');
    if(!grid) return;
    grid.innerHTML = '';
    const isMobile = window.innerWidth < 1050;
    
    const allEventsRaw = [];
    const seenIds = new Set();
    Object.values(events).flat().forEach(ev => {
        if (!seenIds.has(ev.id)) { seenIds.add(ev.id); allEventsRaw.push(ev); }
    });

    if (isMobile) {
        grid.className = 'calendar-grid weekly-view';
        const target = new Date(currentDate);
        const dayNum = target.getDay();
        const diff = target.getDate() - dayNum + (dayNum === 0 ? -6 : 1);
        const monday = new Date(target.setDate(diff));
        
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        const monthDisplay = document.getElementById('monthDisplay');
        if (monthDisplay) {
            monthDisplay.innerText = (monday.getMonth() + 1) + '.' + String(monday.getDate()).padStart(2, '0') + ' ~ ' + (sunday.getMonth() + 1) + '.' + String(sunday.getDate()).padStart(2, '0');
        }
        
        const yoils = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
        const yoilColors = ['', '', '', '', '', 'text-blue-500', 'text-red-500'];
        
        for (let i = 0; i < 7; i++) {
            const dayDate = new Date(monday);
            dayDate.setDate(monday.getDate() + i);
            dayDate.setHours(0,0,0,0); 

            const num = dayDate.getDate(); const m = dayDate.getMonth() + 1; const y = dayDate.getFullYear();
            const dateId = `${y}-${m}-${num}`;
            
            const row = document.createElement('div'); row.className = 'week-row'; row.dataset.dateId = dateId;
            const isToday = dayDate.getDate() === new Date().getDate() && dayDate.getMonth() === new Date().getMonth() && dayDate.getFullYear() === new Date().getFullYear();
            if (isToday) row.classList.add('today-row');
            
            if (isAdmin) row.oncontextmenu = (e) => { e.preventDefault(); openDayManager(dateId); };

            row.onclick = (e) => {
                showDayInfo(dateId, todaysEvents);
            };
            
            const dayLabel = document.createElement('div'); dayLabel.className = 'week-day-label';
            const dayName = document.createElement('div'); dayName.className = `week-day-name ${yoilColors[i] || ''}`; dayName.innerText = yoils[i];
            const dayNumber = document.createElement('div'); dayNumber.className = `week-day-num`; dayNumber.innerText = num;
            dayLabel.appendChild(dayName); dayLabel.appendChild(dayNumber);

            const todaysEvents = allEventsRaw.filter(ev => {
                const start = new Date(ev.startDate || ev.dateId); 
                const end = new Date(ev.endDate || ev.dateId);
                start.setHours(0, 0, 0, 0); 
                end.setHours(0, 0, 0, 0);
                return dayDate >= start && dayDate <= end;
            });

            todaysEvents.sort((a, b) => {
                const startA = new Date(a.startDate || a.dateId).getTime(); 
                const startB = new Date(b.startDate || b.dateId).getTime();
                if (startA !== startB) return startA - startB;
                return (a.order ?? 9999) - (b.order ?? 9999);
            });

            let dayGlobalTime = '';
            let dayGlobalType = '';
            todaysEvents.forEach(ev => {
                if (ev.dayGlobalType) dayGlobalType = ev.dayGlobalType;
                if (ev.dayGlobalTime) dayGlobalTime = ev.dayGlobalTime;
            });

            const eventsDiv = document.createElement('div'); eventsDiv.className = 'week-events';
            const displayEvents = todaysEvents.filter(ev => ev.title !== '일정미정');            if (displayEvents.length > 0) {
                        displayEvents.forEach((ev, idx) => {
                            const isLong = ev.startDate && ev.endDate && (new Date(ev.endDate) > new Date(ev.startDate));
                            const typeClass = (ev.type || '개인방송').replace(/\s+/g, '');
                            const item = document.createElement('div');
                            item.className = `event-tag ${scheduleTypeCssName(ev.type)}${isLong ? ' long-term' : ''}`;
                            
                            item.onclick = (e) => { e.stopPropagation(); showDayInfo(dateId, todaysEvents, ev.id); };
                            if (isAdmin) item.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); openDayManager(dateId, ev.id); };
                            
                            if (ev.time) { item.innerHTML = `<span class="event-time-badge">${formatTime12h(ev.time)}</span><div>${ev.title}</div>`; } 
                            else { item.innerHTML = `<div>${ev.title}</div>`; }
                            eventsDiv.appendChild(item);
                        });
                    } else { 
                        eventsDiv.innerHTML = "<div class='empty-event-card'>오늘은 일정이 없습니다.</div>"; 
                    }
            row.appendChild(dayLabel); row.appendChild(eventsDiv); grid.appendChild(row);
            
            if (dayGlobalType === '뱅온' && dayGlobalTime) {
                dayLabel.classList.add('has-bangon');
                dayLabel.insertAdjacentHTML('beforeend', `<div class="week-bangon-time" style="font-size:11px; color:inherit; font-weight:900; margin-top:4px;">${formatTime12h(dayGlobalTime)}</div>`);
            }
        }
        } else { 
        grid.className = 'calendar-grid';
        grid.className = 'calendar-grid';
// 기존 코드(grid.innerHTML = ...)를 찾아 아래 코드로 교체
        grid.innerHTML = `
            <div class="day-label">MON</div>
            <div class="day-label">TUE</div>
            <div class="day-label">WED</div>
            <div class="day-label">THU</div>
            <div class="day-label">FRI</div>
            <div class="day-label sat">SAT</div>
            <div class="day-label sun">SUN</div>
        `;
        const y = currentDate.getFullYear(); const m = currentDate.getMonth();
        const monthDisplay = document.getElementById('monthDisplay');
        if (monthDisplay) monthDisplay.innerText = `${m + 1}월`;
        
        const firstDay = new Date(y, m, 1); const lastDay = new Date(y, m + 1, 0);
        const startIdx = (firstDay.getDay() + 6) % 7;
        
        for (let i = startIdx; i > 0; i--) { const tempD = new Date(y, m, 1 - i); createDay(tempD.getDate(), false, [], tempD); }
        for (let i = 1; i <= lastDay.getDate(); i++) {
            const d = new Date(y, m, i);
            const todaysEvents = allEventsRaw.filter(ev => {
                const start = new Date(ev.startDate || ev.dateId); const end = new Date(ev.endDate || ev.dateId);
                start.setHours(0,0,0,0); end.setHours(0,0,0,0);
                return d >= start && d <= end;
            });
            todaysEvents.sort((a, b) => {
                const startA = new Date(a.startDate || a.dateId).getTime(); const startB = new Date(b.startDate || b.dateId).getTime();
                if (startA !== startB) return startA - startB;
                return (a.order ?? 9999) - (b.order ?? 9999);
            });
            createDay(i, true, todaysEvents, d); 
        }
        const totalDays = startIdx + lastDay.getDate();
        const nextDays = (7 - (totalDays % 7)) % 7;
        for (let i = 1; i <= nextDays; i++) {
            const tempD = new Date(y, m + 1, i);
            createDay(tempD.getDate(), false, [], tempD);
        }
    }
    applyDraggable(); updateAdminUI(); updateSummary();
}

function applyDraggable() {
    document.querySelectorAll('.event-container, .week-events').forEach(el => {
        if (isAdmin) {
            if (!el.sortableInstance && window.Sortable) {
                el.sortableInstance = new Sortable(el, {
                    animation: 150, ghostClass: 'dragging-ghost', fallbackOnBody: true, delay: 200, delayOnTouchOnly: true, fallbackTolerance: 5,
                    group: 'danz-calendar-events', // 날짜(컨테이너) 간 드래그 이동 허용
                    onStart: function(evt) { evt.item.style.height = evt.item.offsetHeight + 'px'; },
                    onEnd: async function (evt) { // async 추가
                        evt.item.style.height = '';
                        const fromDateId = evt.from.closest('.day')?.dataset.dateId || evt.from.closest('.week-row')?.dataset.dateId;
                        const toDateId = evt.to.closest('.day')?.dataset.dateId || evt.to.closest('.week-row')?.dataset.dateId;
                        const docId = evt.item.dataset.id;

                        if (fromDateId && toDateId && fromDateId !== toDateId && docId) {
                            // 다른 날짜로 드롭됨 -> 일정의 날짜 자체를 변경
                            await moveEventToDate(docId, fromDateId, toDateId);
                        } else if (toDateId) {
                            // 같은 날짜 안에서 순서만 변경됨
                            modifiedDates.add(toDateId);
                            // 드래그가 끝나면 즉시 서버에 순서 저장
                            await saveAllModifiedOrders();
                        }
                    }
                });
            }
        } else {
            if (el.sortableInstance) { el.sortableInstance.destroy(); el.sortableInstance = null; }
        }
    });
}

// 일정을 다른 날짜로 드래그 앤 드롭했을 때, 시작일/종료일을 이동시켜 서버에 반영합니다.
// (여러 날에 걸친 일정은 드래그한 칸을 기준으로 전체 기간을 그대로 이동시킵니다.)
async function moveEventToDate(docId, sourceDateId, targetDateId) {
    // 메모리에 로드된 events 객체에서 해당 일정을 찾습니다 (어느 날짜 키에 들어있는지도 함께 파악).
    let ev = null; let oldKey = null;
    for (const key of Object.keys(events)) {
        const idx = events[key].findIndex(e => e.id === docId);
        if (idx !== -1) { ev = events[key][idx]; oldKey = key; break; }
    }
    if (!ev) { renderCalendar(); return; }

    const parseDateId = (idStr) => {
        const p = idStr.split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2]);
    };
    const pad = (n) => String(n).padStart(2, '0');
    const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    const sourceDay = parseDateId(sourceDateId);
    const targetDay = parseDateId(targetDateId);
    const deltaDays = Math.round((targetDay - sourceDay) / 86400000);
    if (!deltaDays) return;

    const oldStart = new Date(ev.startDate || ev.dateId);
    const oldEnd = new Date(ev.endDate || ev.dateId);
    const newStart = new Date(oldStart); newStart.setDate(newStart.getDate() + deltaDays);
    const newEnd = new Date(oldEnd); newEnd.setDate(newEnd.getDate() + deltaDays);

    const newStartStr = fmt(newStart);
    const newEndStr = fmt(newEnd);

    // 1. 메모리에 있는 events 데이터를 즉시 갱신합니다.
    //    (달력 화면뿐 아니라 일정관리(day manager) 등 events를 참조하는 다른 화면에도 바로 반영되도록,
    //     서버 응답을 기다리지 않고 먼저 로컬 데이터를 옮겨줍니다.)
    ev.startDate = newStartStr;
    ev.endDate = newEndStr;
    ev.dateId = newStartStr;
    if (oldKey) events[oldKey] = events[oldKey].filter(e => e.id !== docId);
    if (!events[newStartStr]) events[newStartStr] = [];
    events[newStartStr].push(ev);

    renderCalendar();
    modifiedDates.add(sourceDateId);
    modifiedDates.add(targetDateId);

    try {
        // 2. 서버(Firestore)에도 날짜 변경을 반영합니다.
        await updateDoc(doc(db, 'events', docId), { startDate: newStartStr, endDate: newEndStr, dateId: newStartStr });
        // 3. 이동한 날짜/원래 날짜의 카드 순서(order)도 함께 정리해서 저장합니다.
        await saveAllModifiedOrders();
        // 4. 다음에 새로고침하거나 다른 달로 이동할 때 서버 최신 데이터를 다시 받아오도록 캐시를 비웁니다.
        loadedMonths.clear();
    } catch (error) {
        console.error('일정 이동 오류:', error);
        showToast('일정 이동 중 오류가 발생했습니다. 새로고침 후 다시 확인해주세요.');
    }
}

function createDay(num, isCurr, dayEvents = [], dayDate) {
    let dayGlobalTime = '';
    let dayGlobalType = '';
    dayEvents.forEach(ev => {
        if (ev.dayGlobalType) dayGlobalType = ev.dayGlobalType;
        if (ev.dayGlobalTime) dayGlobalTime = ev.dayGlobalTime;
    });

    const dateId = `${dayDate.getFullYear()}-${dayDate.getMonth() + 1}-${num}`;
    const div = document.createElement('div'); div.dataset.dateId = dateId; div.className = 'day' + (isCurr ? '' : ' not-current');
    const numDiv = document.createElement('div'); numDiv.className = 'day-num';
    const today = new Date();
    const isToday = isCurr && today.getDate() === dayDate.getDate() && today.getMonth() === dayDate.getMonth() && today.getFullYear() === dayDate.getFullYear();
    
    let globalUI = '';
    if (isCurr) {
        if (dayGlobalType === '뱅온' && dayGlobalTime) {
            globalUI = `<span style="margin-left:auto; font-size:13px; color:inherit; font-weight:900;">${formatTime12h(dayGlobalTime)}</span>`;
        }
    }
    numDiv.innerHTML = (isCurr ? (isToday ? `<span class="today-circle">${num}</span>` : num) : '') + globalUI;
    div.appendChild(numDiv);
    const evCont = document.createElement('div'); evCont.className = 'event-container';
    const displayEvents = dayEvents.filter(ev => ev.title !== '일정미정');
    if (isCurr && displayEvents.length > 0) {
        const isDense = displayEvents.length >= 3; // 일정이 3개 이상인지 확인

        displayEvents.forEach((ev, idx) => {
            const isLong = ev.startDate && ev.endDate && (new Date(ev.endDate) > new Date(ev.startDate));
            const tag = document.createElement('div');
            tag.className = `event-tag ${scheduleTypeCssName(ev.type)}${isLong ? ' long-term' : ''}`; tag.dataset.id = ev.id;
            tag.style.position = 'relative';

if (isDense) {
            if (ev.time) {
                // 💡 시간이 있는 경우: 제목은 가운데 정렬, 시간은 오른쪽에 배치
                tag.innerHTML = `
                    <span style="display: flex !important; width: 100% !important; justify-content: space-between !important; align-items: center !important; gap: 6px !important; padding: 0 !important; margin: 0 !important;">
                        <span style="display: block !important; text-align: center !important; overflow: hidden; word-break: break-word; white-space: pre-wrap !important; flex: 1 1 auto !important; line-height: 1.3;">${ev.title}</span>
                        <span class="event-time-badge" style="position: static !important; flex-shrink: 0 !important; margin: 0 !important; font-size: 10px; line-height: 1;">${formatTime12h(ev.time)}</span>
                    </span>
                `;
            } else {
                // 💡 시간이 없는 경우: 제목을 가운데 정렬로 배치하며 줄바꿈 허용
                tag.innerHTML = `
                    <span style="display: block !important; width: 100% !important; text-align: center !important; overflow: hidden; word-break: break-word; white-space: pre-wrap !important; line-height: 1.3;">${ev.title}</span>
                `;
            }
            } else {
                // 💡 일정이 1~2개일 때: 기존 방식 유지 (가운데 정렬, 시간 우측 상단 뱃지)
                tag.innerHTML = `${ev.time ? `<span class="event-time-badge" style="position: absolute; top: 3px; right: 6px; left: auto; margin: 0; font-size: 10px; line-height: 1;">${formatTime12h(ev.time)}</span>` : ''}<div style="flex: 1; text-align: center !important; width: 100%; line-height: 1.3; word-break: break-word; white-space: pre-wrap !important;">${ev.title}</div>`;
            }

            tag.onclick = (e) => {
                e.stopPropagation();
                showDayInfo(dateId, dayEvents, ev.id);
            };
            
            evCont.appendChild(tag);
        });
    }
    div.appendChild(evCont);
    
    if (isCurr && isAdmin) div.oncontextmenu = (e) => { e.preventDefault(); openDayManager(dateId); };

    if (isCurr) {
        div.onclick = (e) => {
            showDayInfo(dateId, dayEvents);
        };
    }
    document.getElementById('calendarGrid').appendChild(div);
}

function showInfo(id, idx) {
    const ev = events[id]?.[idx];
    if (!ev) return;
    showInfoByEvent(ev);
}

function showInfoByEvent(ev) {
    if (!ev) return;
    const titleEl = document.getElementById('infoTitle');
    if (titleEl) titleEl.innerText = ev.title || '';
    
    const timeEl = document.getElementById('infoTime'); 
    
    if (timeEl) {
        timeEl.innerHTML = '';
        timeEl.style.display = 'none';
    }
    
    const infoImageContainer = document.getElementById('infoImageContainer');
    if(infoImageContainer) {
        infoImageContainer.innerHTML = '';
        if (ev.imageUrl) {
            infoImageContainer.style.display = '';
            const img = document.createElement('img'); img.src = ev.imageUrl; img.alt = ev.title; img.className = 'info-image';
            img.onload = () => { infoImageContainer.innerHTML = ''; infoImageContainer.appendChild(img); };
            img.onerror = () => { infoImageContainer.innerHTML = `<a class="info-link" href="${ev.imageUrl}" target="_blank" rel="noopener noreferrer">이미지 보기</a>`; };
            infoImageContainer.appendChild(img);
        } else {
            infoImageContainer.style.display = 'none';
        }
    }

    const profs = document.getElementById('infoProfiles');
    if (profs) {
        const profilesHtml = buildEventProfilesHtml(ev, 'modal');
        profs.innerHTML = profilesHtml;
        profs.style.display = profilesHtml ? '' : 'none';
    }

    const modal = document.getElementById('infoModal'); if(modal) modal.style.display = 'flex';
}

function updateSummary() {
    const cont = document.getElementById('summaryContent'); 
    if(!cont) return;
    cont.innerHTML = '';

    const todayLocal = new Date();
    todayLocal.setHours(0, 0, 0, 0);
    
    // 오늘 날짜의 dateId 생성 (showDayInfo에 전달하기 위함)
    const dateId = `${todayLocal.getFullYear()}-${todayLocal.getMonth() + 1}-${todayLocal.getDate()}`;

    const allEventsRaw = [];
    const seenIds = new Set();
    Object.values(events).flat().forEach(ev => {
        if (!seenIds.has(ev.id)) { seenIds.add(ev.id); allEventsRaw.push(ev); }
    });

    const todaysEvents = allEventsRaw.filter(ev => {
        const start = new Date(ev.startDate || ev.dateId); 
        const end = new Date(ev.endDate || ev.dateId);
        start.setHours(0, 0, 0, 0); end.setHours(0, 0, 0, 0);
        return todayLocal >= start && todayLocal <= end;
    });

    todaysEvents.sort((a, b) => {
        const startA = new Date(a.startDate || a.dateId).getTime(); 
        const startB = new Date(b.startDate || b.dateId).getTime();
        if (startA !== startB) return startA - startB;
        return (a.order ?? 9999) - (b.order ?? 9999);
    });

    const displayEvents = todaysEvents.filter(ev => ev.title !== '일정미정');

    // 월간 달력의 날짜 오른쪽에 표시되는 뱅온시간을 TODAY 헤더에도 동일하게 표시합니다.
    const todayBangonTime = document.getElementById('todayBangonTime');
    if (todayBangonTime) {
        const globalSchedule = todaysEvents.find(ev => ev.dayGlobalType === '뱅온' && ev.dayGlobalTime);
        todayBangonTime.textContent = globalSchedule ? formatTime12h(globalSchedule.dayGlobalTime) : '';
        todayBangonTime.style.display = globalSchedule ? 'inline' : 'none';
    }

    if (displayEvents.length > 0) {
        displayEvents.forEach((ev, idx) => {
            const item = document.createElement('div'); 
            const typeClass = scheduleTypeCssName(ev.type || '개인방송');
            
            item.className = `summary-item ${typeClass}`; 
            
            // 💡 이 부분이 변경되었습니다! 개별 일정(showInfoByEvent) -> 통합 일정(showDayInfo)
            item.onclick = () => showDayInfo(dateId, todaysEvents, ev.id);
            
            item.innerHTML = `<span style="flex: 1; text-align: left; font-weight: 800; white-space: normal; word-break: break-word;">${ev.title}</span>${ev.time ? `<span class="summary-time-badge">${formatTime12h(ev.time)}</span>` : ''}`;
            cont.appendChild(item);
        });
    } else { 
        cont.innerHTML = "<p style='text-align: center; color: #A09586; font-weight: 800; padding: 20px 0; width: 100%;'>오늘은 일정이 없습니다.</p>"; 
    }

    // updateSummary()가 목록을 새로 그리므로, 생방송 카드가 있었다면 다시 맨 위에 붙여줍니다.
    renderLiveBroadcastCard();
}

// 현재 생방송 정보(제목/썸네일)를 저장해두는 전역 상태입니다.
let currentSoopLiveInfo = null;
const LIVE_CARD_DISMISSED_KEY = 'danz_dismissed_live_broad_no';
const LIVE_STARTED_AT_KEY = 'danz_live_started_at';

function toLiveStartTimestamp(value) {
    let timestamp = null;
    if (typeof value === 'number') {
        timestamp = value > 1e12 ? value : value * 1000;
    } else if (typeof value === 'string') {
        if (/^\d{13}$/.test(value)) timestamp = Number(value);
        else if (/^\d{10}$/.test(value)) timestamp = Number(value) * 1000;
        else {
            const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
            timestamp = match
                ? Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] || '00'}+09:00`)
                : Date.parse(value);
        }
    }
    const age = Date.now() - timestamp;
    return Number.isFinite(timestamp) && age >= -300000 && age <= 60 * 86400000 ? timestamp : null;
}

function extractLiveStartTimestamp(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 5) return null;
    if (Array.isArray(node)) {
        for (const value of node) {
            const found = extractLiveStartTimestamp(value, depth + 1);
            if (found) return found;
        }
        return null;
    }
    for (const key of Object.keys(node)) {
        if (!/start|begin|open/i.test(key)) continue;
        const timestamp = toLiveStartTimestamp(node[key]);
        if (timestamp) return timestamp;
    }
    for (const value of Object.values(node)) {
        if (value && typeof value === 'object') {
            const found = extractLiveStartTimestamp(value, depth + 1);
            if (found) return found;
        }
    }
    return null;
}

function resolveLiveStartedAt(data, broadNo) {
    const exactTimestamp = extractLiveStartTimestamp(data);
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LIVE_STARTED_AT_KEY) || 'null'); }
    catch (error) { saved = null; }

    const startedAt = exactTimestamp
        || (saved?.broadNo === String(broadNo) ? Number(saved.startedAt) : Date.now());
    try {
        localStorage.setItem(LIVE_STARTED_AT_KEY, JSON.stringify({ broadNo: String(broadNo), startedAt }));
    } catch (error) { /* 저장소 사용 불가 시 현재 세션의 값만 사용합니다. */ }
    return startedAt;
}

function formatLiveElapsed(startedAt) {
    if (!startedAt) return '';
    const totalMinutes = Math.max(0, Math.floor((Date.now() - startedAt) / 60000));
    if (totalMinutes < 1) return '방금 방송 시작';
    if (totalMinutes < 60) return `${totalMinutes}분째 방송 중`;
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}시간${minutes ? ` ${minutes}분` : ''}째 방송 중`;
}

function updateLiveElapsedLabel() {
    const label = document.getElementById('liveBroadcastElapsed');
    if (label && currentSoopLiveInfo) label.textContent = formatLiveElapsed(currentSoopLiveInfo.startedAt);
}

function getDismissedLiveBroadNo() {
    try { return localStorage.getItem(LIVE_CARD_DISMISSED_KEY) || ''; }
    catch (error) { return ''; }
}

function setDismissedLiveBroadNo(broadNo) {
    try { localStorage.setItem(LIVE_CARD_DISMISSED_KEY, String(broadNo || '')); }
    catch (error) { /* 저장소를 사용할 수 없어도 현재 화면에서는 닫히도록 둡니다. */ }
}

function clearDismissedLiveBroadNo() {
    try { localStorage.removeItem(LIVE_CARD_DISMISSED_KEY); }
    catch (error) { /* 저장소를 사용할 수 없는 환경은 조용히 무시합니다. */ }
}

window.closeLiveBroadcastCard = function(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    if (currentSoopLiveInfo?.broadNo) setDismissedLiveBroadNo(currentSoopLiveInfo.broadNo);
    document.getElementById('liveBroadcastCard')?.remove();
};

function reopenLiveBroadcastCard() {
    if (!currentSoopLiveInfo) return;
    clearDismissedLiveBroadNo();
    renderLiveBroadcastCard();
}

// SOOP 채널의 공개 상태를 주기적으로 확인해 TODAY 헤더의 LIVE 표시와
// 오늘 일정 상단의 방송 카드(제목/썸네일)를 갱신합니다.
async function updateSoopLiveStatus() {
    const statusLink = document.getElementById('soopLiveStatus');
    if (!statusLink) return;

    try {
        const response = await fetch('https://chapi.sooplive.co.kr/api/kirababy2/station', { cache: 'no-store' });
        if (!response.ok) throw new Error('SOOP 상태 조회 실패');

        const data = await response.json();
        const broad = data?.broad || data?.broad_info || data?.station?.broad;
        const broadNo = broad?.broad_no ?? data?.broad_no;
        const isLive = Boolean(broadNo) && String(broadNo) !== '0';
        statusLink.classList.toggle('is-live', isLive);

        if (isLive) {
            const title = broad?.broad_title || broad?.title || data?.broad_title || '방송 중';
            let thumb = broad?.broad_thumb || broad?.broad_img || data?.broad_thumb || null;
            if (thumb && thumb.startsWith('//')) thumb = 'https:' + thumb;
            if (!thumb) thumb = `https://liveimg.sooplive.com/m/${broadNo}`; // SOOP 표준 썸네일 URL 규칙 (.com 도메인, 확장자/쿼리 없음 확인됨)
            const startedAt = resolveLiveStartedAt(data, broadNo);
            currentSoopLiveInfo = { title, thumb, broadNo, startedAt, url: `https://play.sooplive.com/kirababy2/${broadNo}` };
        } else {
            currentSoopLiveInfo = null;
        }
    } catch (error) {
        // 네트워크 또는 SOOP 측 응답 오류 시에는 오프라인 색상으로 유지합니다.
        statusLink.classList.remove('is-live');
        currentSoopLiveInfo = null;
    }

    renderLiveBroadcastCard();
}

// 오늘 일정(#summaryContent) 맨 위에 현재 생방송 카드(썸네일 + 제목)를 표시/제거합니다.
function renderLiveBroadcastCard() {
    const cont = document.getElementById('summaryContent');
    if (!cont) return;

    let card = document.getElementById('liveBroadcastCard');

    const isDismissed = currentSoopLiveInfo
        && getDismissedLiveBroadNo() === String(currentSoopLiveInfo.broadNo);

    if (currentSoopLiveInfo && !isDismissed) {
        const escapeHtml = (val = '') => String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

        if (!card) {
            card = document.createElement('a');
            card.id = 'liveBroadcastCard';
            card.className = 'live-broadcast-card';
            card.target = '_blank';
            card.rel = 'noopener';
        }
        card.href = currentSoopLiveInfo.url;
        card.innerHTML = `
            <button type="button" class="live-broadcast-close" aria-label="라이브 말풍선 닫기" title="닫기" onclick="closeLiveBroadcastCard(event)">×</button>
            <div class="live-broadcast-thumb-wrap">
                <img class="live-broadcast-thumb" src="${escapeHtml(currentSoopLiveInfo.thumb)}" alt="방송 썸네일" onerror="this.style.display='none'">
                <span id="liveBroadcastElapsed" class="live-broadcast-elapsed">${escapeHtml(formatLiveElapsed(currentSoopLiveInfo.startedAt))}</span>
            </div>
            <div class="live-broadcast-info">
                <span class="live-broadcast-title">${escapeHtml(currentSoopLiveInfo.title)}</span>
            </div>`;
        cont.prepend(card);
    } else if (card) {
        card.remove();
    }
}

window.toggleUpBoard = function() {
    const upPanel = document.getElementById('upPanel');
    
    // 열려있던 패널이 있다면 닫기
    if (upPanel) upPanel.classList.remove('open', 'show-sheet');
    
    updateBoardButtonsState();
    
    // 패널(업보드)을 열지 않고 바로 랭킹 팝업 실행
    window.openUpDirectRanking();
};

window.openUpInput = function() {
    if (!isAdmin) return;
    
    // 추가 모드로 초기화
    editingUpId = null;
    editingUpSource = null;
    const saveBtn = document.querySelector('#upInputArea .btn-save');
    if (saveBtn) saveBtn.innerText = '추가하기';

    document.getElementById('upInputArea').classList.remove('hidden');
    document.getElementById('upTitleInput').focus();
};

window.closeUpInput = function() {
    const titleInput = document.getElementById('upTitleInput'); if (titleInput) titleInput.value = '';
    document.getElementById('upLinkInput').value = ''; document.getElementById('upDeadlineInput').value = '';
    document.getElementById('upInputArea').classList.add('hidden');
    
    // 추가 모드로 초기화
    editingUpId = null;
    editingUpSource = null;
    const saveBtn = document.querySelector('#upInputArea .btn-save');
    if (saveBtn) saveBtn.innerText = '추가하기';
};

window.saveUpItem = async function() {
    if (!isAdmin) return;
    const title = document.getElementById('upTitleInput').value.trim();
    const link = document.getElementById('upLinkInput').value.trim();
    const deadline = document.getElementById('upDeadlineInput').value;

    if (!title) return showToast('컨텐츠 이름을 입력하세요.');
    if (!link) return showToast('링크를 입력하세요.');

    try {
        if (editingUpId && editingUpSource) {
            // 📝 기존 항목 수정
            await updateDoc(doc(db, editingUpSource, editingUpId), { 
                title, 
                link, 
                deadline, 
                updatedAt: new Date() 
            });
            showToast('UP 항목이 수정되었습니다.');
        } else {
            // ✨ 새 항목 추가 (기본적으로 up 컬렉션에 추가)
            await addDoc(collection(db, 'up'), { 
                title, 
                link, 
                deadline, 
                createdAt: new Date() 
            });
            showToast('UP 항목이 추가되었습니다.');
        }
        
        closeUpInput();
        loadUpItems(); 
    } catch (error) { 
        showToast('저장 실패: ' + error.message); 
    }
};

let editingUpId = null;
let editingUpSource = null;

// 우클릭 시 수정 창을 여는 함수
window.editUpItem = function(data) {
    if (!isAdmin) return;
    
    editingUpId = data.id;
    editingUpSource = data.source || 'up';

    document.getElementById('upTitleInput').value = data.title || '';
    document.getElementById('upLinkInput').value = data.link || '';
    document.getElementById('upDeadlineInput').value = data.deadline || '';

    // 버튼 텍스트를 '수정하기'로 변경
    const saveBtn = document.querySelector('#upInputArea .btn-save');
    if (saveBtn) saveBtn.innerText = '수정하기';

    document.getElementById('upInputArea').classList.remove('hidden');
    document.getElementById('upTitleInput').focus();
};


window.deleteUpItem = async function(id, source = 'up') {
    if (!isAdmin) return;
    if(confirm('이 항목을 삭제하시겠습니까?')) {
        try { 
            await deleteDoc(doc(db, source, id)); 
            showToast('항목이 삭제되었습니다.'); 
            await loadUpItems(); 
        }
        catch (error) { 
            console.error('삭제 실패:', error); 
            showToast('삭제에 실패했습니다.'); 
        }
    }
};

// 팝업 닫기 함수
window.closeUpPopup = function(days) {
    if (days) {
        const hideUntil = Date.now() + days * 24 * 60 * 60 * 1000;
        localStorage.setItem('hideUpPopupUntil', String(hideUntil));
    }
    const modal = document.getElementById('upPopupModal');
    if (modal) modal.remove();
};

// 팝업 생성 및 띄우기 (이미지 및 자동 삭제 기능 포함)

// 업링크 데이터 로드 및 팝업 표시
window.closeEntryPopup = function(days) {
    if (days) {
        const hideUntil = Date.now() + days * 24 * 60 * 60 * 1000;
        localStorage.setItem('hideEntryPopupUntil', String(hideUntil));
    }
    const modal = document.getElementById('entryPopupModal');
    if (modal) modal.style.display = 'none';
};

async function showEntryPopupIfItemsExist() {
    console.log("1. 팝업 함수 진입");

    // 1. '오늘 하루 안 보기' / '일주일간 안 보기' 상태 확인
    const hideUntil = Number(localStorage.getItem('hideEntryPopupUntil') || 0);
    if (hideUntil && Date.now() < hideUntil) {
        console.log("2. ⛔ 안 보기 설정됨 - 팝업을 띄우지 않습니다. (테스트하려면 시크릿 모드나 로컬스토리지 삭제 필요)");
        return;
    }

    try {
        // 2. UP 데이터만 먼저 안전하게 로드 (권한 에러 방지)
        const [uplinkSnapshot, upSnapshot] = await Promise.all([
            getDocs(collection(db, 'uplink')),
            getDocs(collection(db, 'up'))
        ]);
        
        let items = [];
        uplinkSnapshot.forEach(docSnap => { items.push({ id: docSnap.id, source: 'uplink', ...docSnap.data() }); });
        upSnapshot.forEach(docSnap => { items.push({ id: docSnap.id, source: 'up', ...docSnap.data() }); });
        
        // 마감일 필터링
        const todayLocal = new Date();
        todayLocal.setHours(0, 0, 0, 0);
        const todayFormatted = `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, '0')}-${String(todayLocal.getDate()).padStart(2, '0')}`;
        
        items = items.filter(data => !(data.deadline && data.deadline < todayFormatted));
        console.log(`3. 📌 마감 안 된 UP 항목 개수: ${items.length}개`);
        
        // 3. 팝업 이미지는 에러가 나도 문제없도록 별도 try-catch로 로드
        let popupImageUrl = '';
        try {
            const imgSnap = await getDoc(doc(db, 'settings', 'up_popup'));
            if (imgSnap.exists() && imgSnap.data().imageUrl) {
                popupImageUrl = imgSnap.data().imageUrl;
            }
        } catch (imgError) {
            console.warn("⚠️ 팝업 이미지 로드 실패 (권한 없음 또는 문서 없음. 정상일 수 있음):", imgError);
        }

        if (items.length === 0 && !popupImageUrl) {
            console.log("4. 띄울 항목과 이미지가 모두 없어서 팝업을 종료합니다.");
            return; 
        }

        // 4. 정렬
        items.sort((a, b) => {
            if(a.deadline && b.deadline) return a.deadline.localeCompare(b.deadline);
            return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
        });

        const list = document.getElementById('entryPopupList');
        if (!list) {
            console.error("❌ 에러! HTML에 entryPopupList 아이디가 없습니다.");
            return;
        }
        list.innerHTML = '';
        
        // 5. 이미지 렌더링
        if (popupImageUrl) {
            list.innerHTML += `<img src="${popupImageUrl}" style="width: 100%; border-radius: 20px; margin-bottom: 15px; max-height: 250px; object-fit: cover; border: 2px solid #ffeca2;">`;
        }

        // 6. 항목 렌더링
        if (items.length > 0) {
            list.innerHTML += `<div style="font-family: 'TMoneyDungunbaram', sans-serif; font-size: 24px; font-weight: bold; text-align: center; margin-bottom: 15px; color: #ffeca2;">📌UP눌러주세요</div>`;
            items.forEach(data => {
                let deadlineText = '';
                if (data.deadline) {
                    const parts = data.deadline.split('-');
                    if (parts.length === 3) deadlineText = `<div style="color: #64748b; font-size: 11px; font-weight: 600; margin-top: 4px; font-family: 'TMoneyDungunbaram', sans-serif;">${parts[1]}.${parts[2]} 마감</div>`;
                }
                
                const entry = document.createElement('div');
                entry.style.cssText = "background: #ffffff; border: 2px solid #ffeca2; border-radius: 20px; padding: 16px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; transition: background 0.2s; margin-bottom: 10px;";
                entry.onmouseover = () => entry.style.background = "#ffeca2";
                entry.onmouseout = () => entry.style.background = "#ffffff";
                entry.onclick = () => window.open(data.link, '_blank');
                
                entry.innerHTML = `
                    <div style="flex: 1;">
                        <div style="font-weight: 800; color: #1e293b; font-size: 15px; font-family: 'TMoneyDungunbaram', sans-serif;">${data.title}</div>
                        ${deadlineText}
                    </div>
                    <div style="color: #ffeca2;">
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/></svg>
                    </div>
                `;
                list.appendChild(entry);
            });
        }

        const modal = document.getElementById('entryPopupModal');
        if (modal) {
            const footer = modal.querySelector('div[style*="border-top"]');
            if (footer && !footer.querySelector('#hideEntryPopupWeek')) {
                footer.style.display = 'flex';
                footer.style.flexWrap = 'wrap';
                footer.style.justifyContent = 'center';
                footer.style.alignItems = 'center';
                footer.style.gap = '8px';
                footer.innerHTML = `
                    <button id="hideEntryPopupTodayBtn" style="padding: 9px 16px; font-size: 13px; background: #f1f5f9; color: #64748b; border: none; border-radius: 30px; font-weight: 800; cursor: pointer;" onclick="closeEntryPopup(1)">오늘 하루 보지 않기</button>
                    <button id="hideEntryPopupWeek" style="padding: 9px 16px; font-size: 13px; background: #f1f5f9; color: #64748b; border: none; border-radius: 30px; font-weight: 800; cursor: pointer;" onclick="closeEntryPopup(7)">일주일간 보지 않기</button>
                    <button style="padding: 9px 20px; font-size: 13px; background: #ffeca2; color: white; border: none; border-radius: 30px; font-weight: 800; cursor: pointer;" onclick="closeEntryPopup()">닫기</button>
                `;
            }
            modal.style.setProperty('display', 'flex', 'important');
            // 👇 어떤 숨김 속성이 방해하더라도 강제로 뚫고 나오게 무조건 보이게 설정
            modal.style.setProperty('visibility', 'visible', 'important');
            modal.style.setProperty('opacity', '1', 'important');
            console.log("5. 🎉 팝업 화면에 띄우기 완료!");
        }
        
    } catch (error) {
        console.error("❌ 팝업 데이터 로딩 치명적 에러:", error);
    }
}

// 기존 showAdminMenu 함수를 이걸로 통째로 교체해주세요!
window.showAdminMenu = function(e) {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    
    // 기존 메뉴가 있다면 어떤 버튼이 열었는지 확인 후 삭제 (수정 사항 반영용)
    const existingMenu = document.getElementById('dynamicAdminMenu');
    const clickedBtnId = (e && e.currentTarget) ? e.currentTarget.id : '';
    if (existingMenu) {
        const wasOpenedBySameBtn = existingMenu.dataset.anchorBtn === clickedBtnId;
        existingMenu.remove();
        document.removeEventListener('click', window.__closeAdminMenuOnOutsideClick, true);
        // 프사를 한번 더 클릭해서 닫은 경우 -> 다시 열지 않고 종료
        if (wasOpenedBySameBtn) {
            return;
        }
    }

    const menu = document.createElement('div');
    menu.id = 'dynamicAdminMenu';
    menu.style.cssText = 'position:fixed; background:white; border:2px solid #e2e8f0; border-radius:30px; box-shadow:0 4px 12px rgba(0,0,0,0.1); z-index:100001; display:flex; flex-direction:column; padding:8px; gap:4px; min-width:140px;';
    
    // 1. 멤버 관리 버튼 추가
    const btnMember = document.createElement('button');
    btnMember.innerText = '멤버 관리';
    btnMember.style.cssText = 'padding:10px 16px; border:none; background:none; text-align:left; cursor:pointer; font-weight:bold; border-radius:30px; font-size:14px; font-family: "TMoneyDungunbaram";';
    btnMember.onclick = () => { menu.style.display = 'none'; window.openMemberManager(); };
    menu.appendChild(btnMember);

    // 2. 통합 관리 버튼
    const btnManagePopup = document.createElement('button');
    btnManagePopup.innerText = '관리';
    btnManagePopup.style.cssText = 'padding:10px 16px; border:none; background:none; text-align:left; cursor:pointer; font-weight:bold; border-radius:30px; font-size:14px; font-family: "TMoneyDungunbaram";';
    btnManagePopup.onclick = () => { menu.style.display = 'none'; window.openPopupManagerModal(); };
    menu.appendChild(btnManagePopup);

    // 3. 로그아웃 버튼
    const btnLogout = document.createElement('button');
    btnLogout.innerText = '로그아웃';
    btnLogout.style.cssText = 'padding:10px 16px; border:none; background:none; text-align:left; cursor:pointer; font-weight:bold; border-radius:30px; color:#ef4444; font-size:14px; font-family: "TMoneyDungunbaram";';
    btnLogout.onclick = async () => { 
        menu.style.display = 'none'; 
        await signOut(auth);
        applyAdminUser(null); 
        renderCalendar(); 
        showToast('로그아웃 되었습니다.');
    };
    menu.appendChild(btnLogout); 
    
    document.body.appendChild(menu);
    
    const targetBtn = e.currentTarget || document.getElementById('adminBtn');
    const rect = targetBtn.getBoundingClientRect();
    const isMobile = window.innerWidth <= 1050;

    menu.style.right = (window.innerWidth - rect.right) + 'px';

    if (isMobile) {
        // 모바일에서는 버튼 아래쪽 공간이 좁으므로 버튼 위로 열리게 함
        menu.style.bottom = (window.innerHeight - rect.top + 8) + 'px';
        menu.style.top = 'auto';
    } else {
        menu.style.top = (rect.bottom + 8) + 'px';
        menu.style.bottom = 'auto';
    }

    // 어떤 버튼이 이 메뉴를 열었는지 기록 (같은 버튼 재클릭 시 토글-닫기용)
    menu.dataset.anchorBtn = targetBtn.id || '';

    // 바깥 영역 클릭 시 메뉴 닫기 (PC/모바일 공통)
    window.__closeAdminMenuOnOutsideClick = function(evt) {
        const currentMenu = document.getElementById('dynamicAdminMenu');
        if (!currentMenu) {
            document.removeEventListener('click', window.__closeAdminMenuOnOutsideClick, true);
            return;
        }
        // 메뉴 내부 클릭이거나, 메뉴를 연 프사 버튼 클릭이면 무시
        // (프사 재클릭은 promptAdmin -> showAdminMenu 쪽에서 토글 처리됨)
        if (currentMenu.contains(evt.target)) return;
        if (targetBtn.contains(evt.target)) return;

        currentMenu.remove();
        document.removeEventListener('click', window.__closeAdminMenuOnOutsideClick, true);
    };

    // 현재 클릭 이벤트의 버블링이 끝난 뒤부터 바깥 클릭 감지를 시작
    setTimeout(() => {
        document.addEventListener('click', window.__closeAdminMenuOnOutsideClick, true);
    }, 0);
};

// ==========================================
// 팝업 이미지 & 업링크 관리 기능 (통합)
// ==========================================
function ensurePopupManagerModal() {
    const existing = document.getElementById('popupManagerModal');
    if (existing) return;

    const html = `
    <div id="popupManagerModal" class="popup-manager-overlay" style="display:none;">
        <div class="popup-manager-shell">
            <header class="popup-manager-header">
                <div>
                    <div class="popup-manager-kicker">SETTINGS</div>
                    <h2 class="popup-manager-title">관리 설정</h2>
                    <p>사이트에 표시할 콘텐츠와 일정 색상을 관리합니다.</p>
                </div>
                <button class="popup-manager-x" type="button" aria-label="관리 창 닫기" onclick="document.getElementById('popupManagerModal').style.display='none'">×</button>
            </header>

            <div class="popup-manager-body">
            <aside class="popup-manager-sidebar">
                <button id="managementPopupTab" class="popup-manager-nav is-active" type="button" onclick="window.switchManagementTab('popup')"><span>▣</span> 팝업 관리</button>
                <button id="managementColorTab" class="popup-manager-nav" type="button" onclick="window.switchManagementTab('colors')"><span>◉</span> 색상 관리</button>
                <button id="managementLoadingTab" class="popup-manager-nav" type="button" onclick="window.switchManagementTab('loading')"><span>◔</span> 로딩 이미지</button>
            </aside>

            <section class="popup-manager-main">
                <div class="popup-manager-content">
                    <div class="popup-manager-section-title"><span id="managementSectionTitle">팝업 관리</span></div>
            
            <div id="managementPopupPanel" class="popup-mgr-grid">
                <!-- 좌측: 팝업 이미지 -->
                <div class="popup-mgr-card popup-mgr-divider">
                    <h3><span>▣</span> 팝업 이미지 설정</h3>
                    <div class="popup-image-preview">
                        <img id="popupImgPreview" src="" style="display:none;">
                        <p id="popupImgPlaceholder">등록된 이미지가 없습니다</p>
                    </div>
                    
                    <label class="popup-upload-button">
                        📷 기기에서 이미지 업로드
                        <input type="file" accept="image/*" style="display:none;" onchange="window.uploadPopupManagerImg(this)">
                    </label>
                    <input class="popup-manager-input" type="text" id="popupImgLink" placeholder="또는 이미지 링크(URL) 직접 입력" oninput="document.getElementById('popupImgPreview').src=this.value; document.getElementById('popupImgPreview').style.display='block'; document.getElementById('popupImgPlaceholder').style.display='none';">
                    
                    <div class="popup-manager-field">
                        <label>팝업 마감일 <small>이후 자동 삭제</small></label>
                        <input class="popup-manager-input" type="date" id="popupImgDeadline">
                    </div>
                    
                    <div class="popup-manager-actions">
                        <button class="is-danger" onclick="window.deletePopupImage()">삭제</button>
                        <button class="is-primary" onclick="window.savePopupImage()" id="popupSaveBtn">저장</button>
                    </div>
                </div>

                <!-- 우측: 업링크 관리 -->
                <div class="popup-mgr-card">
                    <h3><span>↗</span> 업링크(UP) 관리</h3>
                    
                    <div class="popup-manager-form">
                        <input class="popup-manager-input" id="popupUpTitle" type="text" placeholder="콘텐츠 이름">
                        <input class="popup-manager-input" id="popupUpLink" type="url" placeholder="링크 주소 (https://...)">
                        <input class="popup-manager-input" id="popupUpDeadline" type="date" title="업링크 마감일">
                        <div class="popup-manager-actions">
                            <button class="is-muted" id="popupUpCancelEditBtn" onclick="window.cancelPopupManagerLinkEdit()" style="display:none;">취소</button>
                            <button class="is-primary" id="popupUpSaveBtn" onclick="window.savePopupManagerLink()">업링크 추가</button>
                        </div>
                    </div>
                    
                    <div class="popup-manager-list-wrap">
                        <label>등록된 업링크 목록</label>
                        <div id="popupManagerLinkList"></div>
                    </div>
                </div>
            </div>

            <div id="managementColorPanel" class="popup-color-panel" style="display:none;">
                <p>일정 유형을 추가하거나 카드 색상을 변경할 수 있습니다.</p>
                <div id="scheduleTypeManagerList"></div>
                <div class="popup-color-add">
                    <input class="popup-manager-input" id="newScheduleTypeName" type="text" maxlength="12" placeholder="새 유형 이름">
                    <input id="newScheduleTypeColor" type="color" value="#dbeafe" title="새 유형 색상">
                    <button class="is-primary" type="button" onclick="window.addScheduleType()">유형 추가</button>
                </div>
            </div>
            <div id="managementLoadingPanel" class="popup-color-panel" style="display:none;">
                <p style="margin:0 0 8px;">로딩 이미지를 <b>images 폴더</b>에 직접 올린 뒤, 파일 이름을 입력해 추가하세요. 확장자는 생략 가능합니다(예: loading5, myloading.gif). 추가한 이미지가 여러 개면 랜덤으로 나오고, 하나도 없으면 기본 로딩 이미지(loading1~4)를 사용합니다. 변경은 다음 방문부터 적용됩니다.</p>
                <div class="loading-image-add-row">
                    <input class="popup-manager-input" id="loadingImageNames" type="text" placeholder="파일 이름 입력 (예: loading5)" onkeydown="if(event.key==='Enter'){event.preventDefault();window.addLoadingImage();}">
                    <button class="is-primary" type="button" onclick="window.addLoadingImage()">추가</button>
                </div>
                <div id="loadingImageResult" style="margin-top:12px;"></div>
            </div>
                </div>
            </section>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

window.switchManagementTab = function(tab) {
    const panels = {
        popup:  { panel: 'managementPopupPanel',  display: 'grid',  btn: 'managementPopupTab',  title: '팝업 관리' },
        colors: { panel: 'managementColorPanel',  display: 'flex',  btn: 'managementColorTab',  title: '색상 관리' },
        loading: { panel: 'managementLoadingPanel', display: 'flex', btn: 'managementLoadingTab', title: '로딩 이미지' }
    };
    const key = panels[tab] ? tab : 'popup';
    Object.entries(panels).forEach(([name, p]) => {
        const panel = document.getElementById(p.panel);
        if (panel) panel.style.display = name === key ? p.display : 'none';
        document.getElementById(p.btn)?.classList.toggle('is-active', name === key);
    });
    const currentTitle = document.getElementById('managementCurrentTitle');
    const sectionTitle = document.getElementById('managementSectionTitle');
    if (currentTitle) currentTitle.textContent = panels[key].title;
    if (sectionTitle) sectionTitle.textContent = panels[key].title;
    if (key === 'colors') window.renderScheduleTypeManager();
    if (key === 'loading') window.loadLoadingImageSettingForm();
};

async function saveScheduleTypes() {
    await setDoc(SCHEDULE_TYPES_DOC, { list: SEARCH_EVENT_TYPES }, { merge: true });
    applyScheduleTypeStyles();
    searchTypeFiltersBuilt = false;
    const searchMenu = document.getElementById('searchTypeDropdownMenu');
    if (searchMenu) searchMenu.innerHTML = '';
    activeSearchTypes = new Set([...activeSearchTypes].filter(key => SEARCH_EVENT_TYPES.some(type => type.key === key)));
    updateSearchTypeDropdownLabel();
    renderCalendar();
    if (document.getElementById('dayManagerModal')?.style.display === 'flex') renderDayManagerList();
}

window.renderScheduleTypeManager = function() {
    const list = document.getElementById('scheduleTypeManagerList');
    if (!list) return;
    list.innerHTML = '';
    SEARCH_EVENT_TYPES.forEach((type, index) => {
        const row = document.createElement('div');
        row.className = 'schedule-type-gallery-card';

        const color = document.createElement('input');
        color.type = 'color';
        color.value = type.color;
        color.title = `${type.key} 색상`;
        color.className = 'schedule-type-gallery-color';
        color.onchange = async () => {
            const previous = type.color;
            type.color = color.value;
            type.text = scheduleTypeTextColor(color.value);
            try {
                await saveScheduleTypes();
                window.renderScheduleTypeManager();
                showToast(`${type.key} 색상이 변경되었습니다.`);
            } catch (error) {
                type.color = previous;
                type.text = scheduleTypeTextColor(previous);
                console.error(error);
                showToast('색상을 저장하지 못했습니다.');
                window.renderScheduleTypeManager();
            }
        };

        const preview = document.createElement('div');
        preview.textContent = type.key;
        preview.className = scheduleTypeCssName(type.key);
        preview.classList.add('schedule-type-gallery-name');

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '삭제';
        remove.disabled = SEARCH_EVENT_TYPES.length <= 1;
        remove.className = 'schedule-type-gallery-delete';
        remove.style.cursor = remove.disabled ? 'not-allowed' : 'pointer';
        remove.style.opacity = remove.disabled ? '.45' : '1';
        remove.onclick = () => window.deleteScheduleType(index);

        row.append(color, preview, remove);
        list.appendChild(row);
    });
};

window.addScheduleType = async function() {
    if (!isAdmin) return;
    const nameInput = document.getElementById('newScheduleTypeName');
    const colorInput = document.getElementById('newScheduleTypeColor');
    const name = (nameInput?.value || '').trim();
    if (!name) return showToast('새 유형 이름을 입력해 주세요.');
    if (!/^[가-힣A-Za-z0-9_-]{1,12}$/.test(name)) return showToast('유형 이름은 한글, 영문, 숫자, -, _만 사용할 수 있습니다.');
    if (SEARCH_EVENT_TYPES.some(type => type.key === name)) return showToast('이미 등록된 유형입니다.');
    const color = colorInput?.value || '#dbeafe';
    SEARCH_EVENT_TYPES.push({ key: name, color, text: scheduleTypeTextColor(color) });
    try {
        await saveScheduleTypes();
        if (nameInput) nameInput.value = '';
        window.renderScheduleTypeManager();
        showToast(`${name} 유형이 추가되었습니다.`);
    } catch (error) {
        SEARCH_EVENT_TYPES = SEARCH_EVENT_TYPES.filter(type => type.key !== name);
        console.error(error);
        showToast('유형을 저장하지 못했습니다.');
    }
};

window.deleteScheduleType = async function(index) {
    if (!isAdmin) return;
    const type = SEARCH_EVENT_TYPES[index];
    if (!type) return;
    const isUsed = Object.values(events).flat().some(event => event.type === type.key);
    if (isUsed) return showToast(`${type.key} 유형을 사용하는 일정이 있어 삭제할 수 없습니다.`);
    if (!confirm(`${type.key} 유형을 삭제할까요?`)) return;
    SEARCH_EVENT_TYPES.splice(index, 1);
    try {
        await saveScheduleTypes();
        window.renderScheduleTypeManager();
        showToast(`${type.key} 유형이 삭제되었습니다.`);
    } catch (error) {
        SEARCH_EVENT_TYPES.splice(index, 0, type);
        console.error(error);
        showToast('유형을 삭제하지 못했습니다.');
    }
};

const LOADING_IMAGE_DOC = doc(db, 'settings', 'loading_image');
const LOADING_IMAGE_EXTS = ['webp', 'png', 'gif', 'jpg', 'jpeg'];

function isValidLoadingImageName(name) {
    return /^[A-Za-z0-9가-힣_\-. ]{1,60}$/.test(name) && !name.includes('..');
}

function probeImage(url) {
    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = url;
    });
}

// images 폴더에서 이름이 같은 파일을 찾습니다 (확장자를 생략하면 webp/png/gif/jpg/jpeg 순으로 탐색)
async function resolveLoadingImageUrl(name) {
    const hasExt = /\.(webp|png|gif|jpe?g)$/i.test(name);
    const candidates = hasExt
        ? [`./images/${encodeURIComponent(name)}`]
        : LOADING_IMAGE_EXTS.map(ext => `./images/${encodeURIComponent(name)}.${ext}`);
    for (const url of candidates) {
        if (await probeImage(url)) return url;
    }
    return null;
}

function cacheLoadingImageSetting(names, resolved, updatedAt = Date.now()) {
    try {
        const version = String(updatedAt ?? Date.now());
        const previousVersion = localStorage.getItem('danzLoadingImageUpdatedAt');
        localStorage.setItem('danzLoadingImageNames', JSON.stringify(names || []));
        localStorage.setItem('danzLoadingResolved', JSON.stringify(resolved || {}));
        localStorage.setItem('danzLoadingImageUpdatedAt', version);
        if (previousVersion && previousVersion !== version && 'caches' in window) {
            caches.delete('loading-images').catch(() => {});
        }
    } catch (e) {}
}

// Firestore 설정 → localStorage 동기화 (다음 방문 때 로딩 화면이 사용)
async function syncLoadingImageSetting() {
    try {
        const snap = await getDoc(LOADING_IMAGE_DOC);
        const setting = snap.exists() ? snap.data() : {};
        const names = Array.isArray(setting.names) ? setting.names : [];
        const updatedAt = setting.updatedAt?.toMillis?.() || (setting.updatedAt instanceof Date ? setting.updatedAt.getTime() : Number(setting.updatedAt) || 0);
        const resolved = {};
        for (const name of names) {
            const url = await resolveLoadingImageUrl(name);
            if (url) resolved[name] = url;
        }
        cacheLoadingImageSetting(names.filter(n => resolved[n]), resolved, updatedAt);
    } catch (e) {
        console.warn('로딩 이미지 설정 동기화 실패:', e);
    }
}

let loadingImageList = [];

function renderLoadingImageList() {
    const box = document.getElementById('loadingImageResult');
    if (!box) return;
    if (!loadingImageList.length) {
        box.innerHTML = '<div style="opacity:.7;">추가된 로딩 이미지가 없어요. 기본 로딩 이미지(loading1~4)가 사용됩니다.</div>';
        return;
    }
    box.innerHTML = loadingImageList.map((item, i) => `
        <div class="loading-image-row">
            <img src="${escapeDayMgrHtml(item.url)}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:50%;">
            <span style="flex:1;word-break:break-all;">${escapeDayMgrHtml(item.name)}</span>
            <button class="loading-image-delete" type="button" onclick="window.removeLoadingImage(${i})" title="삭제" aria-label="${escapeDayMgrHtml(item.name)} 삭제"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        </div>`).join('');
}

async function persistLoadingImageList() {
    const names = loadingImageList.map(x => x.name);
    const resolved = {};
    loadingImageList.forEach(x => { resolved[x.name] = x.url; });
    const updatedAt = Date.now();
    await setDoc(LOADING_IMAGE_DOC, { names, updatedAt: new Date(updatedAt) });
    cacheLoadingImageSetting(names, resolved, updatedAt);
}

window.loadLoadingImageSettingForm = async function() {
    const input = document.getElementById('loadingImageNames');
    if (input) input.value = '';
    loadingImageList = [];
    const box = document.getElementById('loadingImageResult');
    if (box) box.textContent = '불러오는 중...';
    try {
        const snap = await getDoc(LOADING_IMAGE_DOC);
        const names = snap.exists() && Array.isArray(snap.data().names) ? snap.data().names : [];
        for (const name of names) {
            const url = await resolveLoadingImageUrl(name);
            loadingImageList.push({ name, url: url || '' });
        }
    } catch (e) { console.warn(e); }
    renderLoadingImageList();
};

window.addLoadingImage = async function() {
    if (!isAdmin) { showToast('관리자만 변경할 수 있습니다.'); return; }
    const input = document.getElementById('loadingImageNames');
    const name = (input?.value || '').trim();
    if (!name) { showToast('파일 이름을 입력해 주세요.'); return; }
    if (!isValidLoadingImageName(name)) { showToast('사용할 수 없는 이름입니다.'); return; }
    if (loadingImageList.some(x => x.name === name)) { showToast('이미 추가된 이미지입니다.'); return; }
    const url = await resolveLoadingImageUrl(name);
    if (!url) { showToast('images 폴더에서 "' + name + '" 파일을 찾을 수 없어요.'); return; }
    loadingImageList.push({ name, url });
    try {
        await persistLoadingImageList();
        if (input) input.value = '';
        renderLoadingImageList();
        showToast('로딩 이미지가 추가되었습니다. 다음 방문부터 적용됩니다.');
    } catch (e) {
        console.error(e);
        loadingImageList.pop();
        showToast('저장에 실패했습니다.');
    }
};

window.removeLoadingImage = async function(index) {
    if (!isAdmin) { showToast('관리자만 변경할 수 있습니다.'); return; }
    const removed = loadingImageList.splice(index, 1)[0];
    try {
        await persistLoadingImageList();
        renderLoadingImageList();
        showToast('삭제되었습니다.');
    } catch (e) {
        console.error(e);
        loadingImageList.splice(index, 0, removed);
        showToast('삭제에 실패했습니다.');
    }
};

window.openPopupManagerModal = async function() {
    if (!isAdmin) return;
    ensurePopupManagerModal();
    window.switchManagementTab('popup');
    const preview = document.getElementById('popupImgPreview');
    const placeholder = document.getElementById('popupImgPlaceholder');
    const linkInput = document.getElementById('popupImgLink');
    const deadlineInput = document.getElementById('popupImgDeadline');
    
    preview.style.display = 'none';
    placeholder.style.display = 'block';
    linkInput.value = '';
    deadlineInput.value = '';
    window.cancelPopupManagerLinkEdit();
    
    try {
        const snap = await getDoc(doc(db, 'settings', 'up_popup'));
        if (snap.exists() && snap.data().imageUrl) {
            preview.src = snap.data().imageUrl;
            linkInput.value = snap.data().imageUrl;
            preview.style.display = 'block';
            placeholder.style.display = 'none';
            if (snap.data().deadline) deadlineInput.value = snap.data().deadline;
        }
    } catch (e) { console.error(e); }
    
    // 모달을 열 때 업링크 목록도 같이 새로고침
    await window.renderPopupManagerLinks();
    
    document.getElementById('popupManagerModal').style.display = 'flex';
};

window.uploadPopupManagerImg = async function(input) {
    if (input.files && input.files[0]) {
        try {
            showToast('이미지 업로드 중...');
            const formData = new FormData();
            formData.append("file", input.files[0]);
            formData.append("upload_preset", "ml_default");
            const res = await fetch(`https://api.cloudinary.com/v1_1/gho9zazj/image/upload`, { method: "POST", body: formData });
            const data = await res.json();
            if (data.secure_url) {
                const linkInput = document.getElementById('popupImgLink');
                const preview = document.getElementById('popupImgPreview');
                linkInput.value = data.secure_url;
                preview.src = data.secure_url;
                preview.style.display = 'block';
                document.getElementById('popupImgPlaceholder').style.display = 'none';
                showToast('이미지 첨부 완료! 하단의 저장하기를 눌러주세요.');
            }
        } catch(e) { showToast('업로드 실패'); }
    }
};

window.savePopupImage = async function() {
    if (!isAdmin) return;
    const link = document.getElementById('popupImgLink').value.trim();
    const deadline = document.getElementById('popupImgDeadline').value;
    const btn = document.getElementById('popupSaveBtn');
    btn.innerText = '저장 중...';
    try {
        if (link) {
            await setDoc(doc(db, 'settings', 'up_popup'), { imageUrl: link, deadline: deadline, updatedAt: new Date() });
        } else {
            await deleteDoc(doc(db, 'settings', 'up_popup'));
        }
        showToast('팝업 이미지가 적용되었습니다.');
    } catch(e) { showToast('저장 실패'); } finally { btn.innerText = '저장'; }
};

window.deletePopupImage = async function() {
    if (!isAdmin) return;
    if (!confirm('설정된 팝업 이미지를 지우시겠습니까?')) return;
    try {
        await deleteDoc(doc(db, 'settings', 'up_popup'));
        document.getElementById('popupImgLink').value = '';
        document.getElementById('popupImgPreview').style.display = 'none';
        document.getElementById('popupImgPlaceholder').style.display = 'block';
        showToast('삭제되었습니다. 이제 팝업에 이미지가 뜨지 않습니다.');
    } catch(e) { showToast('삭제 실패'); }
};

// --- 새롭게 정리된 업링크 관리 함수들 ---
let editingPopupManagerLinkId = null;
let editingPopupManagerLinkSource = 'manual';

window.cancelPopupManagerLinkEdit = function () {
    editingPopupManagerLinkId = null;
    editingPopupManagerLinkSource = 'manual';
    const titleInput = document.getElementById('popupUpTitle');
    const linkInput = document.getElementById('popupUpLink');
    const deadlineInput = document.getElementById('popupUpDeadline');
    const saveBtn = document.getElementById('popupUpSaveBtn');
    const cancelBtn = document.getElementById('popupUpCancelEditBtn');
    if (titleInput) titleInput.value = '';
    if (linkInput) linkInput.value = '';
    if (deadlineInput) deadlineInput.value = '';
    if (saveBtn) saveBtn.innerText = '업링크 추가';
    if (cancelBtn) cancelBtn.style.display = 'none';
};

window.editPopupManagerLink = function (id, title, link, deadline = '', source = 'manual') {
    if (!isAdmin) return;
    editingPopupManagerLinkId = id;
    editingPopupManagerLinkSource = source;
    document.getElementById('popupUpTitle').value = title || '';
    document.getElementById('popupUpLink').value = link || '';
    document.getElementById('popupUpDeadline').value = deadline || '';
    document.getElementById('popupUpSaveBtn').innerText = '수정 저장';
    document.getElementById('popupUpCancelEditBtn').style.display = 'block';
    document.getElementById('popupUpTitle').focus();
};

window.renderPopupManagerLinks = async function () {
    const list = document.getElementById('popupManagerLinkList'); if (!list) return;
    const escapeHtml = (val = '') => String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

    const todayLocal = new Date();
    todayLocal.setHours(0, 0, 0, 0);
    const todayStr = `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, '0')}-${String(todayLocal.getDate()).padStart(2, '0')}`;

    // 1) 직접 등록한 업링크
    const snapshot = await getDocs(collection(db, 'uplink'));
    const rows = [];
    const expiredIds = [];
    snapshot.forEach(row => {
        const data = row.data();
        if (data.deadline && data.deadline < todayStr) { expiredIds.push(row.id); return; }
        rows.push({ id: row.id, source: 'manual', ...data });
    });
    if (isAdmin && expiredIds.length) {
        Promise.all(expiredIds.map(id => deleteDoc(doc(db, 'uplink', id)).catch(() => {}))).catch(() => {});
    }

    // 2) API로 불러온 링크 (+ 마감일/삭제 override 적용)
    try {
        const apiItems = await window.fetchApiUpItems();
        const overrides = {};
        try {
            (await getDocs(collection(db, 'up_api_overrides'))).forEach(r => { overrides[r.id] = r.data(); });
        } catch (_) {}
        (apiItems || []).forEach(item => {
            const ov = overrides[item.id] || {};
            if (ov.deleted) return;
            const deadline = ov.deadline || item.deadline || '';
            if (deadline && deadline < todayStr) return;
            rows.push({ ...item, title: ov.title || item.title, link: ov.link || item.link, deadline, source: 'api' });
        });
    } catch (_) {}

    rows.sort((a, b) => (a.deadline || '9999-12-31').localeCompare(b.deadline || '9999-12-31'));

    list.innerHTML = rows.length ? '' : '<p style="color:#94a3b8;font-size:13px;text-align:center;margin-top:10px;">등록된 링크가 없습니다.</p>';

    const refresh = async () => {
        await window.renderPopupManagerLinks();
        if (typeof window.loadUpItems === 'function') window.loadUpItems();
    };

    rows.forEach(row => {
        const isApi = row.source === 'api';
        const item = document.createElement('div');
        item.style.cssText = 'display:flex;gap:8px;align-items:center;padding:10px 12px;border:1px solid #ffeca2;border-radius:6px;margin-bottom:8px;font-size:13px;background:#ffeca2;';

        let deadlineBadge = '';
        if (row.deadline) {
            const dParts = row.deadline.split('-');
            deadlineBadge = `<span style="color:#94a3b8; font-size:11px; margin-left:6px; font-weight:700;">(${dParts[1]}.${dParts[2]} 마감)</span>`;
        }
        const apiBadge = isApi ? '<span style="background:#e0efff;color:#2b6cb0;font-size:10px;font-weight:900;padding:2px 6px;border-radius:4px;margin-right:6px;">API</span>' : '';
        const btnStyle = 'border:0;font-weight:900;cursor:pointer;padding:5px 10px;border-radius:5px;font-size:12px;';
        const firstBtn = `<button class="popup-up-edit-btn" style="${btnStyle}background:#fff0e4;color:#b96528;">수정</button>`;

        item.innerHTML = `<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:800;color:#5a4638;">${apiBadge}${escapeHtml(row.title)}${deadlineBadge}</span>${firstBtn}<button class="popup-up-delete-btn" style="${btnStyle}background:#fff0ed;color:#d95d4f;">삭제</button>`;

        if (isApi) {
            item.querySelector('.popup-up-edit-btn').onclick = () => {
                window.editPopupManagerLink(row.id, row.title, row.link, row.deadline, 'api');
            };
            item.querySelector('.popup-up-delete-btn').onclick = async () => {
                if (!isAdmin) return;
                if (!confirm('이 API 링크를 삭제할까요?\n이후 API에서 다시 불러오지 않습니다.')) return;
                try {
                    await setDoc(doc(db, 'up_api_overrides', row.id), { deleted: true }, { merge: true });
                    if (editingPopupManagerLinkId === row.id) window.cancelPopupManagerLinkEdit();
                    showToast('삭제했습니다.');
                    await refresh();
                } catch (e) { showToast('삭제 실패: 권한을 확인해 주세요.'); }
            };
        } else {
            item.querySelector('.popup-up-edit-btn').onclick = () => {
                window.editPopupManagerLink(row.id, row.title, row.link, row.deadline);
            };
            item.querySelector('.popup-up-delete-btn').onclick = async () => {
                if (confirm('이 업링크를 삭제할까요?')) {
                    await deleteDoc(doc(db, 'uplink', row.id));
                    if (editingPopupManagerLinkId === row.id) window.cancelPopupManagerLinkEdit();
                    await refresh();
                }
            };
        }
        list.appendChild(item);
    });
};

window.savePopupManagerLink = async function () {
    if (!isAdmin) return; 
    const title = document.getElementById('popupUpTitle').value.trim(); 
    let link = document.getElementById('popupUpLink').value.trim(); 
    const deadline = document.getElementById('popupUpDeadline').value;
    
    if (!title || !link) return showToast('콘텐츠 이름과 올바른 링크 주소를 입력해 주세요.');
    
    const btn = document.getElementById('popupUpSaveBtn');
    const isEditing = Boolean(editingPopupManagerLinkId);
    if(btn) btn.innerText = isEditing ? '수정 중...' : '추가 중...';
    
    try {
        if (isEditing && editingPopupManagerLinkSource === 'api') {
            await setDoc(doc(db, 'up_api_overrides', editingPopupManagerLinkId), { title, link, deadline, deleted: false }, { merge: true });
        } else if (isEditing) {
            await updateDoc(doc(db, 'uplink', editingPopupManagerLinkId), { title, link, deadline, updatedAt: new Date() });
        } else {
            await addDoc(collection(db, 'uplink'), { title, link, deadline, createdAt: new Date() });
        }
        window.cancelPopupManagerLinkEdit();
        
        await window.renderPopupManagerLinks(); 
        if(typeof window.loadUpItems === 'function') await window.loadUpItems(); 
        showToast(isEditing ? '업링크가 수정되었습니다.' : '업링크가 성공적으로 추가되었습니다.');
    } catch(e) {
        showToast('등록 실패: ' + e.message);
    } finally {
        if(btn && !editingPopupManagerLinkId) btn.innerText = '업링크 추가';
    }
};

// ==========================================
// UP 랭킹 / 팝업 관리 확장
// 햇비 일정의 댓글 추천순 랭킹 흐름을 단즈일정에 맞게 적용합니다.
// ==========================================
(function () {
    const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    const todayString = () => {
        const date = new Date();
        date.setHours(0, 0, 0, 0);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    const validUrl = (value) => {
        try { return new URL(value).href; } catch (_) { return ''; }
    };

    // 마감일이 지난 UP 항목/팝업 이미지를 화면에서 숨기는 데 그치지 않고
    // 실제로 Firestore에서도 삭제합니다. (삭제 권한은 관리자에게만 있으므로
    // 관리자가 접속해 있을 때 자동으로 정리됩니다.)
    async function purgeExpiredDocs(refs) {
        if (!isAdmin || !refs.length) return;
        await Promise.all(refs.map(r => deleteDoc(doc(db, r.collectionName, r.id)).catch(() => {})));
    }

    window.thumbsUpIcon = window.thumbsUpIcon || function (size = 16, style = '') {
        return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-3px;flex-shrink:0;${style}"><path d="M7 10v12"></path><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"></path></svg>`;
    };

    function parseSoopPostLink(link) {
        try {
            const url = new URL(link);
            // station 주소와 ch.sooplive 형식(/아이디/post/번호)을 모두 지원합니다.
            const match = url.pathname.match(/\/station\/([^/]+)\/post\/(\d+)/)
                || (/(^|\.)(sooplive|afreecatv)\./.test(url.hostname) && url.pathname.match(/^\/([^/]+)\/post\/(\d+)/));
            if (!match) return null;
            const highlighted = (url.hash.match(/comment_noti(\d+)/) || link.match(/comment_noti(\d+)/) || [])[1] || '0';
            return { bjId: match[1], titleNo: match[2], highlightNo: highlighted };
        } catch (_) { return null; }
    }

    async function getComments(bjId, titleNo, highlightNo) {
        // 1순위: 자체 서버리스 프록시(/api/comment) - 있다면 이걸 통해 안전하게 인기순으로 가져옵니다.
        //        (User-Agent/Referer를 붙여 SOOP 쪽 차단을 피하고, 서버가 5초 캐시로 최신 데이터를 유지)
        // 2순위: 직접 호출 (CORS 때문에 대부분 실패)
        // 3순위: allorigins 프록시 (캐시버스터로 프록시 자체 캐싱을 우회)
        const postLink = `https://www.sooplive.com/station/${bjId}/post/${titleNo}`;
        const ownProxy = `/api/comment?url=${encodeURIComponent(postLink)}&highlight=${encodeURIComponent(highlightNo || '')}`;
        const endpoint = `https://api-channel.sooplive.com/v1.1/channel/${bjId}/post/${titleNo}/comment?page=1&orderBy=like_cnt&cCommentNo=0&pHighlightNo=${highlightNo}`;
        const proxiedEndpoint = `${endpoint}&_cb=${Date.now()}`;
        for (const url of [ownProxy, endpoint, `https://api.allorigins.win/raw?url=${encodeURIComponent(proxiedEndpoint)}`]) {
            try {
                const response = await fetch(url, { cache: 'no-store' });
                if (!response.ok) continue;
                const result = await response.json();
                if (Array.isArray(result.data)) return result.data;
            } catch (_) { /* 다음 경로를 시도합니다. */ }
        }
        return [];
    }

    function rankingRow(comment, link) {
        const text = String(comment.comment || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
        const shortText = text.length > 60 ? `${text.slice(0, 60)}…` : text;
        const avatar = validUrl(comment.profileImage) || 'https://profile.img.sooplive.com/LOGO/none/none/none.jpg';
        return `<a class="up-ranking-row up-ranking-row-pinned" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">
            <img class="up-ranking-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.style.visibility='hidden'">
            <div class="up-ranking-info"><div class="up-ranking-nick-row"><span class="up-ranking-nick">${escapeHtml(comment.userNick || comment.userId || '익명')}</span></div><div class="up-ranking-comment">${escapeHtml(shortText)}</div><div class="up-ranking-date">${escapeHtml(String(comment.regDate || '').split(' ')[0])}</div></div>
            <div class="up-ranking-like">${window.thumbsUpIcon(14, 'margin-right:3px;')}${Number(comment.likeCnt || 0).toLocaleString()}</div>
        </a>`;
    }

    // 하이라이트 댓글이 없을 때도 눌러서 게시글로 갈 수 있게 합니다.
    function rankingNotice(message, link) {
        return link
            ? `<a class="up-request-notice" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${message}<br>눌러서 게시글 보기 ↗</a>`
            : `<p class="up-request-notice">${message}</p>`;
    }

    function centerHighlightedRanking(list) {
        const highlightedRow = list?.querySelector('.up-ranking-row-pinned');
        if (!highlightedRow) return;
        const listRect = list.getBoundingClientRect();
        const rowRect = highlightedRow.getBoundingClientRect();
        list.scrollTop += rowRect.top - listRect.top - (list.clientHeight - rowRect.height) / 2;
    }

    async function buildRanking(item) {
        const link = validUrl(item.link);
        const parsed = parseSoopPostLink(link);
        if (!parsed) return { title: item.title || '', link, html: rankingNotice('하이라이트 댓글 링크가 아닙니다.', link) };
        const comments = await getComments(parsed.bjId, parsed.titleNo, parsed.highlightNo);
        if (!comments.length) return { title: item.title || '', link, html: rankingNotice('댓글을 불러오지 못했습니다.', link) };
        // SOOP은 하이라이트 댓글을 일반 댓글 목록과 별도로 한 번 더 내려주는 경우가 있습니다.
        // 댓글 번호가 서로 다르게 내려와도 작성자·내용·작성 시간이 같으면 하나로 합칩니다.
        const uniqueComments = new Map();
        comments.forEach(comment => {
            const normalizedText = String(comment.comment || '').replace(/\s+/g, ' ').trim();
            const duplicateKey = [comment.userId || comment.userNick || '', normalizedText, comment.regDate || ''].join('\u0000');
            const existing = uniqueComments.get(duplicateKey);
            const isHighlighted = Boolean(comment.isHighlight) || String(comment.pCommentNo) === String(parsed.highlightNo);
            if (!existing || (isHighlighted && !existing.isHighlight)) {
                uniqueComments.set(duplicateKey, isHighlighted ? { ...comment, isHighlight: true } : comment);
            }
        });
        const deduplicatedComments = [...uniqueComments.values()];
        const highlighted = deduplicatedComments.find(comment => comment.isHighlight || String(comment.pCommentNo) === String(parsed.highlightNo));
        const html = highlighted ? rankingRow(highlighted, link) : rankingNotice('하이라이트 댓글이 없습니다.', link);
        return { title: item.title || '', link, html };
    }

    function ensureRankingModal() {
        if (document.getElementById('upRankingModal')) return;
        document.body.insertAdjacentHTML('beforeend', `<div id="upRankingModal" class="modal"><div class="modal-content"><div class="up-ranking-header"><div class="up-ranking-header-title">${window.thumbsUpIcon(22, 'color:#ffeca2;margin-right:6px;')}신청한 콘텐츠</div><button class="up-ranking-close-btn" onclick="document.getElementById('upRankingModal').style.display='none'">✕</button></div><div class="up-ranking-subrow"><div class="up-ranking-subtitle" id="upRankingContentTitle"></div><button class="up-ranking-go-btn" id="upRankingGoBtn">UP하러 가기</button><button class="up-ranking-original-btn" id="upRankingOriginalBtn">원문 보기</button></div><div class="up-ranking-list" id="upRankingList"></div><div class="up-ranking-footer"><span class="up-ranking-updated" id="upRankingUpdatedAt"></span></div></div></div>`);
    }

    // ===== SOOP 게시판 API 연동: 게시글 안의 링크를 UP 링크로 자동 등록 (읽기 전용) =====
    window.__apiUpItems = window.__apiUpItems || [];
    window.fetchApiUpItems = async function () {
        try {
            const res = await fetch('/api/board-links');
            if (!res.ok) throw new Error('http ' + res.status);
            const json = await res.json();
            const arr = Array.isArray(json?.items) ? json.items : [];
            window.__apiUpItems = arr.filter(item => item && item.id && item.link).map(item => ({ ...item, collectionName: 'api' }));
        } catch (_) { /* 실패해도 기존 DB/수동 항목은 그대로 동작 */ }
        return window.__apiUpItems;
    };
    // 기존(DB/수동) 항목과 중복되지 않는 API 항목만 합쳐서 반환
    window.mergeApiUpItems = async function (items, today) {
        const apiItems = await window.fetchApiUpItems();
        // 관리자가 설정한 개별 마감일 / 삭제 상태 (up_api_overrides/{apiItemId})
        const overrides = {};
        try { (await getDocs(collection(db, 'up_api_overrides'))).forEach(row => { overrides[row.id] = row.data(); }); } catch (_) {}
        window.__apiUpOverrides = overrides;
        const postNo = link => (String(link || '').match(/\/post\/(\d+)/) || [])[1];
        const known = new Set(items.map(item => postNo(item.link)).filter(Boolean));
        const merged = items.slice();
        apiItems.forEach(rawItem => {
            const ov = overrides[rawItem.id] || {};
            if (ov.deleted) return; // 관리자가 삭제한 항목은 더 이상 불러오지 않음
            const item = { ...rawItem, ...(ov.title ? { title: ov.title } : {}), ...(ov.link ? { link: ov.link } : {}), ...(ov.deadline ? { deadline: ov.deadline } : {}) };
            const no = postNo(item.link);
            if (no && known.has(no)) return;
            if (item.deadline && today && item.deadline < today) return;
            if (no) known.add(no);
            merged.push(item);
        });
        merged.sort((a, b) => (a.deadline || '9999-12-31').localeCompare(b.deadline || '9999-12-31'));
        return merged;
    };

    window.openUpRanking = async function (id, collectionName) {
        ensureRankingModal();
        const modal = document.getElementById('upRankingModal');
        const title = document.getElementById('upRankingContentTitle');
        const list = document.getElementById('upRankingList');
        if (title?.parentElement) title.parentElement.style.display = '';
        modal.style.display = 'flex'; title.textContent = '불러오는 중…'; list.innerHTML = '<p style="text-align:center;color:#94a3b8;padding:60px 12px;">불러오는 중입니다…</p>';
        try {
            let ranking;
            if (collectionName === 'api') {
                const apiItem = (window.__apiUpItems || []).find(item => item.id === id) || (await window.fetchApiUpItems()).find(item => item.id === id);
                if (!apiItem) throw new Error('missing item');
                ranking = await buildRanking(apiItem);
            } else {
                const snap = await getDoc(doc(db, collectionName, id));
                if (!snap.exists()) throw new Error('missing item');
                ranking = await buildRanking({ id, collectionName, ...snap.data() });
            }
            title.textContent = ranking.title;
            list.innerHTML = ranking.html;
            requestAnimationFrame(() => centerHighlightedRanking(list));
            ['upRankingGoBtn', 'upRankingOriginalBtn'].forEach(buttonId => { document.getElementById(buttonId).onclick = () => ranking.link && window.open(ranking.link, '_blank', 'noopener'); });
            document.getElementById('upRankingUpdatedAt').textContent = `실시간 업데이트: ${new Date().toLocaleString('ko-KR')}`;
        } catch (error) { list.innerHTML = '<p style="text-align:center;color:#94a3b8;padding:60px 12px;">신청한 콘텐츠를 불러오지 못했습니다.<br>잠시 후 다시 시도해 주세요.</p>'; }
    };

    window.openAllUpRankings = async function (items) {
        ensureRankingModal();
        const modal = document.getElementById('upRankingModal');
        const title = document.getElementById('upRankingContentTitle');
        const list = document.getElementById('upRankingList');
        if (title?.parentElement) title.parentElement.style.display = 'none';
        modal.style.display = 'flex';
        list.innerHTML = '<p style="text-align:center;color:#94a3b8;padding:60px 12px;">불러오는 중입니다…</p>';
        try {
            if (!items.length) { list.innerHTML = '<p style="text-align:center;color:#94a3b8;padding:60px 12px;">등록된 UP 링크가 없습니다.</p>'; return; }
            const rankings = await Promise.all(items.map(item => buildRanking(item)));
            list.innerHTML = rankings.map((ranking, index) => `<section class="popup-up-ranking-section" style="${index ? 'border-top:2px solid #f1f5f9;padding-top:18px;margin-top:18px;' : ''}">
                <div class="up-ranking-subrow" style="padding:0 0 12px">
                    <div class="up-ranking-subtitle">${escapeHtml(ranking.title)}</div>
                    ${ranking.link ? `<button class="up-ranking-go-btn all-up-go-btn" data-ranking-index="${index}">UP하러 가기</button>` : ''}
                </div>
                <div class="up-ranking-list" style="padding:0;max-height:320px">${ranking.html}</div>
            </section>`).join('');
            list.querySelectorAll('.all-up-go-btn').forEach(button => {
                button.onclick = () => {
                    const ranking = rankings[Number(button.dataset.rankingIndex)];
                    if (ranking?.link) window.open(ranking.link, '_blank', 'noopener');
                };
            });
            requestAnimationFrame(() => {
                list.querySelectorAll('.up-ranking-list').forEach(centerHighlightedRanking);
            });
        } catch (error) {
            list.innerHTML = '<p style="text-align:center;color:#94a3b8;padding:60px 12px;">신청한 콘텐츠를 불러오지 못했습니다.<br>잠시 후 다시 시도해 주세요.</p>';
        }
    };

    window.loadUpItems = async function () {
        const list = document.getElementById('upList'); if (!list) return;
        const [uplink, up] = await Promise.all([getDocs(collection(db, 'uplink')), getDocs(collection(db, 'up'))]);
        const today = todayString();
        let items = [];
        const expired = [];
        [[uplink, 'uplink'], [up, 'up']].forEach(([snapshot, collectionName]) => snapshot.forEach(row => {
            const data = row.data();
            if (!data.deadline || data.deadline >= today) {
                items.push({ id: row.id, collectionName, ...data });
            } else {
                expired.push({ id: row.id, collectionName });
            }
        }));
        purgeExpiredDocs(expired); // 마감 지난 항목 DB에서 자동 삭제
        items.sort((a, b) => (a.deadline || '9999-12-31').localeCompare(b.deadline || '9999-12-31'));
        try { items = await window.mergeApiUpItems(items, today); } catch (_) {}
        list.innerHTML = items.length ? '' : '<p style="text-align:center;color:#94a3b8;padding:20px;">등록된 UP 링크가 없습니다.</p>';
        items.forEach(item => {
            const link = validUrl(item.link); const card = document.createElement('div');
            card.className = 'up-item-card'; card.style.cssText = 'background:#fff;border:2px solid #ffeca2;border-radius:20px;padding:14px 16px;margin-bottom:10px;display:flex;align-items:center;gap:10px;';
            card.innerHTML = `<div style="flex:1;min-width:0;cursor:pointer"><div style="font-weight:800;color:#41522A;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.title)}</div>${item.deadline ? `<div style="font-size:11px;color:#64748b;margin-top:4px;">${escapeHtml(item.deadline)} 마감</div>` : ''}</div><button class="up-ranking-go-btn" style="padding:6px 10px;font-size:12px;" title="신청한 콘텐츠">${window.thumbsUpIcon(13)} 신청글</button>${(isAdmin && item.collectionName !== 'api') ? '<button style="border:0;background:none;color:#94a3b8;cursor:pointer;font-size:18px;" title="삭제">×</button>' : ''}${(isAdmin && item.collectionName === 'api') ? '<button class="up-api-deadline-btn" style="border:0;background:none;color:#94a3b8;cursor:pointer;font-size:15px;" title="마감일 설정">📅</button><button class="up-api-del-btn" style="border:0;background:none;color:#94a3b8;cursor:pointer;font-size:18px;" title="삭제(다시 불러오지 않음)">×</button>' : ''}`;
            card.firstElementChild.onclick = () => link && window.open(link, '_blank', 'noopener'); card.querySelector('.up-ranking-go-btn').onclick = () => window.openUpRanking(item.id, item.collectionName);
            const remove = card.lastElementChild; if (isAdmin && item.collectionName !== 'api' && remove.tagName === 'BUTTON' && !remove.classList.contains('up-ranking-go-btn')) remove.onclick = async () => { if (confirm('이 업링크를 삭제할까요?')) { await deleteDoc(doc(db, item.collectionName, item.id)); window.loadUpItems(); window.renderPopupManagerLinks?.(); } };
            if (isAdmin && item.collectionName === 'api') {
                card.querySelector('.up-api-deadline-btn').onclick = async () => {
                    const input = prompt('마감일을 입력하세요 (YYYY-MM-DD)\n비워두면 자동 마감일(작성일 +7일)을 사용합니다.', item.deadline || '');
                    if (input === null) return;
                    const value = input.trim();
                    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) { alert('YYYY-MM-DD 형식으로 입력해 주세요.'); return; }
                    try {
                        if (value) await setDoc(doc(db, 'up_api_overrides', item.id), { deadline: value, deleted: false }, { merge: true });
                        else await setDoc(doc(db, 'up_api_overrides', item.id), { deadline: '' }, { merge: true });
                        window.loadUpItems();
                    } catch (_) { alert('저장하지 못했습니다. 권한을 확인해 주세요.'); }
                };
                card.querySelector('.up-api-del-btn').onclick = async () => {
                    if (!confirm('이 링크를 삭제할까요? (이후 API에서 다시 불러오지 않습니다)')) return;
                    try { await setDoc(doc(db, 'up_api_overrides', item.id), { deleted: true }, { merge: true }); window.loadUpItems(); }
                    catch (_) { alert('삭제하지 못했습니다. 권한을 확인해 주세요.'); }
                };
            }
            list.appendChild(card);
        });
    };

    window.checkAndShowPopup = async function () {
        const hideUntil = Number(localStorage.getItem('hideUpPopupUntil') || 0);
        if (hideUntil && Date.now() < hideUntil) return;
        const [uplink, up] = await Promise.all([getDocs(collection(db, 'uplink')), getDocs(collection(db, 'up'))]);
        const today = todayString(); let items = []; const expired = [];
        [[uplink, 'uplink'], [up, 'up']].forEach(([snapshot, collectionName]) => snapshot.forEach(row => {
            const data = row.data();
            if (!data.deadline || data.deadline >= today) {
                items.push({ id: row.id, collectionName, ...data });
            } else {
                expired.push({ id: row.id, collectionName });
            }
        }));
        purgeExpiredDocs(expired); // 마감 지난 항목 DB에서 자동 삭제
        items.sort((a, b) => (a.deadline || '9999-12-31').localeCompare(b.deadline || '9999-12-31'));
        try { items = await window.mergeApiUpItems(items, today); } catch (_) {}
        let image = '';
        try {
            const snap = await getDoc(doc(db, 'settings', 'up_popup'));
            if (snap.exists()) {
                const popupData = snap.data();
                if (popupData.deadline && popupData.deadline < today) {
                    if (isAdmin) deleteDoc(doc(db, 'settings', 'up_popup')).catch(() => {}); // 마감 지난 팝업 이미지도 자동 삭제
                } else {
                    image = validUrl(popupData.imageUrl);
                }
            }
        } catch (_) {}
        if (!items.length && !image) return;
        document.getElementById('upPopupModal')?.remove();
        document.body.insertAdjacentHTML('beforeend', `<div id="upPopupModal" style="display:flex;position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999999;justify-content:center;align-items:center;backdrop-filter:blur(4px)"><div style="background:#fff;width:90%;max-width:550px;padding:24px;border-radius:30px;max-height:85vh;display:flex;flex-direction:column"><div id="popupUpList" style="overflow-y:auto;flex:1">${image ? `<img src="${escapeHtml(image)}" style="width:100%;border-radius:18px;margin-bottom:16px">` : ''}${items.length ? '<div class="up-ranking-header-title" style="text-align:center;margin:4px 0 14px">신청한 콘텐츠</div><div id="popupUpRankingBody"><p style="text-align:center;color:#94a3b8;padding:30px">불러오는 중입니다…</p></div>' : ''}</div><div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px;padding-top:14px"><button style="padding:9px 16px;font-size:13px;background:#f1f5f9;color:#64748b;border:none;border-radius:30px;font-weight:800;cursor:pointer;" onclick="closeUpPopup(1)">오늘 하루 보지 않기</button><button style="padding:9px 16px;font-size:13px;background:#f1f5f9;color:#64748b;border:none;border-radius:30px;font-weight:800;cursor:pointer;" onclick="closeUpPopup(7)">일주일간 보지 않기</button><button class="up-ranking-go-btn" onclick="closeUpPopup()">닫기</button></div></div></div>`);
        if (items.length) {
            const body = document.getElementById('popupUpRankingBody');
            try {
                const rankings = await Promise.all(items.map(item => buildRanking(item)));
                if (body) {
                    body.innerHTML = rankings.map((ranking, index) => `<section class="popup-up-ranking-section" style="${index ? 'border-top:2px solid #f1f5f9;padding-top:18px;margin-top:18px;' : ''}">
                        <div class="up-ranking-subrow" style="padding:0 0 12px">
                            <div class="up-ranking-subtitle">${escapeHtml(ranking.title)}</div>
                            ${ranking.link ? `<button class="up-ranking-go-btn popup-up-go-btn" data-ranking-index="${index}">UP하러 가기</button>` : ''}
                        </div>
                        <div class="up-ranking-list" style="padding:0;max-height:320px">${ranking.html}</div>
                    </section>`).join('');
                    body.querySelectorAll('.popup-up-go-btn').forEach(button => {
                        button.onclick = () => {
                            const ranking = rankings[Number(button.dataset.rankingIndex)];
                            if (ranking?.link) window.open(ranking.link, '_blank', 'noopener');
                        };
                    });
                    requestAnimationFrame(() => {
                        body.querySelectorAll('.up-ranking-list').forEach(centerHighlightedRanking);
                    });
                }
            } catch (_) {
                if (body) body.innerHTML = '<p style="text-align:center;color:#94a3b8;padding:30px">신청한 콘텐츠를 불러오지 못했습니다.<br>잠시 후 다시 시도해 주세요.</p>';
            }
        }
    };

    })();

function ensureLoginModal() {
    const existing = document.getElementById('pwModal');
    
    // 이미 우리가 주입한 정상적인 모달이면 스킵
    if (existing && existing.dataset.injected === 'true') return;
    
    // HTML에 원래 있던 스타일이 망가진 구형 모달은 강제 삭제
    if (existing) existing.remove();

    const html = `
    <div id="pwModal" data-injected="true" class="admin-login-overlay" style="display:none;">
        <div class="admin-login-box">
            <h2>관리자 로그인</h2>
            <p class="admin-login-note">지정된 관리자 계정만 사용할 수 있습니다.</p>
            <div class="admin-password-fields">
                <label for="adminId">아이디 (이메일)</label>
                <input type="email" id="adminId" placeholder="등록된 이메일" autocomplete="username">
                <label for="adminPw">비밀번호</label>
                <input type="password" id="adminPw" placeholder="비밀번호" autocomplete="current-password" onkeydown="if(event.key==='Enter') loginWithPassword()">
                <label class="admin-login-remember"><input type="checkbox" id="stayLoggedIn"> 로그인 상태 유지</label>
                <button type="button" onclick="loginWithPassword()">로그인</button>
            </div>
            <div id="pwError" class="admin-login-error hidden" role="alert"></div>
            <button type="button" class="admin-login-cancel" onclick="closeModal('pwModal')">취소</button>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

window.promptAdmin = async function(e) {
    console.log("promptAdmin 함수 내부 진입 성공!"); // 이 로그가 찍히는지 확인!
    
    ensureLoginModal(); // HTML에 로그인 팝업이 없다면 자동 생성
    
    if (isAdmin) {
        window.showAdminMenu(e);
    } else {
        const err = document.getElementById('pwError');
        const pwModal = document.getElementById('pwModal');
        
        if (err) err.classList.add('hidden'); 
        const password = document.getElementById('adminPw');
        if (password) password.value = '';
        
        if (pwModal) pwModal.style.setProperty('display', 'flex', 'important'); 
    }
}

async function saveAllModifiedOrders() {
    showToast('순서를 서버에 저장 중입니다...');
    const updatePromises = [];
    for (const dateId of modifiedDates) {
        const container = document.querySelector(`[data-date-id="${dateId}"] .event-container`) || document.querySelector(`[data-date-id="${dateId}"] .week-events`);
        if (container) {
            const items = container.querySelectorAll('.event-tag');
            items.forEach((item, index) => {
                const docId = item.dataset.id;
                if (docId) {
                    // 1. 파이어베이스 서버에 순서 업데이트
                    updatePromises.push(updateDoc(doc(db, 'events', docId), { order: index }));
                    
                    // 2. 현재 메모리에 로드된 events 객체에도 순서(order) 즉시 반영
                    Object.values(events).flat().forEach(ev => {
                        if (ev.id === docId) {
                            ev.order = index;
                        }
                    });
                }
            });
        }
    }
    await Promise.all(updatePromises); 
    await updateDbStatus(); 
    modifiedDates.clear(); showToast('모든 순서가 저장되었습니다.');
}

(function enableMobileWeekSwipe() {
    const grid = document.getElementById('calendarGrid');
    if (!grid || grid.dataset.weekSwipeBound === 'true') return;
    grid.dataset.weekSwipeBound = 'true';
    let startX = 0;
    let startY = 0;
    grid.addEventListener('touchstart', (event) => {
        if (window.innerWidth >= 1050 || !grid.classList.contains('weekly-view') || event.touches.length !== 1) return;
        startX = event.touches[0].clientX;
        startY = event.touches[0].clientY;
    }, { passive: true });
    grid.addEventListener('touchend', (event) => {
        if (window.innerWidth >= 1050 || !grid.classList.contains('weekly-view') || event.changedTouches.length !== 1) return;
        const deltaX = event.changedTouches[0].clientX - startX;
        const deltaY = event.changedTouches[0].clientY - startY;
        if (Math.abs(deltaX) < 60 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;
        window.moveMonth(deltaX < 0 ? 1 : -1);
    }, { passive: true });
})();
window.moveMonth = async function(v) {
    const isMobile = window.innerWidth < 1050;
    if (isMobile) {
        const target = new Date(currentDate);
        const dayNum = target.getDay();
        const diff = target.getDate() - dayNum + (dayNum === 0 ? -6 : 1);
        const monday = new Date(target.setDate(diff));
        
        monday.setDate(monday.getDate() + (v * 7));
        currentDate = monday;
    } else { 
        currentDate.setMonth(currentDate.getMonth() + v); 
    }
    
    await ensureMonthsLoadedForDate(currentDate);
    const currentScrollY = window.scrollY;
    const grid = document.getElementById('calendarGrid');
    if (grid) grid.style.minHeight = grid.offsetHeight + 'px';
    renderCalendar();
    setTimeout(() => { if (grid) grid.style.minHeight = ''; window.scrollTo(0, currentScrollY); }, 0);
}

function ensureMonthPickerModal() {
    const existing = document.getElementById('monthPickerModal');
    if (existing && existing.dataset.injected === 'true') return;
    if (existing) existing.remove();

    const html = `
    <div id="monthPickerModal" data-injected="true" style="display:none; position:fixed; inset:0; background:rgba(59,28,34,0.32); z-index:10000; justify-content:center; align-items:center; backdrop-filter:blur(4px);">
        <div style="background:#fef6e2; border:2px solid #543c3c; padding:28px 30px; border-radius:26px; display:flex; flex-direction:column; gap:14px; min-width:320px; max-width:380px; box-shadow:0 18px 48px rgba(59,28,34,0.18);">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                <button onclick="window.changePickerYear(-1)" style="background:transparent; border:none; font-size:20px; cursor:pointer; color:#543c3c; font-weight:bold; padding:10px; width:42px; height:42px; border-radius:50%; border:1px solid #eec77d; background:#fffdf7;">◀</button>
                <h3 id="pickerYearDisplay" style="margin:0; font-family:'TTTogether', sans-serif; color:#543c3c; font-size:25px; text-align:center;"></h3>
                <button onclick="window.changePickerYear(1)" style="background:transparent; border:none; font-size:20px; cursor:pointer; color:#543c3c; font-weight:bold; padding:10px; width:42px; height:42px; border-radius:50%; border:1px solid #eec77d; background:#fffdf7;">▶</button>
            </div>
            <div class="month-picker-grid" style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px;"></div>
            <div class="mobile-week-picker" aria-label="주 선택 달력"></div>
            <div style="display:flex; justify-content:center; margin-top:10px;">
                <button onclick="closeModal('monthPickerModal')" style="width:100%; padding:12px; border:none; border-radius:30px; cursor:pointer; background:#fffdf7; color:#543c3c; border:1px solid #eec77d; font-weight:bold; font-size:15px;">닫기</button>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

window.openMonthPicker = function() { 
    ensureMonthPickerModal();
    pickerYear = currentDate.getFullYear(); 
    window.pickerMonth = currentDate.getMonth();
    window.updatePickerUI(); 
    document.getElementById('monthPickerModal').style.setProperty('display', 'flex', 'important'); 
};

window.updatePickerUI = function() {
    const isMobile = window.innerWidth < 1050;
    document.getElementById('pickerYearDisplay').innerText = isMobile
        ? `${pickerYear}년 ${window.pickerMonth + 1}월`
        : `${pickerYear}년`;

    const grid = document.querySelector('.month-picker-grid');
    const weekPicker = document.querySelector('.mobile-week-picker');
    grid.innerHTML = '';
    grid.style.display = isMobile ? 'none' : 'grid';
    weekPicker.style.display = isMobile ? 'block' : 'none';

    if (isMobile) {
        window.renderMobileWeekPicker();
        return;
    }

    for (let i = 0; i < 12; i++) {
        const btn = document.createElement('button'); btn.className = 'month-btn'; btn.innerText = `${i + 1}월`;
        if (pickerYear === currentDate.getFullYear() && i === currentDate.getMonth()) btn.classList.add('active');
        btn.onclick = () => window.selectMonth(i); grid.appendChild(btn);
    }
};

window.renderMobileWeekPicker = function() {
    const container = document.querySelector('.mobile-week-picker');
    if (!container) return;

    const year = pickerYear;
    const month = window.pickerMonth;
    const first = new Date(year, month, 1);
    const last = new Date(year, month + 1, 0);
    const start = new Date(first);
    start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
    const end = new Date(last);
    end.setDate(last.getDate() + ((7 - last.getDay()) % 7));

    container.innerHTML = `
        <div class="mobile-week-picker-hint">이동할 주를 선택해 주세요</div>
        <div class="mobile-week-picker-weekdays">
            <span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="sat">토</span><span class="sun">일</span>
        </div>
        <div class="mobile-week-picker-rows"></div>`;

    const rows = container.querySelector('.mobile-week-picker-rows');
    const selectedMonday = new Date(currentDate);
    selectedMonday.setDate(currentDate.getDate() - ((currentDate.getDay() + 6) % 7));
    selectedMonday.setHours(0, 0, 0, 0);

    for (let monday = new Date(start); monday <= end; monday.setDate(monday.getDate() + 7)) {
        const weekStart = new Date(monday);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'mobile-week-picker-row';
        row.setAttribute('aria-label', `${weekStart.getMonth() + 1}월 ${weekStart.getDate()}일부터 시작하는 주 선택`);
        if (weekStart.getTime() === selectedMonday.getTime()) row.classList.add('active');

        for (let i = 0; i < 7; i++) {
            const date = new Date(weekStart);
            date.setDate(weekStart.getDate() + i);
            const day = document.createElement('span');
            day.className = 'mobile-week-picker-day';
            if (date.getMonth() !== month) day.classList.add('outside');
            if (i === 5) day.classList.add('sat');
            if (i === 6) day.classList.add('sun');
            if (date.toDateString() === new Date().toDateString()) day.classList.add('today');
            day.innerText = date.getDate();
            row.appendChild(day);
        }

        row.onclick = () => window.selectWeek(weekStart);
        rows.appendChild(row);
    }
};

window.changePickerYear = function(offset) {
    if (window.innerWidth < 1050) {
        const next = new Date(pickerYear, window.pickerMonth + offset, 1);
        pickerYear = next.getFullYear();
        window.pickerMonth = next.getMonth();
    } else {
        pickerYear += offset;
    }
    window.updatePickerUI();
};

window.selectWeek = async function(monday) {
    currentDate = new Date(monday);
    closeModal('monthPickerModal');
    await ensureMonthsLoadedForDate(currentDate);
    renderCalendar();
};
window.selectMonth = async function(m) { 
    currentDate.setFullYear(pickerYear); currentDate.setMonth(m); closeModal('monthPickerModal'); 
    await ensureMonthsLoadedForDate(currentDate); renderCalendar(); 
}

function applyQuickMemoPermission() {
    const editor = document.getElementById('quickMemoText');
    if (!editor) return;
    editor.setAttribute('contenteditable', isAdmin ? 'plaintext-only' : 'false');
    editor.setAttribute('aria-readonly', String(!isAdmin));
    editor.dataset.placeholder = isAdmin ? '메모를 입력하세요...' : '등록된 메모가 없습니다.';
}

function updateAdminUI() {
    // 1. 관리자 모드 바디 클래스 토글
    document.body.classList.toggle('admin-mode', isAdmin);

    // 메모는 누구나 볼 수 있고, 작성은 관리자만 가능합니다.
    applyQuickMemoPermission();

    // 2. 관리자 전용 버튼 제어 (클래스 토글 방식)
    const adminButtons = document.querySelectorAll('.admin-only-btn');
    adminButtons.forEach(btn => {
        // isAdmin이 true이면 클래스 추가(보임), false이면 제거(숨김)
        btn.classList.toggle('is-admin-visible', isAdmin);
    });
    
    // 3. 버튼 아이콘 및 상태 업데이트
    const btnAdmin = document.getElementById('adminBtn');
    if(btnAdmin) btnAdmin.classList.toggle('admin-active', isAdmin);
    
    const btnAdminPc = document.getElementById('adminBtn_pc');
    if(btnAdminPc) btnAdminPc.classList.toggle('admin-active', isAdmin);

    const btnAdminMobile = document.getElementById('adminBtn_mobile');
    if(btnAdminMobile) btnAdminMobile.classList.toggle('admin-active', isAdmin);

    // 4. 프로필 이미지 업데이트
    if (isAdmin && currentAdminProfile) {
        document.querySelectorAll('.admin-profile-img').forEach(img => {
            img.src = currentAdminProfile.img;
        });
    }

    applyDraggable(); 
    if (document.getElementById('contentGallery')) renderContentGallery();
}

window.showTab = async function(tab) {
    document.querySelectorAll('.mobile-menu-item').forEach(btn => {
        if (btn.dataset.tab) btn.classList.toggle('active-mobile-tab', btn.dataset.tab === 'schedule');
    });
    document.querySelectorAll('[data-tab]').forEach(btn => {
        if (!btn.classList.contains('mobile-menu-item') && btn.dataset.tab) {
            btn.classList.toggle('active', btn.dataset.tab === 'schedule');
        }
    });

    const calendarTop = document.querySelector('.calendar-top');
    const calendarBody = document.querySelector('.calendar-body');
    const todaySchedulePanel = document.getElementById('todaySchedulePanel');
    const loadingOverlay = document.getElementById('loadingOverlay');

    let needsDataLoad = false;
    const monthKey = `${currentDate.getFullYear()}-${currentDate.getMonth() + 1}`;
    needsDataLoad = !loadedMonths.has(monthKey);
    const isMobile = window.innerWidth < 1050;
    if (isMobile) {
        const target = new Date(currentDate);
        const dayNum = target.getDay();
        const diff = target.getDate() - dayNum + (dayNum === 0 ? -6 : 1);
        const monday = new Date(target.setDate(diff));
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        if (monday.getMonth() !== currentDate.getMonth() && !loadedMonths.has(`${monday.getFullYear()}-${monday.getMonth() + 1}`)) needsDataLoad = true;
        if (sunday.getMonth() !== currentDate.getMonth() && !loadedMonths.has(`${sunday.getFullYear()}-${sunday.getMonth() + 1}`)) needsDataLoad = true;
    }

    if (needsDataLoad && loadingOverlay) {
        loadingOverlay.classList.remove('hidden');
    }

    if(calendarTop) calendarTop.style.display = 'flex';
    if(calendarBody) calendarBody.style.display = 'flex';
    if(todaySchedulePanel) todaySchedulePanel.style.display = 'block';
    window.location.hash = '#schedule';

    try {
        if (needsDataLoad) {
            await new Promise(resolve => setTimeout(resolve, 500)); 
        }
        await ensureMonthsLoadedForDate(currentDate);
        renderCalendar();
    } catch (error) {
        console.error('일정 탭 렌더링 중 오류 발생:', error);
    }
}

window.toggleMobileMenu = function() {
    const container = document.getElementById('mobileMenuContainer'); const iconDefault = document.getElementById('menuIconDefault'); const iconClose = document.getElementById('menuIconClose');
    if (!container) return;
    container.classList.toggle('open');
    if (iconDefault && iconClose) {
        iconDefault.style.display = container.classList.contains('open') ? 'none' : 'block';
        iconClose.style.display = container.classList.contains('open') ? 'block' : 'none';
    }
};

// 하단 메뉴의 동그란 메인 버튼(☰)을 다시 누르면 열려있던 UP 패널을 닫습니다.
// (다른 메뉴 항목들도 항목 선택 후 toggleMobileMenu()를 호출하므로,
//  이 처리는 toggleMobileMenu 내부가 아니라 메인 버튼 클릭에만 별도로 둡니다.)
window.toggleMobileMenuMainBtn = function() {
    const upPanel = document.getElementById('upPanel');
    if (upPanel) upPanel.classList.remove('open', 'show-sheet');
    if (upPanel) updateBoardButtonsState();
    window.toggleMobileMenu();
};

window.handleMobileTab = function(tab) { window.showTab(tab); window.toggleMobileMenu(); };

window.toggleMobileUpBoard = function() {
    const upPanel = document.getElementById('upPanel');
    
    // 열려있던 패널이 있다면 닫기
    if (upPanel) upPanel.classList.remove('show-sheet');
    
    updateBoardButtonsState();
    
    // 모바일도 바로 랭킹 팝업 실행
    window.openUpDirectRanking();
};

window.openUpDirectRanking = async function() {
    try {
        // uplink와 up 컬렉션에서 데이터를 가져옵니다.[cite: 2]
        const [uplinkSnapshot, upSnapshot] = await Promise.all([
            getDocs(collection(db, 'uplink')),
            getDocs(collection(db, 'up'))
        ]);
        
        // 오늘 날짜 구하기 (마감일 체크용)[cite: 2]
        const todayLocal = new Date();
        todayLocal.setHours(0, 0, 0, 0);
        const todayStr = `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, '0')}-${String(todayLocal.getDate()).padStart(2, '0')}`;
        
        let items = [];
        
        // 기한이 지나지 않은 유효한 항목만 배열에 담기[cite: 2]
        uplinkSnapshot.forEach(docSnap => { 
            const data = docSnap.data();
            if (!data.deadline || data.deadline >= todayStr) items.push({ id: docSnap.id, collectionName: 'uplink', ...data }); 
        });
        upSnapshot.forEach(docSnap => { 
            const data = docSnap.data();
            if (!data.deadline || data.deadline >= todayStr) items.push({ id: docSnap.id, collectionName: 'up', ...data }); 
        });
        
        // 마감일이 빠른 순(혹은 등록 최신순)으로 정렬[cite: 2]
        items.sort((a, b) => {
            if (a.deadline && b.deadline) return a.deadline.localeCompare(b.deadline);
            return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
        });
        
        // SOOP 게시판 API 항목 합치기
        try { items = await window.mergeApiUpItems(items, todayStr); } catch (_) {}

        // 진행 중인 UP 콘텐츠를 모두 한 랭킹 모달에 표시
        window.openAllUpRankings(items); // 없어도 모달을 열어 '없음' 안내를 보여줌
        
    } catch (error) {
        console.error("신청한 콘텐츠를 불러오는 중 오류 발생:", error);
        showToast('신청한 콘텐츠를 불러오지 못했습니다.');
    }
};

function ensureDayInfoModal() {
    if (document.getElementById('dayInfoModal')) return;
    const html = `
    <div id="dayInfoModal" style="display:none; position:fixed; inset:0; background:rgba(59,28,34,0.32); z-index:10000; justify-content:center; align-items:center; backdrop-filter:blur(4px);" onclick="if(event.target===this) closeModal('dayInfoModal');">
        <div class="event-modal-box" style="display:flex; flex-direction:column; padding:32px 40px; max-height:85vh; width:fit-content; min-width:600px; max-width:850px; border-radius:25px; background:#fff; border-radius:16px; box-shadow: 0 10px 25px rgba(0,0,0,0.1);">
        <h2 id="dayInfoTitle" style="margin-top:0; margin-bottom:16px; font-family:'TMoneyDungunbaram', sans-serif; color:#7A5A2F; font-size:34px; font-weight:bold; text-align:center; flex-shrink:0;"></h2>
            <div id="dayInfoTabs" style="display:none; gap:8px; overflow-x:auto; overflow-y:hidden; margin-bottom:16px; flex-shrink:0; padding:4px 2px; justify-content:center; flex-wrap:wrap;"></div>
            <div id="dayInfoList" style="flex:1; display:flex; flex-direction:column; gap:20px; align-items:center; overflow-x:hidden; overflow-y:auto; padding:10px 0; width: 100%;"></div>
            <div style="display:flex; justify-content:center; margin-top:24px; flex-shrink:0;">
            <button onclick="closeModal('dayInfoModal')" style="padding:12px 32px; background:#f1f5f9; color:#64748b; border:none; border-radius: 30px; cursor:pointer; font-weight:800; font-size:15px; font-family:'TMoneyDungunbaram', sans-serif;">닫기</button>
            </div>
        </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
}

// 🎮 같은 게임이 등록된 일정을 카드 목록으로 보여줍니다.
async function openGameSchedules(gameName) {
    const normalize = (value) => String(value || '').replace(/\s+/g, '').toLowerCase();

    document.getElementById('gameScheduleModal')?.remove();
    document.body.insertAdjacentHTML('beforeend', `
    <div id="gameScheduleModal">
        <div class="game-schedule-box">
            <h3>${escapeDayMgrHtml(gameName)}</h3>
            <div class="game-schedule-grid"><div class="gallery-empty-msg">불러오는 중...</div></div>
            <button type="button" class="game-schedule-close">닫기</button>
        </div>
    </div>`);
    const modal = document.getElementById('gameScheduleModal');
    const grid = modal.querySelector('.game-schedule-grid');
    modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
    modal.querySelector('.game-schedule-close').onclick = () => modal.remove();

    try {
        if (!searchAllEventsCache) {
            const snapshot = await getDocs(collection(db, 'events'));
            searchAllEventsCache = snapshot.docs.map(docSnap => ({ ...docSnap.data(), id: docSnap.id }));
        }
    } catch (error) {
        console.error('게임 일정 조회 실패:', error);
        grid.innerHTML = '<div class="gallery-empty-msg">일정을 불러오지 못했습니다.</div>';
        return;
    }

    const dateKey = (ev) => String(ev.startDate || ev.dateId || '').split('-').map(part => part.padStart(2, '0')).join('-');
    const results = searchAllEventsCache
        .filter(ev => normalize(ev.gameName) === normalize(gameName) && ev.title !== '일정미정')
        .sort((a, b) => dateKey(b).localeCompare(dateKey(a)));

    grid.innerHTML = results.length ? '' : '<div class="gallery-empty-msg">등록된 일정이 없습니다.</div>';
    results.forEach(ev => {
        const thumb = ev.imageUrl || ev.gameImage || '';
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'gallery-card';
        card.innerHTML = `
            <div class="gallery-card-thumb">${thumb ? `<img src="${escapeDayMgrHtml(thumb)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</div>
            <div class="gallery-card-body">
                <span class="gallery-card-date">${dateKey(ev).replace(/-/g, '.')}</span>
                <div class="gallery-card-title">${escapeDayMgrHtml(ev.title || '')}</div>
            </div>`;
        card.onclick = (e) => {
            e.stopPropagation();
            modal.remove();
            window.jumpToSearchResult(dateKey(ev), ev.id);
        };
        grid.appendChild(card);
    });
}

window.showDayInfo = async function(dateId, dayEvents, selectedEventId = null) {
    ensureDayInfoModal();
    const parts = dateId.split('-');
    document.getElementById('dayInfoTitle').innerText = `${parts[0]}년 ${parts[1]}월 ${parts[2]}일`;

    const list = document.getElementById('dayInfoList');
    list.innerHTML = '';

    list.style.justifyContent = 'flex-start';

    const tabsContainer = document.getElementById('dayInfoTabs');
    tabsContainer.innerHTML = '';
    tabsContainer.style.display = 'none';

    const displayEvents = dayEvents.filter(ev => ev.title !== '일정미정');
    if (!displayEvents || displayEvents.length === 0) {
        list.innerHTML = `<div style="text-align:center; padding:30px 10px; color:#A09586; font-weight:bold; font-family:'TMoneyDungunbaram', sans-serif; width:100%;">등록된 일정이 없습니다.</div>`;
    } else {
        // 일정마다 탭에 표시할 시간/유형 정보를 미리 계산
        const eventMetas = displayEvents.map(ev => {
            const typeClass = ev.type ? scheduleTypeCssName(ev.type) : '';
            const tabTime = ev.time ? formatTime12h(ev.time) : '';
            const tabMeta = [tabTime, ev.type].filter(Boolean).join(' | ');
            return { typeClass, tabMeta };
        });

        // 멤버나 이미지가 등록된 일정을 우선적으로 먼저 보여줌
        const hasRichContent = (ev) => {
            const hasMembers = !!(ev.members && (Array.isArray(ev.members) ? ev.members.length > 0 : String(ev.members).trim() !== ''));
            const hasImage = !!(ev.imageUrl || ev.gameImage);
            return hasMembers || hasImage || !!ev.detail;
        };
        let defaultIndex = selectedEventId
            ? displayEvents.findIndex(ev => ev.id === selectedEventId)
            : -1;
        if (defaultIndex === -1) defaultIndex = displayEvents.findIndex(hasRichContent);
        if (defaultIndex === -1) defaultIndex = 0;

        // 일정이 여러 개면 위에 탭 버튼을 만들어 하나씩 골라보게 함
        const showTabs = displayEvents.length > 1;
        const cardWrappers = [];

        if (showTabs) {
            tabsContainer.style.display = 'flex';
            displayEvents.forEach((ev, idx) => {
                const { typeClass, tabMeta } = eventMetas[idx];
                const tabBtn = document.createElement('button');
                tabBtn.type = 'button';
                tabBtn.className = 'day-info-tab' + (typeClass ? ` ${typeClass}` : '') + (idx === defaultIndex ? ' active' : '');
                tabBtn.innerHTML = `
                    <span class="day-info-tab-title">${ev.title || `일정 ${idx + 1}`}</span>
                    ${tabMeta ? `<span class="day-info-tab-meta">${tabMeta}</span>` : ''}
                `;
                tabBtn.onclick = () => {
                    cardWrappers.forEach((w, i) => { w.style.display = (i === idx) ? 'flex' : 'none'; });
                    tabsContainer.querySelectorAll('.day-info-tab').forEach((b, i) => {
                        b.classList.toggle('active', i === idx);
                    });
                };
                tabsContainer.appendChild(tabBtn);
            });
        }

        displayEvents.forEach((ev, index) => {
            const { typeClass } = eventMetas[index];

            const profsHtml = buildEventProfilesHtml(ev, 'day');

            const cardWrapper = document.createElement('div');
            cardWrapper.style.cssText = 'width: 100%; min-width: 600px; max-width: 850px; flex-direction: column;';
            cardWrapper.style.display = (showTabs && index !== defaultIndex) ? 'none' : 'flex';

            let gameCardHtml = '';
            if (ev.gameName && ev.gameImage) {
                // 1. 스팀 영문 평가를 한국어로 자동 변환
                let korReview = (ev.gameReviews || '')
                    .replace(/Overwhelmingly Positive/ig, "압도적으로 긍정적")
                    .replace(/Very Positive/ig, "매우 긍정적")
                    .replace(/Mostly Positive/ig, "대체로 긍정적")
                    .replace(/Positive/ig, "긍정적")
                    .replace(/Mixed/ig, "복합적")
                    .replace(/Mostly Negative/ig, "대체로 부정적")
                    .replace(/Very Negative/ig, "매우 부정적")
                    .replace(/Overwhelmingly Negative/ig, "압도적으로 부정적")
                    .replace(/Negative/ig, "부정적");

                // 3. 이모지를 뺀 깔끔한 가로형 리스트 UI 구성
                gameCardHtml = `
                    <div class="info-game-card" role="button" tabindex="0" title="이 게임의 다른 일정 보기">
                        <!-- 왼쪽 게임 이미지 -->
                        <img class="info-game-card-img" src="${ev.gameImage}">

                        <!-- 오른쪽 텍스트 정보 영역 -->
                        <div class="info-game-card-body">
                            <span class="info-game-card-title">${ev.gameName}</span>
                            <div class="info-game-card-meta">
                                ${ev.gameGenres ? `<span class="info-game-card-genre" title="장르: ${ev.gameGenres}">장르: ${ev.gameGenres}</span>` : ''}
                                ${korReview ? `<span class="info-game-card-review" title="평가: ${korReview}">평가: ${korReview}</span>` : ''}
                            </div>
                        </div>

                        <!-- 우측 끝 Steam 뱃지 -->
                        ${ev.gameLink ? `<a class="info-game-card-steam" href="${escapeDayMgrHtml(ev.gameLink)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">Steam ↗</a>` : ''}
                    </div>
                `;
            }

            const hasProfs = !!profsHtml;
            const hasImage = !!ev.imageUrl;
            // 일정 없는 휴방에 상세내용이 있으면 제목 없이 상세내용만 보여줍니다.
            const detailOnly = !!(ev.isDummyGlobal && ev.detail);
            const detailHtml = ev.detail
                ? `<div class="info-detail">${escapeDayMgrHtml(ev.detail)}</div>`
                : '';

            cardWrapper.innerHTML = `
                <div class="info-block" style="flex:1; display:flex; flex-direction:column; margin:0;">
                    ${detailOnly ? '' : `<h2 style="text-align:center; margin-top:0; margin-bottom:20px; font-size:34px; font-weight:900; word-break:keep-all;">${ev.title || ''}</h2>`}
                    
                    ${hasProfs ? `<div class="info-profiles" style="display:flex; flex-wrap:wrap; justify-content:center; gap:20px; margin-bottom: 30px;">
                        ${profsHtml}
                    </div>` : ''}
                    
                    <!-- 게임 정보 카드가 포스터 위에 별도로 생성됩니다 -->
                    ${gameCardHtml}
                    
                    <!-- 일반 이미지(포스터)는 하단에 별도로 뜹니다 -->
                    ${hasImage ? `<div class="info-image-container" style="text-align:center; margin-bottom: 20px;">
                        <img src="${ev.imageUrl}" alt="${ev.title}" class="info-image" style="width:70%; max-width:70%; height:auto; display:block; margin:0 auto; border-radius:30px;" onerror="this.outerHTML='<a href=&quot;${ev.imageUrl}&quot; target=&quot;_blank&quot; class=&quot;info-link&quot;>이미지 보기</a>'">
                    </div>` : ''}
                    ${detailHtml}
                </div>
            `;
            
            const gameCard = cardWrapper.querySelector('.info-game-card');
            if (gameCard) {
                gameCard.onclick = () => openGameSchedules(ev.gameName);
                gameCard.onkeydown = (e) => { if (e.key === 'Enter' && e.target === gameCard) openGameSchedules(ev.gameName); };
            }

            list.appendChild(cardWrapper);
            cardWrappers.push(cardWrapper);
        });
    }

    // 공지 게시판(kirababy2 / 105135779)에서 일정 날짜의 글을 불러옵니다.
    const noticeArea = document.createElement('div');
    noticeArea.id = 'dayInfoNoticeArea';
    list.appendChild(noticeArea);
    const escapeHtml = (val = '') => String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const noticeBoardUrl = 'https://www.sooplive.com/station/kirababy2/board/105135779';
    try {
        const normalizedDate = `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
        const response = await fetch(`/api/soop-board?date=${encodeURIComponent(normalizedDate)}`);
        if (!response.ok) throw new Error(`게시판 응답 ${response.status}`);
        const result = await response.json();
        const matchedNotices = Array.isArray(result.items) ? result.items : [];
        if (matchedNotices.length) {
            noticeArea.style.display = 'flex';
            noticeArea.classList.add('notice-day-list');
            noticeArea.classList.toggle('notice-day-list--single', matchedNotices.length === 1);
            matchedNotices.forEach(notice => {
                const title = notice.title || '';
                const desc = notice.description || '';
                const card = document.createElement('a');
                card.href = notice.link || noticeBoardUrl;
                card.target = '_blank';
                card.rel = 'noopener noreferrer';
                card.className = 'notice-post-card';
                card.innerHTML = `
                    <div class="notice-post-header">
                        ${notice.avatar ? `<img class="notice-post-avatar" src="${escapeHtml(notice.avatar)}" alt="" onerror="this.style.display='none'">` : ''}
                        <span class="notice-post-nick">${escapeHtml(notice.nickname || 'KIRA')}</span>
                        ${notice.time ? `<span class="notice-post-time">${escapeHtml(notice.time)}</span>` : ''}
                    </div>
                    <div class="notice-post-body">
                        <div class="notice-post-text">
                            ${title ? `<p class="notice-post-title">${escapeHtml(title)}</p>` : ''}
                            ${desc ? `<p class="notice-post-desc">${escapeHtml(desc)}</p>` : ''}
                        </div>
                        ${notice.thumb ? `<img class="notice-post-thumb" src="${escapeHtml(notice.thumb)}" alt="" onerror="this.style.display='none'">` : ''}
                    </div>
                `;
                noticeArea.appendChild(card);
            });
        }
    } catch (e) {
        console.warn('SOOP 일정 공지 게시판 조회 실패:', e);
        noticeArea.innerHTML = `<a class="notice-board-fallback" href="${noticeBoardUrl}" target="_blank" rel="noopener noreferrer">SOOP 공지 게시판 열기 ↗</a>`;
    }
    document.getElementById('dayInfoModal').style.display = 'flex';
};


Object.assign(window, {
    addMember, deleteMember, openMemberManager,
    renderMemberList, showToast, closeModal, formatTime12h,
    showInfo,
    filterMemberList, openGroupModal, saveGroup, deleteGroup, editGroup,
    cancelGroupEdit, updateGroupSelectedPreview, filterGroupMemberPicker
});

document.addEventListener('contextmenu', function(e) {
    if (!isAdmin && !e.target.closest('#quickMemoText') && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') e.preventDefault();
});
document.addEventListener('selectstart', function(e) {
    if (!isAdmin && !e.target.closest('#quickMemoText') && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') e.preventDefault();
});
document.addEventListener('dragstart', function(e) {
    if (!isAdmin && !e.target.closest('#quickMemoText') && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') e.preventDefault();
});

async function initApp() {
    const loadingOverlay = document.getElementById('loadingOverlay');

    try {
        await initAuth();
        updateAdminUI();

        await loadScheduleTypes();

        await window.showTab('schedule');

    } catch (error) {
        console.error('초기 로딩 중 오류 발생:', error);

    } finally {
        // 이 코드가 실행되어야 투명 로딩막이 사라집니다.
        document.body.classList.remove('is-loading');

        if (loadingOverlay) {
            loadingOverlay.classList.add('hidden');
            setTimeout(() => {
                loadingOverlay.remove();
            }, 500);
        }
    }

    const btnMin = document.getElementById('btnMin');
    if (btnMin) {
        btnMin.innerHTML = `...`;
    }

    const loginBtns = document.querySelectorAll('#adminBtn, #adminBtn_pc, #adminBtn_mobile');
    loginBtns.forEach(btn => {
        btn.onclick = (e) => {
            window.promptAdmin(e);
        };
    });

    let lastWidth = window.innerWidth;
    window.addEventListener('resize', () => {
        if (window.innerWidth !== lastWidth) {
            lastWidth = window.innerWidth;
            renderCalendar();
        }
    });

    // 달력을 먼저 보여준 뒤, 부가 Firebase 데이터는 유휴 시간에 불러옵니다.
    syncLoadingImageSetting();
    scheduleDeferredDataLoad();
}

window.addEventListener('unhandledrejection', (event) => {
    console.error('Unhandled promise rejection:', event.reason);

    const loadingOverlay = document.getElementById('loadingOverlay');

    if (loadingOverlay) {
        loadingOverlay.classList.add('hidden');
    }
});

window.addEventListener('error', () => {
    const loadingOverlay = document.getElementById('loadingOverlay');

    if (loadingOverlay) {
        loadingOverlay.classList.add('hidden');
    }
});

document.addEventListener('DOMContentLoaded', () => {
    console.log("DOMContentLoaded 실행");
    initApp();
    document.getElementById('soopLiveStatus')?.addEventListener('mouseenter', reopenLiveBroadcastCard);
    updateSoopLiveStatus();
    setInterval(updateSoopLiveStatus, 60000);
    setInterval(updateLiveElapsedLabel, 60000);
});


// =========================================
// 🎨 그림판 (Paint) 기능
// =========================================


// 기능별 모듈은 사용자가 처음 열 때만 내려받고 초기화합니다.
let paintFeaturePromise = null;
let gameFeaturePromise = null;

function loadPaintFeature() {
    if (!paintFeaturePromise) {
        paintFeaturePromise = import('./paint.js?v=20260924-modules').then(({ initPaintFeature }) => {
            initPaintFeature({ showToast: window.showToast, closeModal: window.closeModal });
        });
    }
    return paintFeaturePromise;
}

function loadGameFeature() {
    if (!gameFeaturePromise) {
        gameFeaturePromise = loadDirectoryData()
            .then(() => import('./games.js?v=20260924-modules'))
            .then(({ initGameFeature }) => {
                initGameFeature({
                    getMembers: () => members,
                    showToast: window.showToast,
                    closeModal: window.closeModal,
                    loadAndRenderContentPage
                });
            });
    }
    return gameFeaturePromise;
}

window.openPaintModal = async function (...args) {
    const placeholder = window.openPaintModal;
    await loadPaintFeature();
    if (window.openPaintModal !== placeholder) return window.openPaintModal(...args);
};

for (const functionName of ['openGameModal', 'openContentPage', 'goToSchedulePage']) {
    window[functionName] = async function (...args) {
        const placeholder = window[functionName];
        await loadGameFeature();
        if (window[functionName] !== placeholder) return window[functionName](...args);
    };
}

const QUICK_MEMO_DOC = doc(db, 'settings', 'quick_memo');
let quickMemoSaveTimer = null;
window.openQuickMemo = function() {
    const modal = document.getElementById('quickMemoModal');
    const editor = document.getElementById('quickMemoText');
    if (!modal || !editor) return;
    applyQuickMemoPermission();
    modal.classList.add('open');
    getDoc(QUICK_MEMO_DOC).then(snapshot => {
        if (!modal.classList.contains('open')) return;
        editor.innerHTML = snapshot.exists() ? (snapshot.data().html || '') : '';
        if (isAdmin) editor.focus();
    }).catch(error => console.error('메모 불러오기 실패:', error));
};
window.closeQuickMemo = function() { document.getElementById('quickMemoModal')?.classList.remove('open'); };
window.saveQuickMemo = function() {
    if (!isAdmin) return;
    const editor = document.getElementById('quickMemoText');
    if (!editor) return;
    clearTimeout(quickMemoSaveTimer);
    quickMemoSaveTimer = setTimeout(() => setDoc(QUICK_MEMO_DOC, { html: editor.innerHTML, updatedAt: new Date() }, { merge: true })
        .catch(error => {
            console.error('메모 저장 실패:', error, '로그인 UID:', auth.currentUser?.uid);
            showToast(error.code === 'permission-denied'
                ? '메모 저장 권한이 없습니다. Firebase 규칙의 관리자 UID를 확인해 주세요.'
                : `메모 저장 실패: ${error.code || error.message}`);
        }), 500);
};
window.startQuickMemoDrag = function(event) {
    if (event.target.closest('button') || event.button !== 0) return;
    const win = document.querySelector('.quick-memo-window');
    if (!win) return;
    const rect = win.getBoundingClientRect();
    const offsetX = event.clientX - rect.left;
    const offsetY = event.clientY - rect.top;
    win.style.position = 'fixed'; win.style.margin = '0';
    win.style.left = rect.left + 'px'; win.style.top = rect.top + 'px';
    const move = (e) => {
        win.style.left = Math.max(0, Math.min(innerWidth - win.offsetWidth, e.clientX - offsetX)) + 'px';
        win.style.top = Math.max(0, Math.min(innerHeight - 80, e.clientY - offsetY)) + 'px';
    };
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop); };
    addEventListener('pointermove', move); addEventListener('pointerup', stop, { once: true });
};window.startQuickMemoResize = function(event, axis = 'both') {
    event.preventDefault();
    event.stopPropagation();
    const win = document.querySelector('.quick-memo-window');
    if (!win) return;
    const rect = win.getBoundingClientRect();
    const startX = event.clientX, startY = event.clientY;
    const startW = rect.width, startH = rect.height;
    win.style.position = 'fixed';
    win.style.margin = '0';
    win.style.left = rect.left + 'px';
    win.style.top = rect.top + 'px';
    const move = (e) => {
        if (axis !== 'y') win.style.width = Math.max(320, Math.min(innerWidth - rect.left, startW + e.clientX - startX)) + 'px';
        if (axis !== 'x') win.style.height = Math.max(360, Math.min(innerHeight - rect.top, startH + e.clientY - startY)) + 'px';
    };
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop, { once: true });
};

// 📱 모바일: TODAY 일정이 늘어나도 헤더 장식이 TODAY 박스 위에 붙어 있도록 위치를 맞춥니다.
(function keepDecoAboveToday() {
    const DECO_OFFSET = 101; // TODAY 박스 윗선에서 장식 윗부분까지의 거리(px). 키우면 더 위로 올라갑니다.
    const deco = document.querySelector('.container-corner-deco');
    const panel = document.getElementById('todaySchedulePanel');
    if (!deco || !panel) return;
    const mobile = window.matchMedia('(max-width: 1049px)');
    const update = () => {
        if (!mobile.matches) { deco.style.removeProperty('top'); return; }
        const gap = panel.getBoundingClientRect().top - deco.parentElement.getBoundingClientRect().top;
        deco.style.setProperty('top', `${Math.round(gap - DECO_OFFSET)}px`, 'important');
    };
    new ResizeObserver(update).observe(panel);
    window.addEventListener('resize', update);
    update();
})();
