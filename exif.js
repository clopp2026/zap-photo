/* ZAP PHOTO — EXIF 확인·삭제. 사진은 브라우저 안에서만 처리되고 어디에도 전송되지 않습니다. */
(function () {
    'use strict';
    const E = window.ZP_E || {};
    const $ = id => document.getElementById(id);
    const EXIFR = 'https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full.umd.js';
    const HEIC_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/heic2any/0.0.4/heic2any.min.js';
    const ZIP_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
    const loaded = {};
    function loadScript(src) {
        if (!loaded[src]) loaded[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('load')); }; document.head.appendChild(s); });
        return loaded[src];
    }
    function toast(m) { const t = $('toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); }
    function fmt(b) { if (b < 1024) return b + ' B'; if (b < 1048576) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB'; return (b / 1048576).toFixed(2) + ' MB'; }
    function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
    function baseName(n) { return (n || 'photo').replace(/\.[^.]+$/, '') || 'photo'; }
    /* 아이폰·아이패드: 사진은 공유 시트(이미지 저장)로 보내야 사진첩에 들어감 */
    const IOS_DEV = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const KO_UI = document.documentElement.lang !== 'en';
    const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
    const asFile = (blob, name) => new File([blob], name, { type: blob.type || MIME[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream' });
    function holdSheet(list) {
        const old = document.getElementById('zap-hold'); if (old) old.remove();
        const d = document.createElement('div'); d.id = 'zap-hold';
        d.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.88);overflow:auto;padding:20px 16px 40px;text-align:center;color:#fff;font:800 15px "Noto Sans KR",sans-serif';
        d.innerHTML = '<p style="margin:6px 0 16px">' + (KO_UI ? '사진을 꾹 눌러 "사진 앱에 저장"을 누르세요' : 'Press and hold a photo, then tap "Save to Photos"') + '</p>';
        list.forEach(([b]) => { const im = document.createElement('img'); im.src = URL.createObjectURL(b); im.style.cssText = 'display:block;max-width:100%;margin:0 auto 14px;border-radius:12px;border:3px solid #fff'; d.appendChild(im); });
        const x = document.createElement('button'); x.textContent = KO_UI ? '닫기' : 'Close';
        x.style.cssText = 'position:sticky;bottom:0;margin-top:6px;padding:12px 28px;border-radius:999px;border:3px solid #fff;background:#111;color:#fff;font:900 15px "Noto Sans KR",sans-serif';
        x.onclick = () => d.remove(); d.appendChild(x); document.body.appendChild(d);
    }
    // 여러 장을 한 번에 사진첩으로. 이미지가 아니거나 iOS가 아니면 false
    async function saveToPhotos(list) {
        if (!IOS_DEV || !list.length) return false;
        const files = list.map(([b, n]) => asFile(b, n));
        if (!files.every(f => /^image\//.test(f.type))) return false;
        try { if (navigator.canShare && navigator.canShare({ files })) { await navigator.share({ files }); return true; } }
        catch (e) { if (e && e.name === 'AbortError') return true; }
        holdSheet(list); return true;
    }
    async function download(blob, name) {
        if (await saveToPhotos([[blob, name]])) return;
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    function isHeic(f, b) { return /\.(heic|heif)$/i.test(f.name || '') || /image\/hei[cf]/i.test(f.type || '') || (b && b.length > 12 && String.fromCharCode(...b.slice(4, 8)) === 'ftyp' && /hei|mif1|msf1|avif/.test(String.fromCharCode(...b.slice(8, 12)))); }
    const tpl = (s, o) => String(s).replace(/\{(\w+)\}/g, (_, k) => o[k] ?? '');

    /* ---------- 형식 판별 ---------- */
    function kind(b) {
        if (b[0] === 0xFF && b[1] === 0xD8) return 'jpeg';
        if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
        if (String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'webp';
        return 'other';
    }

    /* ---------- JPEG: 메타데이터 세그먼트만 무손실 제거 ---------- */
    function orientApp1(o) {
        const b = new Uint8Array(36); const v = new DataView(b.buffer);
        b.set([0xFF, 0xE1]); v.setUint16(2, 34); b.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4); // "Exif\0\0"
        b.set([0x4D, 0x4D, 0x00, 0x2A], 10); v.setUint32(14, 8);                          // TIFF 헤더 (빅엔디언)
        v.setUint16(18, 1); v.setUint16(20, 0x0112); v.setUint16(22, 3); v.setUint32(24, 1); v.setUint16(28, o); // Orientation 태그 1개
        v.setUint32(32, 0);
        return b;
    }
    function stripJpeg(b, orient) {
        const out = [b.slice(0, 2)]; let i = 2, inserted = false;
        const ins = () => { if (!inserted && orient > 1) out.push(orientApp1(orient)); inserted = true; };
        while (i + 4 <= b.length) {
            if (b[i] !== 0xFF) return null;
            const m = b[i + 1];
            if (m === 0xFF) { i++; continue; }
            if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { out.push(b.slice(i, i + 2)); i += 2; continue; }
            if (m === 0xDA || m === 0xD9) { ins(); out.push(b.slice(i)); break; }
            const len = (b[i + 2] << 8) | b[i + 3], seg = b.slice(i, i + 2 + len);
            const isApp = m >= 0xE0 && m <= 0xEF;
            let keep = !isApp && m !== 0xFE;                                   // COM(주석) 제거
            if (m === 0xE0) keep = true;                                       // JFIF
            if (m === 0xEE) keep = true;                                       // Adobe (색 변환 정보)
            if (m === 0xE2 && String.fromCharCode(...seg.slice(4, 15)) === 'ICC_PROFILE') keep = true; // 색 프로필은 유지
            if (!isApp && m !== 0xFE) ins();                                   // 방향 정보는 첫 테이블 앞(APP0 뒤)에
            if (keep) out.push(seg);
            if (m === 0xE0) ins();
            i += 2 + len;
        }
        return new Blob(out, { type: 'image/jpeg' });
    }
    /* ---------- PNG: 텍스트·EXIF 청크 제거 ---------- */
    function stripPng(b) {
        const out = [b.slice(0, 8)]; let i = 8; const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
        const drop = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
        while (i + 12 <= b.length) {
            const len = v.getUint32(i), type = String.fromCharCode(...b.slice(i + 4, i + 8));
            if (!drop.has(type)) out.push(b.slice(i, i + 12 + len));
            i += 12 + len; if (type === 'IEND') break;
        }
        return new Blob(out, { type: 'image/png' });
    }
    /* ---------- WebP: EXIF·XMP 청크 제거 ---------- */
    function stripWebp(b) {
        const parts = []; let i = 12; const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
        while (i + 8 <= b.length) {
            const id = String.fromCharCode(...b.slice(i, i + 4)), size = v.getUint32(i + 4, true), end = i + 8 + size + (size & 1);
            if (id !== 'EXIF' && id !== 'XMP ') {
                const c = b.slice(i, Math.min(end, b.length));
                if (id === 'VP8X') c[8] &= ~0x0C; // EXIF·XMP 플래그 끄기
                parts.push(c);
            }
            i = end;
        }
        const body = parts.reduce((s, p) => s + p.length, 0), head = new Uint8Array(12);
        head.set(b.slice(0, 12)); new DataView(head.buffer).setUint32(4, body + 4, true);
        return new Blob([head, ...parts], { type: 'image/webp' });
    }
    /* ---------- 그 외(HEIC 등): 다시 그려서 JPG로 ---------- */
    async function reencode(file, heic) {
        let src = file;
        if (heic) {
            let bmp = null; try { bmp = await createImageBitmap(file); } catch (e) { }
            if (!bmp) { await loadScript(HEIC_LIB); let o = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.95 }); src = Array.isArray(o) ? o[0] : o; } else bmp.close();
        }
        const bmp = await createImageBitmap(src, { imageOrientation: 'from-image' });
        const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
        const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(bmp, 0, 0); bmp.close();
        const blob = await new Promise((res, rej) => cv.toBlob(x => x ? res(x) : rej(new Error('encode')), 'image/jpeg', 0.92));
        cv.width = cv.height = 0; return blob;
    }

    /* ---------- 메타데이터 읽기 ---------- */
    async function readMeta(file) {
        await loadScript(EXIFR);
        let m = null, orient = 1;
        let srcIn = file;
        try { // WebP는 EXIF 청크를 직접 꺼내서 읽기
            const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
            if (kind(head) === 'webp') {
                const b = new Uint8Array(await file.arrayBuffer()), v = new DataView(b.buffer); let i = 12; srcIn = null;
                while (i + 8 <= b.length) { const id = String.fromCharCode(...b.slice(i, i + 4)), sz = v.getUint32(i + 4, true); if (id === 'EXIF') { let p = b.slice(i + 8, i + 8 + sz); if (String.fromCharCode(...p.slice(0, 4)) === 'Exif') p = p.slice(6); srcIn = p; break; } i += 8 + sz + (sz & 1); }
                if (!srcIn) return { gps: null, dev: '', date: null, other: [], n: 0, orient: 1 };
            }
        } catch (e) { srcIn = file; }
        try { m = await window.exifr.parse(srcIn, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, ifd1: false, interop: false, translateValues: false, reviveValues: true, mergeOutput: true }); } catch (e) { }
        try { orient = (await window.exifr.orientation(srcIn)) || 1; } catch (e) { }
        m = m || {};
        const lat = m.latitude, lon = m.longitude;
        const dev = [m.Make, m.Model].filter(Boolean).join(' ').replace(/^(\w+) \1 /i, '$1 ').trim();
        const date = m.DateTimeOriginal || m.CreateDate || m.ModifyDate || m.DateCreated;
        const other = [];
        if (m.LensModel) other.push([E.lens, m.LensModel]);
        if (m.Software) other.push([E.software, m.Software]);
        if (m.BodySerialNumber || m.SerialNumber || m.CameraSerialNumber) other.push([E.serial, m.BodySerialNumber || m.SerialNumber || m.CameraSerialNumber]);
        if (m.Artist || m.creator || m.Creator) other.push([E.author, [].concat(m.Artist || m.creator || m.Creator).join(', ')]);
        if (m.Copyright || m.rights) other.push(['©', [].concat(m.Copyright || m.rights).join(', ')]);
        if (m.OwnerName || m.CameraOwnerName) other.push([E.owner, m.OwnerName || m.CameraOwnerName]);
        const n = Object.keys(m).length;
        return { gps: (typeof lat === 'number' && typeof lon === 'number' && isFinite(lat) && isFinite(lon) && (lat || lon)) ? { lat, lon, alt: m.GPSAltitude } : null, dev, date: date instanceof Date && !isNaN(date) ? date : null, other, n, orient };
    }
    function fmtDate(d) { return d.toLocaleString(document.documentElement.lang === 'en' ? 'en-US' : 'ko-KR', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }

    /* ---------- 목록 ---------- */
    const items = [];
    function setCompact(on) { $('drop').classList.toggle('compact', on); $('drop').querySelector('strong').textContent = on ? E.addmore : E.drop; }
    function summary() {
        const done = items.filter(i => i.meta), risky = done.filter(i => i.meta.gps).length;
        $('bar').innerHTML = items.length ? tpl(E.total, { n: items.length }) + (risky ? ' · <b class="bad">' + tpl(E.gpscount, { n: risky }) + '</b>' : done.length === items.length ? ' · <b class="good">' + E.allclean + '</b>' : '') : '';
        $('dl-all').disabled = !items.length || items.some(i => i.busy);
    }
    function removeItem(it) { const i = items.indexOf(it); if (i >= 0) items.splice(i, 1); if (it.thumb) URL.revokeObjectURL(it.thumb); it.row.remove(); summary(); if (!items.length) { $('results').hidden = true; setCompact(false); } }
    function paint(it) {
        const r = it.row, info = r.querySelector('.ex-info'), act = r.querySelector('.act');
        if (it.thumb && !r.querySelector('.thumb img')) r.querySelector('.thumb').innerHTML = '<img alt="" src="' + it.thumb + '">';
        if (it.err) { info.innerHTML = '<span class="bad">' + esc(E.failed) + '</span>'; }
        else if (!it.meta) { info.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> ' + esc(E.reading); }
        else {
            const m = it.meta, chips = [];
            if (m.gps) {
                const ll = m.gps.lat.toFixed(5) + ', ' + m.gps.lon.toFixed(5);
                chips.push('<div class="ex-row bad"><i class="fa-solid fa-location-dot"></i><span><b>' + esc(E.gps) + '</b> ' + ll + ' <a href="https://www.openstreetmap.org/?mlat=' + m.gps.lat + '&mlon=' + m.gps.lon + '#map=17/' + m.gps.lat + '/' + m.gps.lon + '" target="_blank" rel="noopener">' + esc(E.map) + '</a></span></div>');
            }
            if (m.dev) chips.push('<div class="ex-row"><i class="fa-solid fa-mobile-screen"></i><span><b>' + esc(E.device) + '</b> ' + esc(m.dev) + '</span></div>');
            if (m.date) chips.push('<div class="ex-row"><i class="fa-regular fa-clock"></i><span><b>' + esc(E.date) + '</b> ' + esc(fmtDate(m.date)) + '</span></div>');
            m.other.forEach(([k, val]) => chips.push('<div class="ex-row"><i class="fa-solid fa-tag"></i><span><b>' + esc(k) + '</b> ' + esc(String(val).slice(0, 80)) + '</span></div>'));
            if (!chips.length) chips.push('<div class="ex-row good"><i class="fa-solid fa-circle-check"></i><span>' + esc(m.n ? E.minor : E.none) + '</span></div>');
            const st = it.busy ? '<i class="fa-solid fa-spinner fa-spin"></i> ' + esc(it.heicMsg ? E.heicload : E.cleaning) : it.out ? '<span class="good"><i class="fa-solid fa-shield-halved"></i> ' + esc(tpl(E.cleaned, { s: fmt(it.out.size) })) + (it.lossy ? ' · ' + esc(E.converted) : '') + '</span>' : '';
            info.innerHTML = chips.join('') + (st ? '<div class="ex-st">' + st + '</div>' : '');
        }
        act.innerHTML = (it.meta && !it.err ? '<button class="mini dl" title="' + esc(E.save) + '"' + (it.busy ? ' disabled' : '') + '><i class="fa-solid fa-download"></i></button>' : '') + '<button class="mini x" title="' + esc(E.remove) + '"><i class="fa-solid fa-xmark"></i></button>';
        const dl = act.querySelector('.dl'); if (dl) dl.onclick = async () => { const out = await clean(it); if (out) { download(out, it.outName); toast(E.saved); } };
        act.querySelector('.x').onclick = () => removeItem(it);
    }
    async function clean(it) {
        if (it.out) return it.out;
        if (it.busy) return null;
        it.busy = true; paint(it); summary();
        try {
            const buf = new Uint8Array(await it.file.arrayBuffer()), k = kind(buf);
            let out = null;
            if (k === 'jpeg') out = stripJpeg(buf, it.meta.orient);
            else if (k === 'png') out = stripPng(buf);
            else if (k === 'webp') out = stripWebp(buf);
            if (!out) { const heic = isHeic(it.file, buf); if (heic) { it.heicMsg = true; paint(it); } out = await reencode(it.file, heic); it.lossy = true; }
            // 결과 검사: 위치 정보가 남아 있으면 다시 그려서 저장
            try { const g = await window.exifr.gps(out); if (g && isFinite(g.latitude)) { out = await reencode(out, false); it.lossy = true; } } catch (e) { }
            const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[out.type] || 'jpg';
            it.out = out; it.outName = baseName(it.file.name) + '-clean.' + ext;
        } catch (e) { it.err = true; }
        it.busy = false; it.heicMsg = false; paint(it); summary();
        return it.out || null;
    }
    async function addFiles(files) {
        files = [...files].filter(f => /^image\//.test(f.type) || /\.(heic|heif|jpe?g|png|webp|tiff?|avif)$/i.test(f.name));
        if (!files.length) return;
        $('results').hidden = false; setCompact(true);
        const list = $('list');
        for (const f of files) {
            const row = document.createElement('div'); row.className = 'item ex-item new';
            row.innerHTML = '<div class="thumb"><i class="fa-regular fa-image"></i></div><div class="ex-main"><div class="nm"></div><div class="st">' + fmt(f.size) + '</div><div class="ex-info"></div></div><div class="act"></div>';
            row.querySelector('.nm').textContent = f.name;
            list.appendChild(row);
            const it = { file: f, row }; items.push(it); paint(it);
        }
        summary();
        $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
        for (const it of items.filter(i => !i.meta && !i.err)) {
            try {
                it.meta = await readMeta(it.file);
                try { const b = await createImageBitmap(it.file, { resizeWidth: 120, resizeQuality: 'medium', imageOrientation: 'from-image' }); const cv = document.createElement('canvas'); cv.width = b.width; cv.height = b.height; cv.getContext('2d').drawImage(b, 0, 0); b.close(); const tb = await new Promise(r => cv.toBlob(r, 'image/jpeg', .7)); cv.width = 0; if (tb) it.thumb = URL.createObjectURL(tb); } catch (e) { try { const u = await window.exifr.thumbnailUrl(it.file); if (u) it.thumb = u; } catch (e2) { } }
            } catch (e) { it.err = true; if (String(e.message) === 'load') toast(E.libfail); }
            paint(it); summary();
        }
    }

    const inp = $('file'), drop = $('drop');
    inp.addEventListener('change', () => { addFiles(inp.files); inp.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
    $('clear').addEventListener('click', () => { [...items].forEach(removeItem); });
    $('dl-all').addEventListener('click', async () => {
        const ready = items.filter(i => i.meta && !i.err); if (!ready.length) return;
        $('dl-all').disabled = true;
        for (const it of ready) await clean(it);
        const outs = ready.filter(i => i.out);
        if (outs.length > 1 && await saveToPhotos(outs.map(i => [i.out, i.outName]))) { summary(); $('dl-all').disabled = false; return; }
        if (outs.length === 1) { download(outs[0].out, outs[0].outName); toast(E.saved); }
        else if (outs.length > 1) {
            toast(E.zipping);
            try { await loadScript(ZIP_LIB); const zip = new window.JSZip(), used = {}; outs.forEach(i => { let n = i.outName; if (used[n]) { n = baseName(n) + '-' + (++used[n]) + '.' + n.split('.').pop(); } else used[n] = 1; zip.file(n, i.out); }); download(await zip.generateAsync({ type: 'blob' }), 'zap-photo-clean.zip'); toast(E.saved); } catch (e) { toast(E.libfail); }
        }
        summary();
    });
    window.ZAP_EXIF = { stripJpeg, stripPng, stripWebp, kind, orientApp1, clean, items, readMeta };
})();
