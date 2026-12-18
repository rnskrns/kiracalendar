let initialized = false;

export function initPaintFeature(deps = {}) {
    if (initialized) return;
    initialized = true;
    const showToast = (...args) => deps.showToast?.(...args);
    const closeModal = (...args) => deps.closeModal?.(...args);

(function() {
    let ctx = null;
    let canvas = null;
    let drawing = false;
    let currentTool = 'pen';
    let lastX = 0, lastY = 0;
    let shapeStart = null;
    let shapePreviewBase = null;
    let undoStack = [];
    let resizeObserver = null;

    function getCursorPreviewEl() {
        return document.getElementById('paintCursorPreview');
    }

    // 현재 도구/굵기 설정에 맞는 미리보기 원의 지름(캔버스 CSS 픽셀 기준)을 구한다.
    // applyPaintStyle()에서 실제로 사용하는 lineWidth 계산과 동일하게 맞춘다.
    function getPreviewDiameter() {
        const sizeInput = document.getElementById('paintSize');
        const size = sizeInput ? parseInt(sizeInput.value, 10) || 4 : 4;
        if (currentTool === 'eraser') return Math.max(size, 8);
        if (currentTool === 'brush') return Math.max(size * 1.7, 2);
        return size;
    }

    function updateCursorPreview(pos) {
        const preview = getCursorPreviewEl();
        if (!preview) return;
        if (currentTool === 'fill') {
            preview.style.display = 'none';
            return;
        }
        const diameter = Math.max(getPreviewDiameter(), 4);
        preview.style.width = diameter + 'px';
        preview.style.height = diameter + 'px';
        preview.style.left = pos.x + 'px';
        preview.style.top = pos.y + 'px';

        if (currentTool === 'eraser') {
            preview.style.background = 'rgba(255,255,255,0.9)';
            preview.style.borderColor = 'rgba(100,100,100,0.6)';
        } else {
            const colorInput = document.getElementById('paintColor');
            const color = colorInput ? colorInput.value : '#333333';
            preview.style.background = 'transparent';
            preview.style.borderColor = color;
        }
    }

    function showCursorPreview() {
        const preview = getCursorPreviewEl();
        if (preview && currentTool !== 'fill') preview.style.display = 'block';
    }

    function hideCursorPreview() {
        const preview = getCursorPreviewEl();
        if (preview) preview.style.display = 'none';
    }

    function getCanvas() {
        if (!canvas) canvas = document.getElementById('paintCanvas');
        if (canvas && !ctx) ctx = canvas.getContext('2d');
        return canvas;
    }

    function fitCanvasToContainer(preserve) {
        const cv = getCanvas();
        if (!cv) return;
        const wrap = cv.parentElement;
        const ratio = window.devicePixelRatio || 1;
        const w = wrap.clientWidth;
        const h = wrap.clientHeight;

        // 전체화면 전환 중 컨테이너 크기가 순간적으로 0이 되는 경우가 있어,
        // 이때 리사이즈를 진행하면 캔버스가 사실상 사라지므로 무시한다.
        if (w === 0 || h === 0) return;

        // 이전에는 toDataURL()+Image로 비동기 백업/복원을 했는데,
        // fullscreenchange와 ResizeObserver가 거의 동시에 이 함수를 호출하면
        // 첫 호출이 캔버스를 지운 직후(이미지 복원 전) 두 번째 호출이
        // "빈 캔버스"를 백업으로 캡처해버리는 경쟁 조건(race condition)이 생겨
        // 그림이 사라지는 원인이 되었다. drawImage로 동기적으로 백업/복원하도록 수정.
        let tempCanvas = null;
        if (preserve && cv.width > 0 && cv.height > 0) {
            tempCanvas = document.createElement('canvas');
            tempCanvas.width = cv.width;
            tempCanvas.height = cv.height;
            tempCanvas.getContext('2d').drawImage(cv, 0, 0);
        }

        cv.width = Math.max(1, Math.round(w * ratio));
        cv.height = Math.max(1, Math.round(h * ratio));
        ctx = cv.getContext('2d');
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (tempCanvas) {
            ctx.drawImage(tempCanvas, 0, 0, tempCanvas.width, tempCanvas.height, 0, 0, w, h);
        }
    }

    function getPos(e) {
        const cv = getCanvas();
        const rect = cv.getBoundingClientRect();
        if (e.touches && e.touches.length > 0) {
            return { x: e.touches[0].clientX - rect.left, y: e.touches[0].clientY - rect.top };
        }
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    function pushUndoState() {
        const cv = getCanvas();
        if (!cv) return;
        try {
            undoStack.push(cv.toDataURL());
            if (undoStack.length > 25) undoStack.shift();
        } catch (err) { /* ignore */ }
    }

    function applyPaintStyle() {
        const sizeInput = document.getElementById('paintSize');
        const colorInput = document.getElementById('paintColor');
        const size = sizeInput ? parseInt(sizeInput.value, 10) || 4 : 4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;

        if (currentTool === 'eraser') {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = Math.max(size, 8);
            return;
        }

        ctx.strokeStyle = colorInput ? colorInput.value : '#333333';
        ctx.lineWidth = size;

        if (currentTool === 'brush') {
            ctx.lineWidth = Math.max(size * 1.7, 2);
            ctx.globalAlpha = 0.95;
        }
    }

    // 클릭한 지점과 같은(비슷한) 색으로 연결된 영역을 새 색으로 채우는 페인트통(Flood Fill) 알고리즘.
    // 스캔라인 방식으로 구현해 큰 캔버스에서도 빠르게 동작한다.
    function floodFill(startXcss, startYcss, fillColorHex) {
        const cv = getCanvas();
        if (!cv || !ctx) return;
        const ratio = window.devicePixelRatio || 1;
        const w = cv.width;
        const h = cv.height;
        if (w === 0 || h === 0) return;

        // CSS 픽셀 좌표 -> 실제 캔버스 픽셀 좌표로 변환
        const startX = Math.floor(startXcss * ratio);
        const startY = Math.floor(startYcss * ratio);
        if (startX < 0 || startY < 0 || startX >= w || startY >= h) return;

        const hex = fillColorHex.replace('#', '');
        const fr = parseInt(hex.substring(0, 2), 16) || 0;
        const fg = parseInt(hex.substring(2, 4), 16) || 0;
        const fb = parseInt(hex.substring(4, 6), 16) || 0;
        const fa = 255;

        const imageData = ctx.getImageData(0, 0, w, h);
        const data = imageData.data;

        const startIdx = (startY * w + startX) * 4;
        const tr = data[startIdx], tg = data[startIdx + 1], tb = data[startIdx + 2], ta = data[startIdx + 3];

        // 이미 같은 색이면 채울 필요 없음
        if (tr === fr && tg === fg && tb === fb && ta === fa) return;

        // 손그림의 안티앨리어싱(경계가 살짝 섞인 색)까지 자연스럽게 채워지도록 약간의 오차 허용
        const tolerance = 40;
        const toleranceSq = tolerance * tolerance;
        function matches(idx) {
            const dr = data[idx] - tr;
            const dg = data[idx + 1] - tg;
            const db = data[idx + 2] - tb;
            const da = data[idx + 3] - ta;
            return (dr * dr + dg * dg + db * db + da * da) <= toleranceSq;
        }

        const stack = [[startX, startY]];
        while (stack.length) {
            const [x, y] = stack.pop();
            const idx = (y * w + x) * 4;
            if (!matches(idx)) continue;

            let left = x;
            while (left > 0 && matches((y * w + (left - 1)) * 4)) left--;
            let right = x;
            while (right < w - 1 && matches((y * w + (right + 1)) * 4)) right++;

            let spanAbove = false;
            let spanBelow = false;

            for (let px = left; px <= right; px++) {
                const pos = (y * w + px) * 4;
                data[pos] = fr;
                data[pos + 1] = fg;
                data[pos + 2] = fb;
                data[pos + 3] = fa;

                if (y > 0) {
                    const abovePos = ((y - 1) * w + px) * 4;
                    if (matches(abovePos)) {
                        if (!spanAbove) { stack.push([px, y - 1]); spanAbove = true; }
                    } else {
                        spanAbove = false;
                    }
                }
                if (y < h - 1) {
                    const belowPos = ((y + 1) * w + px) * 4;
                    if (matches(belowPos)) {
                        if (!spanBelow) { stack.push([px, y + 1]); spanBelow = true; }
                    } else {
                        spanBelow = false;
                    }
                }
            }
        }

        ctx.putImageData(imageData, 0, 0);
    }

    function drawShape(tool, start, end) {
        if (!ctx) return;
        const colorInput = document.getElementById('paintColor');
        const sizeInput = document.getElementById('paintSize');
        const size = sizeInput ? parseInt(sizeInput.value, 10) || 4 : 4;
        const strokeColor = colorInput ? colorInput.value : '#333333';

        ctx.save();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = size;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.beginPath();

        const x1 = start.x;
        const y1 = start.y;
        const x2 = end.x;
        const y2 = end.y;
        const dx = x2 - x1;
        const dy = y2 - y1;

        if (tool === 'line' || tool === 'arrow') {
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            if (tool === 'arrow') {
                const angle = Math.atan2(y2 - y1, x2 - x1);
                const arrowSize = Math.max(size * 2.2, 10);
                ctx.moveTo(x2, y2);
                ctx.lineTo(x2 - arrowSize * Math.cos(angle - Math.PI / 6), y2 - arrowSize * Math.sin(angle - Math.PI / 6));
                ctx.moveTo(x2, y2);
                ctx.lineTo(x2 - arrowSize * Math.cos(angle + Math.PI / 6), y2 - arrowSize * Math.sin(angle + Math.PI / 6));
            }
        } else if (tool === 'rect') {
            ctx.strokeRect(x1, y1, dx, dy);
        } else if (tool === 'circle') {
            const centerX = (x1 + x2) / 2;
            const centerY = (y1 + y2) / 2;
            const radiusX = Math.abs(dx) / 2;
            const radiusY = Math.abs(dy) / 2;
            ctx.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, Math.PI * 2);
        } else if (tool === 'star') {
            // 드래그한 사각 영역에 맞춰 5개 꼭짓점을 가진, 끝이 둥근 귀여운 별을 그린다.
            const centerX = (x1 + x2) / 2;
            const centerY = (y1 + y2) / 2;
            const outerRadiusX = Math.abs(dx) / 2;
            const outerRadiusY = Math.abs(dy) / 2 || outerRadiusX;
            const innerRatio = 0.42;
            const spikes = 5;
            const rotation = -Math.PI / 2; // 위쪽 꼭짓점이 위로 향하도록

            // 별의 꼭짓점 좌표를 먼저 구한다.
            const points = [];
            for (let i = 0; i < spikes * 2; i++) {
                const angle = rotation + (Math.PI / spikes) * i;
                const rX = (i % 2 === 0) ? outerRadiusX : outerRadiusX * innerRatio;
                const rY = (i % 2 === 0) ? outerRadiusY : outerRadiusY * innerRatio;
                points.push({
                    x: centerX + Math.cos(angle) * rX,
                    y: centerY + Math.sin(angle) * rY,
                    isTip: i % 2 === 0
                });
            }

            // 각 꼭짓점을 뾰족한 직선 대신 둥글린 곡선으로 이어 붙인다.
            // 바깥쪽 뾰족한 끝(isTip)은 더 둥글게, 안쪽 골짜기는 살짝만 둥글게 해서
            // 통통하고 귀여운 느낌을 준다.
            const n = points.length;
            const cornerPoint = (i) => {
                const curr = points[i];
                const prev = points[(i - 1 + n) % n];
                const next = points[(i + 1) % n];
                const round = curr.isTip ? 0.34 : 0.16;
                const inX = curr.x + (prev.x - curr.x) * round;
                const inY = curr.y + (prev.y - curr.y) * round;
                const outX = curr.x + (next.x - curr.x) * round;
                const outY = curr.y + (next.y - curr.y) * round;
                return { inX, inY, outX, outY };
            };

            const first = cornerPoint(0);
            ctx.moveTo(first.inX, first.inY);
            for (let i = 0; i < n; i++) {
                const c = cornerPoint(i);
                ctx.quadraticCurveTo(points[i].x, points[i].y, c.outX, c.outY);
                const nextC = cornerPoint((i + 1) % n);
                ctx.lineTo(nextC.inX, nextC.inY);
            }
            ctx.closePath();
        }

        if (tool !== 'rect') {
            ctx.stroke();
        }
        ctx.restore();
    }

    function redrawCanvasWithPreview(previewEnd) {
        const cv = getCanvas();
        if (!cv || !shapePreviewBase) return;

        const img = new Image();
        img.onload = () => {
            const wrap = cv.parentElement;
            const ratio = window.devicePixelRatio || 1;
            const w = wrap ? wrap.clientWidth : cv.clientWidth;
            const h = wrap ? wrap.clientHeight : cv.clientHeight;

            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            if (previewEnd && shapeStart) {
                drawShape(currentTool, shapeStart, previewEnd);
            }
        };
        img.src = shapePreviewBase;
    }

    function startDraw(e) {
        e.preventDefault();
        const cv = getCanvas();
        if (!cv) return;
        pushUndoState();
        drawing = true;
        const pos = getPos(e);
        lastX = pos.x; lastY = pos.y;
        shapeStart = { x: pos.x, y: pos.y };
        shapePreviewBase = null;

        if (currentTool === 'fill') {
            const colorInput = document.getElementById('paintColor');
            const fillColor = colorInput ? colorInput.value : '#333333';
            floodFill(pos.x, pos.y, fillColor);
            drawing = false;
            return;
        }

        if (currentTool === 'pen' || currentTool === 'brush' || currentTool === 'eraser') {
            ctx.beginPath();
            ctx.moveTo(lastX, lastY);
            applyPaintStyle();
        } else if (['line', 'arrow', 'rect', 'circle', 'star'].includes(currentTool)) {
            shapePreviewBase = cv.toDataURL();
        }
    }

    function moveDraw(e) {
        const pos = getPos(e);
        updateCursorPreview(pos);
        if (!drawing) return;
        e.preventDefault();
        lastX = pos.x; lastY = pos.y;

        if (currentTool === 'pen' || currentTool === 'brush' || currentTool === 'eraser') {
            applyPaintStyle();
            ctx.lineTo(pos.x, pos.y);
            ctx.stroke();
        } else if (['line', 'arrow', 'rect', 'circle', 'star'].includes(currentTool)) {
            redrawCanvasWithPreview({ x: pos.x, y: pos.y });
        }
    }

    function endDraw() {
        if (!drawing) return;
        if (shapeStart && ['line', 'arrow', 'rect', 'circle', 'star'].includes(currentTool)) {
            drawShape(currentTool, shapeStart, { x: lastX, y: lastY });
        }
        drawing = false;
        shapeStart = null;
        shapePreviewBase = null;
    }

    function bindEvents() {
        const cv = getCanvas();
        if (!cv || cv.dataset.bound === '1') return;
        cv.dataset.bound = '1';

        cv.addEventListener('mousedown', startDraw);
        cv.addEventListener('mousemove', moveDraw);
        window.addEventListener('mouseup', endDraw);
        cv.addEventListener('mouseleave', () => { endDraw(); hideCursorPreview(); });
        cv.addEventListener('mouseenter', showCursorPreview);

        cv.addEventListener('touchstart', startDraw, { passive: false });
        cv.addEventListener('touchmove', moveDraw, { passive: false });
        cv.addEventListener('touchend', () => { endDraw(); hideCursorPreview(); });
        cv.addEventListener('touchcancel', () => { endDraw(); hideCursorPreview(); });

        const sizeInput = document.getElementById('paintSize');
        const sizeLabel = document.getElementById('paintSizeLabel');
        if (sizeInput && sizeLabel) {
            sizeInput.addEventListener('input', () => {
                sizeLabel.textContent = sizeInput.value + 'px';
            });
        }

        if (!resizeObserver && 'ResizeObserver' in window) {
            resizeObserver = new ResizeObserver(() => fitCanvasToContainer(true));
            resizeObserver.observe(cv.parentElement);
        }
    }

    window.openPaintModal = function() {
        const modal = document.getElementById('paintModal');
        if (!modal) return;
        modal.style.display = 'flex';
        undoStack = [];
        setTimeout(() => {
            bindEvents();
            fitCanvasToContainer(false);
        }, 0);
    };

    // 그림판이 열려 있을 때 Ctrl+Z(Mac: Cmd+Z)로 되돌리기 실행
    document.addEventListener('keydown', (e) => {
        const modal = document.getElementById('paintModal');
        if (!modal || modal.style.display === 'none' || getComputedStyle(modal).display === 'none') return;

        const key = (e.key || '').toLowerCase();
        if ((e.ctrlKey || e.metaKey) && key === 'z' && !e.shiftKey) {
            e.preventDefault();
            window.paintUndo();
        }
    });

    function doClosePaintModal() {
        if (typeof closeModal === 'function') {
            closeModal('paintModal');
        } else {
            const modal = document.getElementById('paintModal');
            if (modal) modal.style.display = 'none';
        }
    }

    window.closePaintModal = function() {
        // 전체화면 상태에서 그림판을 닫으면(display:none 처리) 브라우저가
        // 전체화면 모드에서 자동으로 빠져나오지 못하는 경우가 있어,
        // 모달을 닫기 전에 반드시 전체화면부터 먼저 해제한다.
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {}).finally(doClosePaintModal);
        } else {
            doClosePaintModal();
        }
    };

    window.togglePaintFullscreen = async function() {
        const paintContent = document.querySelector('#paintModal .paint-modal-content');
        if (!paintContent) return;

        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            } else {
                await paintContent.requestFullscreen();
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast('전체 화면으로 전환할 수 없어요.');
        }
    };

    document.addEventListener('fullscreenchange', () => {
        const button = document.getElementById('paintFullscreenBtn');
        const isFullscreen = Boolean(document.fullscreenElement);
        if (button) {
            button.textContent = isFullscreen ? '⛶' : '⛶';
            button.title = isFullscreen ? '전체 화면 종료' : '전체 화면';
            button.setAttribute('aria-label', button.title);
        }
        setTimeout(() => fitCanvasToContainer(true), 0);
    });

    window.setPaintTool = function(tool) {
        currentTool = tool;
        const toolButtons = [
            ['paintPenBtn', 'pen'],
            ['paintBrushBtn', 'brush'],
            ['paintEraserBtn', 'eraser'],
            ['paintFillBtn', 'fill'],
            ['paintLineBtn', 'line'],
            ['paintArrowBtn', 'arrow'],
            ['paintRectBtn', 'rect'],
            ['paintCircleBtn', 'circle'],
            ['paintStarBtn', 'star']
        ];

        toolButtons.forEach(([id, value]) => {
            const btn = document.getElementById(id);
            if (btn) btn.classList.toggle('active', tool === value);
        });

        const cv = getCanvas();
        if (cv) cv.style.cursor = (tool === 'fill') ? 'pointer' : 'crosshair';
    };

    window.setPaintColor = function(color) {
        const colorInput = document.getElementById('paintColor');
        if (colorInput) colorInput.value = color;
    };

    window.paintUndo = function() {
        const cv = getCanvas();
        if (!cv || undoStack.length === 0) return;
        const dataUrl = undoStack.pop();
        const img = new Image();
        img.onload = () => {
            const w = cv.parentElement.clientWidth;
            const h = cv.parentElement.clientHeight;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, cv.width, cv.height);
            const ratio = window.devicePixelRatio || 1;
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
        };
        img.src = dataUrl;
    };

    window.paintClear = function() {
        const cv = getCanvas();
        if (!cv) return;
        pushUndoState();
        const w = cv.parentElement.clientWidth;
        const h = cv.parentElement.clientHeight;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
    };

    window.paintSaveImage = function() {
        const cv = getCanvas();
        if (!cv) return;
        const link = document.createElement('a');
        link.download = 'drawing_' + Date.now() + '.png';
        link.href = cv.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        if (typeof showToast === 'function') showToast('그림을 저장했어요! 🎨');
    };
})();
}
