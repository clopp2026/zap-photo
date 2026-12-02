/* ZAP PHOTO — all processing happens in the browser. Nothing is uploaded. */
(function () {
    'use strict';
    const L = window.ZP_L || {};
    const tool = document.body.dataset.tool;
    const $ = id => document.getElementById(id);
    const HEIC_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/heic2any/0.0.4/heic2any.min.js';
    const ZIP_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';

    function toast(m) { const t = $('toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); }
    function fmt(b) { if (b < 1024) return b + ' B'; if (b < 1048576) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB'; return (b / 1048576).toFixed(2) + ' MB'; }
    function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
    const loaded = {};
    function loadScript(src) {
        if (!loaded[src]) loaded[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('load')); }; document.head.appendChild(s); });
        return loaded[src];
    }
    function isHeic(f) { return /\.(heic|heif)$/i.test(f.name || '') || /image\/hei[cf]/i.test(f.type || ''); }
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
    function toBlob(cv, type, q) { return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('encode')), type, q)); }

    async function decode(file, onHeic, onConverted) {
        if (!isHeic(file)) {
            try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { }
            try { return await createImageBitmap(file); } catch (e) { }
        } else {
            try { return await createImageBitmap(file); } catch (e) { } // Safari can read HEIC natively
            if (onHeic) onHeic();
            await loadScript(HEIC_LIB);
            let out = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.95 });
            if (Array.isArray(out)) out = out[0];
            if (onConverted) onConverted(out);
            return await createImageBitmap(out);
        }
        return await new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => { URL.revokeObjectURL(img.src); rej(new Error('decode')); }; img.src = URL.createObjectURL(file); });
    }
    function free(bmp) { if (!bmp) return; try { if (bmp.close) bmp.close(); else if (bmp.src) URL.revokeObjectURL(bmp.src); } catch (e) { } }
    function drop(cv) { if (cv) { cv.width = 0; cv.height = 0; } }
    async function thumb(bmp) { const cv = draw(bmp, 160, '#ffffff'); const b = await toBlob(cv, 'image/jpeg', 0.75); drop(cv); return URL.createObjectURL(b); }
    function dims(bmp) { return [bmp.naturalWidth || bmp.width, bmp.naturalHeight || bmp.height]; }
    function draw(bmp, maxEdge, fill) {
        let [w, h] = dims(bmp); const s = maxEdge && Math.max(w, h) > maxEdge ? maxEdge / Math.max(w, h) : 1;
        w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d'); if (fill) { ctx.fillStyle = fill; ctx.fillRect(0, 0, w, h); }
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, w, h);
        return cv;
    }
    async function fitQuality(cv, type, qMax, target) {
        let lo = 0.2, hi = qMax, best = null;
        for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; const b = await toBlob(cv, type, m); if (b.size <= target) { best = b; lo = m; } else hi = m; }
        return best;
    }
    async function encode(bmp, o) {
        const fill = o.type === 'image/png' ? null : '#ffffff';
        let cv = draw(bmp, o.maxEdge, fill);
        const fin = (blob, miss) => { const r = { blob, w: cv.width, h: cv.height, miss }; drop(cv); return r; };
        let blob = await toBlob(cv, o.type, o.q);
        if (!o.target || blob.size <= o.target) return fin(blob);
        for (let round = 0; round < 10; round++) {
            if (o.type !== 'image/png') { const b = await fitQuality(cv, o.type, o.q, o.target); if (b) return fin(b); }
            const edge = Math.round(Math.max(cv.width, cv.height) * 0.82); if (edge < 48) break;
            drop(cv); cv = draw(bmp, edge, fill); blob = await toBlob(cv, o.type, o.type === 'image/png' ? undefined : o.q);
            if (blob.size <= o.target) return fin(blob);
        }
        return fin(await toBlob(cv, o.type, 0.2), true);
    }
    const EXT = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };

    /* ---------- drop zone ---------- */
    function bindDrop(onFiles) {
        const dz = $('drop'), input = $('file');
        input.addEventListener('change', () => { if (input.files.length) onFiles([...input.files]); input.value = ''; });
        ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('over'); }));
        ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('over'); }));
        dz.addEventListener('drop', e => { const f = [...(e.dataTransfer.files || [])].filter(f => /^image\//.test(f.type) || isHeic(f)); if (f.length) onFiles(f); });
        document.addEventListener('paste', e => { const f = [...(e.clipboardData && e.clipboardData.files || [])].filter(f => /^image\//.test(f.type)); if (f.length) onFiles(f); });
    }

    /* ---------- batch tools: compress + heic ---------- */
    function batchTool() {
        const items = []; let gen = 0, timer = null, seq = 0;
        const list = $('list'), bar = $('bar');
        const opt = () => {
            const fmtSel = $('o-format').value, q = +$('o-quality').value / 100;
            return { fmtSel, q, maxEdge: $('o-edge') ? +$('o-edge').value || 0 : 0, target: $('o-target') ? (+$('o-target').value || 0) * 1024 : 0 };
        };
        function syncLabels() {
            $('o-quality-out').textContent = $('o-quality').value + '%';
            const png = $('o-format').value === 'image/png';
            $('q-wrap').classList.toggle('off', png);
        }
        function addFiles(files) {
            files.forEach(f => {
                const it = { id: ++seq, file: f, status: 'wait' };
                const row = document.createElement('div'); row.className = 'item'; row.id = 'it' + it.id;
                row.innerHTML = '<div class="thumb"><i class="fa-regular fa-image"></i></div><div class="info"><div class="nm"></div><div class="st">' + esc(L.waiting) + '</div></div><div class="act"></div>';
                row.querySelector('.nm').textContent = f.name;
                row.classList.add('new'); list.appendChild(row); it.row = row; items.push(it);
            });
            $('results').hidden = false; setCompact(true);
            toast(items.length > 50 ? (document.documentElement.lang === 'ko' ? '사진이 많아요. 휴대폰에서는 50장 이하로 나눠 올리면 더 안정적이에요.' : 'That is a lot of photos. On phones, batches of 50 or fewer are more stable.') : (L.added || '').replace('{n}', files.length));
            requestAnimationFrame(() => { const t = $('drop'), r = t.getBoundingClientRect(); if (r.top < 70 || r.top > window.innerHeight * 0.4) window.scrollTo({ top: window.scrollY + r.top - 76, behavior: 'smooth' }); });
            run();
        }
        const dropTitle = $('drop').querySelector('strong'), dropText = dropTitle.textContent;
        function setCompact(on) { $('drop').classList.toggle('compact', on); dropTitle.textContent = on ? (L.addmore || dropText) : dropText; }
        function paint(it) {
            const r = it.row, st = r.querySelector('.st'), act = r.querySelector('.act');
            if (it.status === 'busy') { st.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> ' + esc(it.heicMsg ? L.heicload : L.processing); act.innerHTML = ''; return; }
            if (it.status === 'err') { st.innerHTML = '<span class="bad">' + esc(L.failed) + '</span>'; act.innerHTML = '<button class="mini x" title="' + esc(L.remove) + '"><i class="fa-solid fa-xmark"></i></button>'; act.querySelector('.x').onclick = () => removeItem(it); return; }
            if (it.status !== 'done') return;
            const pct = Math.round((1 - it.out.size / it.file.size) * 100);
            const tag = pct > 0 ? '<b class="good">-' + pct + '%</b>' : (pct < 0 ? '<b class="up">+' + (-pct) + '%</b>' : '');
            st.innerHTML = fmt(it.file.size) + ' → <b>' + fmt(it.out.size) + '</b> ' + tag + ' <span class="dim">· ' + it.w + '×' + it.h + '</span>' + (it.note ? '<div class="note">' + esc(it.note) + '</div>' : '');
            const th = r.querySelector('.thumb'); if (it.thumb && !th.querySelector('img')) th.innerHTML = '<img alt="" src="' + it.thumb + '">';
            act.innerHTML = '<button class="mini dl" title="' + esc(L.save) + '"><i class="fa-solid fa-download"></i></button><button class="mini x" title="' + esc(L.remove) + '"><i class="fa-solid fa-xmark"></i></button>';
            act.querySelector('.dl').onclick = () => { download(it.out, it.outName); toast(L.saved); };
            act.querySelector('.x').onclick = () => removeItem(it);
        }
        function removeItem(it) { const i = items.indexOf(it); if (i >= 0) items.splice(i, 1); if (it.thumb) URL.revokeObjectURL(it.thumb); it.row.remove(); summary(); if (!items.length) { $('results').hidden = true; setCompact(false); } }
        function summary() {
            const done = items.filter(i => i.status === 'done');
            const a = done.reduce((s, i) => s + i.file.size, 0), b = done.reduce((s, i) => s + i.out.size, 0);
            bar.textContent = done.length ? L.total.replace('{n}', done.length).replace('{a}', fmt(a)).replace('{b}', fmt(b)).replace('{p}', (a > b ? Math.round((1 - b / a) * 100) : 0) + '%') : '';
            $('dl-all').disabled = !done.length;
        }
        async function run() {
            const my = ++gen, o = opt();
            for (const it of items) {
                if (my !== gen) return;
                if (it.status === 'done' && it.sig === JSON.stringify(o)) continue;
                if (it.status === 'err') continue;
                it.status = 'busy'; paint(it);
                let bmp = null;
                try {
                    bmp = await decode(it.src || it.file, () => { it.heicMsg = true; paint(it); }, b => { it.src = b; });
                    if (!it.thumb) it.thumb = await thumb(bmp);
                    if (my !== gen) { free(bmp); return; }
                    const type = o.fmtSel === 'keep' ? (/^image\/(png|webp)$/.test(it.file.type) ? it.file.type : 'image/jpeg') : o.fmtSel;
                    const res = await encode(bmp, { type, q: o.q, maxEdge: o.maxEdge, target: o.target });
                    const [w0, h0] = dims(bmp); free(bmp); bmp = null;
                    if (my !== gen) return;
                    it.note = res.miss ? L.miss : '';
                    if (tool === 'compress' && res.blob.size >= it.file.size && res.w === w0) { it.out = it.file; it.note = L.kept; it.w = w0; it.h = h0; }
                    else it.out = res.blob;
                    if (it.out !== it.file) { it.w = res.w; it.h = res.h; } it.sig = JSON.stringify(o);
                    it.outName = it.out === it.file ? it.file.name : baseName(it.file.name) + (tool === 'compress' ? '-min' : '') + '.' + (EXT[it.out.type] || EXT[type]);
                    it.status = 'done';
                } catch (e) { it.status = 'err'; free(bmp); }
                it.heicMsg = false; paint(it); summary();
            }
        }
        function rerun() { clearTimeout(timer); syncLabels(); timer = setTimeout(run, 350); }
        document.querySelectorAll('.opts select, .opts input').forEach(el => el.addEventListener('input', rerun));
        $('dl-all').addEventListener('click', async () => {
            const done = items.filter(i => i.status === 'done'); if (!done.length) return;
            if (await saveToPhotos(done.map(i => [i.out, i.outName]))) return;
            if (done.length === 1) { download(done[0].out, done[0].outName); toast(L.saved); return; }
            toast(L.zipping);
            try {
                await loadScript(ZIP_LIB); const zip = new window.JSZip(), used = {};
                done.forEach(i => { let n = i.outName; if (used[n]) { n = baseName(n) + '-' + (used[i.outName]++) + '.' + n.split('.').pop(); } else used[n] = 1; zip.file(n, i.out); });
                download(await zip.generateAsync({ type: 'blob' }), 'zap-photo-' + done.length + '.zip'); toast(L.saved);
            } catch (e) { toast(L.libfail); }
        });
        $('clear').addEventListener('click', () => { gen++; items.slice().forEach(removeItem); });
        syncLabels(); bindDrop(addFiles);
    }

    /* ---------- ID photo ---------- */
    function idTool() {
        const cv = $('crop'), ctx = cv.getContext('2d'), stage = $('stage');
        let bmp = null, iw = 0, ih = 0, scale = 1, ox = 0, oy = 0, minScale = 1;
        const P = () => { const s = $('o-size'); const op = s.options[s.selectedIndex]; let w = +op.dataset.w, h = +op.dataset.h;
            if (s.value === 'custom') { w = Math.max(10, Math.min(200, +$('c-w').value || 35)); h = Math.max(10, Math.min(200, +$('c-h').value || 45)); }
            return { w, h, px: op.dataset.px ? op.dataset.px.split('x').map(Number) : [Math.round(w / 25.4 * 300), Math.round(h / 25.4 * 300)] }; };
        function layout() {
            const p = P(); const box = Math.max(200, (stage.clientWidth || 320) - 30); const maxH = Math.min(520, window.innerHeight * 0.62);
            let dw = box, dh = box * p.h / p.w; if (dh > maxH) { dh = maxH; dw = dh * p.w / p.h; }
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            cv.style.width = dw + 'px'; cv.style.height = dh + 'px'; cv.width = Math.round(dw * dpr); cv.height = Math.round(dh * dpr); cv._dw = dw; cv._dh = dh;
            $('out-info').textContent = L.idinfo.replace('{w}', p.px[0]).replace('{h}', p.px[1]).replace('{mm}', p.w + '×' + p.h + 'mm');
            if (bmp) fit(); else paint();
        }
        function clamp() { const dw = cv._dw, dh = cv._dh; ox = Math.min(0, Math.max(dw - iw * scale, ox)); oy = Math.min(0, Math.max(dh - ih * scale, oy)); }
        function fit() { const dw = cv._dw, dh = cv._dh; minScale = Math.max(dw / iw, dh / ih); scale = minScale; ox = (dw - iw * scale) / 2; oy = (dh - ih * scale) / 2; $('o-zoom').value = 1; clamp(); paint(); }
        function zoomTo(z, px, py) {
            const dw = cv._dw, dh = cv._dh; if (px == null) { px = dw / 2; py = dh / 2; }
            z = Math.max(1, Math.min(5, z)); const ns = minScale * z;
            const ix = (px - ox) / scale, iy = (py - oy) / scale; scale = ns; ox = px - ix * scale; oy = py - iy * scale;
            $('o-zoom').value = z; clamp(); paint();
        }
        function paint() {
            const dpr = cv.width / (cv._dw || 1); ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
            if (!bmp) return;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bmp, ox, oy, iw * scale, ih * scale);
            if ($('o-guide').checked) {
                const w = cv._dw, h = cv._dh; ctx.save(); ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]); ctx.strokeStyle = 'rgba(16,185,129,.95)';
                const top = h * 0.10, chin = h * 0.82, cx = w / 2, ry = (chin - top) / 2, rx = Math.min(w * 0.33, ry * 0.74);
                ctx.beginPath(); ctx.ellipse(cx, top + ry, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
                ctx.strokeStyle = 'rgba(6,182,212,.9)';
                [[top, L.g_top], [chin, L.g_chin]].forEach(([y, t]) => { ctx.beginPath(); ctx.moveTo(6, y); ctx.lineTo(w - 6, y); ctx.stroke(); ctx.setLineDash([]); ctx.font = '600 11px Inter, sans-serif'; ctx.fillStyle = 'rgba(6,182,212,1)'; ctx.fillText(t, 8, y - 4); ctx.setLineDash([6, 5]); });
                ctx.beginPath(); ctx.moveTo(cx, 4); ctx.lineTo(cx, h - 4); ctx.strokeStyle = 'rgba(148,163,184,.55)'; ctx.stroke(); ctx.restore();
            }
        }
        function render(W, H) {
            const k = W / cv._dw; const out = document.createElement('canvas'); out.width = W; out.height = H; const c = out.getContext('2d');
            c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.imageSmoothingQuality = 'high'; c.drawImage(bmp, ox * k, oy * k, iw * scale * k, ih * scale * k); return out;
        }
        async function jpegDpi(blob, dpi) {
            const buf = new Uint8Array(await blob.arrayBuffer());
            if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF && buf[3] === 0xE0 && String.fromCharCode(buf[6], buf[7], buf[8], buf[9]) === 'JFIF') {
                buf[13] = 1; buf[14] = dpi >> 8; buf[15] = dpi & 255; buf[16] = dpi >> 8; buf[17] = dpi & 255;
            }
            return new Blob([buf], { type: 'image/jpeg' });
        }
        async function save(sheet) {
            if (!bmp) { toast(L.nophoto); return; }
            const p = P(), [W, H] = p.px, photo = render(W, H); let out = photo, name;
            if (sheet) {
                const SW = 1800, SH = 1200, m = 30, g = 20; const sc = document.createElement('canvas'); sc.width = SW; sc.height = SH; const c = sc.getContext('2d');
                c.fillStyle = '#fff'; c.fillRect(0, 0, SW, SH);
                const cols = Math.max(1, Math.floor((SW - 2 * m + g) / (W + g))), rows = Math.max(1, Math.floor((SH - 2 * m + g) / (H + g)));
                if (W > SW - 2 * m || H > SH - 2 * m) { toast(L.toobig); return; }
                const x0 = (SW - (cols * W + (cols - 1) * g)) / 2, y0 = (SH - (rows * H + (rows - 1) * g)) / 2;
                for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) { const x = x0 + q * (W + g), y = y0 + r * (H + g); c.drawImage(photo, x, y); c.strokeStyle = '#cbd5e1'; c.lineWidth = 1; c.strokeRect(x - .5, y - .5, W + 1, H + 1); }
                out = sc; name = 'zap-id-photo-' + p.w + 'x' + p.h + 'mm-4x6.jpg';
            } else name = 'zap-id-photo-' + p.w + 'x' + p.h + 'mm.jpg';
            let blob = await toBlob(out, 'image/jpeg', 0.95); const lim = sheet ? 0 : (+$('o-limit').value || 0) * 1024;
            if (lim && blob.size > lim) { const b = await fitQuality(out, 'image/jpeg', 0.95, lim); if (b) blob = b; else { blob = await toBlob(out, 'image/jpeg', 0.2); toast(L.limitmiss); } }
            blob = await jpegDpi(blob, 300); download(blob, name);
            $('out-size').textContent = (sheet ? L.sheet_done : L.photo_done).replace('{s}', fmt(blob.size)); if (!lim || blob.size <= lim) toast(L.saved);
        }
        async function load(files) {
            const f = files[0]; if (!f) return; $('id-msg').textContent = L.processing;
            try { bmp = await decode(f, () => { $('id-msg').textContent = L.heicload; }); [iw, ih] = dims(bmp); stage.classList.add('has'); $('id-msg').textContent = ''; ['save-photo', 'save-sheet'].forEach(i => $(i).disabled = false); layout(); const r = stage.getBoundingClientRect(); if (r.top < 70 || r.bottom > window.innerHeight) stage.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
            catch (e) { $('id-msg').textContent = L.failed; }
        }
        // pointer pan / pinch
        const pts = new Map(); let pinch0 = null;
        cv.addEventListener('pointerdown', e => { if (!bmp) { $('file').click(); return; } cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.offsetX, e.offsetY]); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: +$('o-zoom').value }; } });
        cv.addEventListener('pointermove', e => {
            if (!pts.has(e.pointerId) || !bmp) return; const prev = pts.get(e.pointerId), cur = [e.offsetX, e.offsetY]; pts.set(e.pointerId, cur);
            if (pts.size === 2 && pinch0) { const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); zoomTo(pinch0.z * d / pinch0.d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); }
            else if (pts.size === 1) { ox += cur[0] - prev[0]; oy += cur[1] - prev[1]; clamp(); paint(); }
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => cv.addEventListener(ev, e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null; }));
        cv.addEventListener('wheel', e => { if (!bmp) return; e.preventDefault(); zoomTo(+$('o-zoom').value * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.offsetX, e.offsetY); }, { passive: false });
        $('o-zoom').addEventListener('input', () => { if (bmp) zoomTo(+$('o-zoom').value); });
        $('o-guide').addEventListener('change', paint);
        $('o-size').addEventListener('change', () => { $('custom').hidden = $('o-size').value !== 'custom'; layout(); });
        ['c-w', 'c-h'].forEach(i => $(i).addEventListener('input', layout));
        $('reset').addEventListener('click', () => { if (bmp) fit(); });
        $('save-photo').addEventListener('click', () => save(false));
        $('save-sheet').addEventListener('click', () => save(true));
        let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(layout, 150); });
        bindDrop(load); layout();
    }

    if (tool === 'compress' || tool === 'heic') batchTool();
    if (tool === 'id') idTool();
})();

function applyThemeIcon() { const i = document.getElementById('theme-icon'); if (i) i.className = document.documentElement.classList.contains('light') ? 'fa-solid fa-moon' : 'fa-solid fa-sun'; }
function toggleTheme() { const r = document.documentElement; const l = !r.classList.contains('light'); r.classList.toggle('light', l); r.classList.toggle('dark', !l); try { localStorage.setItem('zapip-theme', l ? 'light' : 'dark'); } catch (e) { } applyThemeIcon(); }
applyThemeIcon();
