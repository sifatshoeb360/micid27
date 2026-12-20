/* Batch ID cards: grid preview, per-card PDF (print or press), SVG and ZIP export.
   Depends on: common.js, card.js, pdf-lib, JSZip. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
  var DPI = 600;
  var FONTS = [
    ['DM Sans', 700, 'normal', 'dm-sans-latin-700-normal.woff2'],
    ['DM Sans', 400, 'italic', 'dm-sans-latin-400-italic.woff2'],
    ['DM Sans', 400, 'normal', 'dm-sans-latin-400-normal.woff2'],
    ['DM Sans', 700, 'italic', 'dm-sans-latin-700-italic.woff2'],
    ['Caladea', 400, 'normal', 'caladea-latin-400-normal.woff2'],
    ['Caladea', 700, 'normal', 'caladea-latin-700-normal.woff2'],
    ['League Spartan', 700, 'normal', 'league-spartan-latin-700-normal.woff2'],
    ['League Spartan', 800, 'normal', 'league-spartan-latin-800-normal.woff2']
  ];
  var $ = function (id) { return document.getElementById(id); };
  var mm = function (v) { return v * 72 / 25.4; };

  function b64(buf) {
    var bin = '', u = new Uint8Array(buf), step = 0x8000;
    for (var i = 0; i < u.length; i += step) bin += String.fromCharCode.apply(null, u.subarray(i, i + step));
    return btoa(bin);
  }
  function blobToDataURL(blob) {
    return new Promise(function (res, rej) {
      var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = rej; fr.readAsDataURL(blob);
    });
  }
  function fetchDataURL(url) {
    return fetch(url, { cache: 'force-cache' }).then(function (r) {
      if (!r.ok) throw new Error('Missing file: ' + url); return r.blob();
    }).then(blobToDataURL);
  }

  /* Fonts are embedded in every exported SVG and PNG, so the card looks identical outside the browser. */
  var fontCss = null;
  function embeddedFonts() {
    if (fontCss) return Promise.resolve(fontCss);
    return Promise.all(FONTS.map(function (f) {
      return fetch('assets/fonts/' + f[3]).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (buf) {
        if (!buf) return '';
        return "@font-face{font-family:'" + f[0] + "';font-weight:" + f[1] + ";font-style:" + f[2] +
          ";src:url(data:font/woff2;base64," + b64(buf) + ") format('woff2');}";
      }).catch(function () { return ''; });
    })).then(function (parts) { return lovelo().then(function (l) { return parts.concat([l]).join('\n'); }); })
      .then(function (css) { fontCss = css; return fontCss; });
  }
  /* Lovelo comes from the CSS link in the page (fonts.cdnfonts.com). Its woff2 file is read at export time and embedded. */
  function lovelo() {
    var link = document.querySelector('link[href*="cdnfonts.com/css/lovelo"]');
    if (!link) return Promise.resolve('');
    return fetch(link.href).then(function (r) { if (!r.ok) throw new Error('css'); return r.text(); }).then(function (css) {
      var blocks = css.match(/@font-face\s*\{[^}]*\}/g) || [];
      return Promise.all(blocks.map(function (bl) {
        var m = bl.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)\s*format\(\s*['"]?woff2/);
        if (!m) return '';
        return fetch(new URL(m[1], link.href).href).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (buf) {
          if (!buf) return '';
          return "@font-face{font-family:'Lovelo';font-weight:400;font-style:normal;src:url(data:font/woff2;base64," + b64(buf) + ") format('woff2');}";
        }).catch(function () { return ''; });
      })).then(function (parts) { return parts.join('\n'); });
    }).catch(function () { console.warn('Lovelo could not be loaded for export; using fallback font.'); return ''; });
  }

  /* Render one employee's two sides into a hidden host, then clone them with images and fonts inlined. */
  function renderSides(emp, bleed) {
    var host = $('exp-host'); host.innerHTML = '';
    var f = document.createElement('div'), b = document.createElement('div');
    host.appendChild(f); host.appendChild(b);
    return Promise.all([MICCard.render(emp, f, b, { bleed: bleed }), embeddedFonts()]).then(function (r) {
      var css = r[1];
      var front = r[0].front.cloneNode(true), back = r[0].back.cloneNode(true);
      host.innerHTML = '';
      return Promise.all([inline(front, css), inline(back, css)]).then(function () { return { front: front, back: back }; });
    });
  }
  function inline(svg, css) {
    var st = document.createElementNS(NS, 'style'); st.textContent = css; svg.insertBefore(st, svg.firstChild);
    var imgs = Array.prototype.slice.call(svg.querySelectorAll('image'));
    return Promise.all(imgs.map(function (im) {
      var href = im.getAttribute('href');
      if (!href || href.indexOf('data:') === 0) return null;
      return fetchDataURL(new URL(href, location.href).href).then(function (d) {
        im.setAttribute('href', d); im.setAttributeNS(XLINK, 'xlink:href', d);
      });
    }));
  }
  function svgText(svg, wAttr, hAttr) {
    var c = svg.cloneNode(true);
    if (wAttr) { c.setAttribute('width', wAttr); c.setAttribute('height', hAttr); }
    c.removeAttribute('class');
    c.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:xlink', XLINK);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(c);
  }
  function rasterize(svgString, wPx, hPx) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' }));
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas'); c.width = wPx; c.height = hPx;
        var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, wPx, hPx);
        x.drawImage(img, 0, 0, wPx, hPx);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b.arrayBuffer().then(res, rej); }, 'image/png');
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('A card could not be drawn.')); };
      img.src = url;
    });
  }

  /* Press: 2 mm bleed + crop marks on an 8 mm margin. Print: exact 55 x 85 mm. */
  function marks(page) {
    var L = 8, R = 63, B0 = 8, T = 93, off = 3, len = 4, rgb = PDFLib.rgb(0, 0, 0);
    function seg(x1, y1, x2, y2) {
      page.drawLine({ start: { x: mm(x1), y: mm(y1) }, end: { x: mm(x2), y: mm(y2) }, thickness: 0.25, color: rgb });
    }
    [L, R].forEach(function (x) { seg(x, T + off, x, T + off + len); seg(x, B0 - off, x, B0 - off - len); });
    [B0, T].forEach(function (y) { seg(L - off, y, L - off - len, y); seg(R + off, y, R + off + len, y); });
  }
  function buildPdf(frontPng, backPng, press) {
    var M = press ? 8 : 0, B = press ? 2 : 0;
    return PDFLib.PDFDocument.create().then(function (doc) {
      return [frontPng, backPng].reduce(function (p, png) {
        return p.then(function () {
          return doc.embedPng(png).then(function (img) {
            var page = doc.addPage([mm(55 + 2 * M), mm(85 + 2 * M)]);
            page.drawImage(img, { x: mm(M - B), y: mm(M - B), width: mm(55 + 2 * B), height: mm(85 + 2 * B) });
            if (press) marks(page);
          });
        });
      }, Promise.resolve()).then(function () { return doc.save(); });
    });
  }

  /* One employee -> { pdf: Uint8Array, svgs: {front, back} } */
  function exportOne(emp, opts) {
    var bleed = !!opts.press, dpi = DPI;
    return renderSides(emp, bleed).then(function (sides) {
      var wMm = bleed ? 59 : 55, hMm = bleed ? 89 : 85;
      var wPx = Math.round(wMm / 25.4 * dpi), hPx = Math.round(hMm / 25.4 * dpi);
      var fsvg = svgText(sides.front, wPx + 'px', hPx + 'px'), bsvg = svgText(sides.back, wPx + 'px', hPx + 'px');
      return Promise.all([rasterize(fsvg, wPx, hPx), rasterize(bsvg, wPx, hPx)]).then(function (pngs) {
        return buildPdf(new Uint8Array(pngs[0]), new Uint8Array(pngs[1]), bleed);
      }).then(function (pdf) {
        var out = { pdf: pdf, svgs: null };
        if (opts.svg) out.svgs = { front: svgText(sides.front), back: svgText(sides.back) }; // keeps mm sizes: vector
        return out;
      });
    });
  }

  function saveBlob(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }
  function exportZip(list, opts, btn) {
    if (!list.length) { toast('Nothing selected.', 'err'); return; }
    var zip = new JSZip(), i = 0, failed = [];
    setBusy(true);
    return list.reduce(function (p, emp) {
      return p.then(function () {
        i++; progress('Making card ' + i + ' of ' + list.length + ': ' + emp.id + '…');
        return exportOne(emp, opts).then(function (r) {
          zip.file(emp.id + '_ID_CARD.pdf', r.pdf);
          if (r.svgs) {
            zip.file('svg/' + emp.id + '_ID_CARD_front.svg', r.svgs.front);
            zip.file('svg/' + emp.id + '_ID_CARD_back.svg', r.svgs.back);
          }
        }, function (e) { failed.push(emp.id + ' (' + e.message + ')'); });
      });
    }, Promise.resolve()).then(function () {
      progress('Packing ZIP…');
      return zip.generateAsync({ type: 'blob', compression: 'STORE' });
    }).then(function (blob) {
      var d = new Date().toISOString().slice(0, 10);
      saveBlob(blob, 'MRIDHA_ID_CARDS_' + d + (opts.press ? '_press' : '') + '.zip');
      progress('Done: ' + (list.length - failed.length) + ' card(s) exported.' + (failed.length ? ' Failed: ' + failed.join(', ') : ''));
    }).catch(function (e) { toast('Export failed: ' + e.message, 'err'); }).then(function () { setBusy(false); });
  }
  function exportSingle(emp, opts) {
    setBusy(true); progress('Making ' + emp.id + '…');
    return exportOne(emp, opts).then(function (r) {
      saveBlob(new Blob([r.pdf], { type: 'application/pdf' }), emp.id + '_ID_CARD.pdf');
      progress('Done: ' + emp.id + '_ID_CARD.pdf');
    }).catch(function (e) { toast('Export failed: ' + e.message, 'err'); }).then(function () { setBusy(false); });
  }

  /* ---------- grid ---------- */
  var list = [], tiles = {};
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      var t = en.target; io.unobserve(t);
      renderTile(t.dataset.id);
    });
  }, { rootMargin: '200px' }) : null;

  function renderTile(id) {
    var t = tiles[id]; if (!t || t.done) return; t.done = true;
    var emp = list.filter(function (e) { return e.id === id; })[0];
    MICCard.render(emp, t.front, t.back, { bleed: false }).catch(function () { t.done = false; });
  }
  function buildGrid() {
    var grid = $('grid'); grid.innerHTML = ''; tiles = {};
    list.forEach(function (emp) {
      var art = document.createElement('article'); art.className = 'tile'; art.dataset.id = emp.id;
      var pick = document.createElement('label'); pick.className = 'pick';
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'pickbox'; cb.value = emp.id;
      pick.appendChild(cb); pick.appendChild(document.createTextNode(' Select'));
      var pair = document.createElement('div'); pair.className = 'pair';
      var fr = document.createElement('div'); fr.className = 'side'; var br = document.createElement('div'); br.className = 'side';
      pair.appendChild(fr); pair.appendChild(br);
      var meta = document.createElement('div'); meta.className = 'meta';
      var nm = document.createElement('strong'); nm.textContent = (emp.name || emp.id);
      var sub = document.createElement('span'); sub.textContent = [emp.id, emp.designation].filter(Boolean).join(' · ');
      meta.appendChild(nm); meta.appendChild(sub);
      var one = document.createElement('button'); one.type = 'button'; one.className = 'one'; one.textContent = 'Download PDF';
      one.addEventListener('click', function () { exportSingle(emp, currentOpts()); });
      art.appendChild(pick); art.appendChild(pair); art.appendChild(meta); art.appendChild(one);
      grid.appendChild(art);
      tiles[emp.id] = { front: fr, back: br, done: false };
      if (io) io.observe(art); else renderTile(emp.id);
    });
    applyFilter();
  }
  function applyFilter() {
    var q = $('q').value.trim().toLowerCase(), shown = 0;
    Array.prototype.forEach.call(document.querySelectorAll('#grid .tile'), function (t) {
      var emp = list.filter(function (e) { return e.id === t.dataset.id; })[0];
      var hay = [emp.id, emp.name, emp.designation].join(' ').toLowerCase();
      var on = !q || hay.indexOf(q) > -1; t.hidden = !on; if (on) shown++;
    });
    $('count').textContent = shown + ' of ' + list.length + ' employee(s) shown';
  }
  function visibleList() {
    var ids = {};
    Array.prototype.forEach.call(document.querySelectorAll('#grid .tile'), function (t) { if (!t.hidden) ids[t.dataset.id] = 1; });
    return list.filter(function (e) { return ids[e.id]; });
  }
  function selectedList() {
    var ids = {};
    Array.prototype.forEach.call(document.querySelectorAll('#grid .pickbox'), function (c) { if (c.checked) ids[c.value] = 1; });
    return list.filter(function (e) { return ids[e.id]; });
  }
  function currentOpts() { return { press: $('press').checked, svg: $('svg').checked }; }
  function setBusy(on) {
    ['dlAll', 'dlSel', 'selAll', 'selNone'].forEach(function (id) { $(id).disabled = on; });
  }
  function progress(t) { $('prog').textContent = t; }
  function toast(t, kind) { var el = $('toast'); el.textContent = t; el.className = kind || ''; el.hidden = false; setTimeout(function () { el.hidden = true; }, 6000); }

  function load() {
    MIC.loadEmployees().then(function (all) {
      list = MIC.sortEmployees(all).filter(function (e) { return $('inactive').checked || MIC.isActive(e); });
      if (!list.length) { $('empty').hidden = false; return; }
      $('empty').hidden = true;
      buildGrid();
    }).catch(function (e) { toast('Could not load data.json: ' + e.message, 'err'); });
  }

  $('q').addEventListener('input', applyFilter);
  $('inactive').addEventListener('change', load);
  $('selAll').addEventListener('click', function () {
    Array.prototype.forEach.call(document.querySelectorAll('#grid .tile:not([hidden]) .pickbox'), function (c) { c.checked = true; });
  });
  $('selNone').addEventListener('click', function () {
    Array.prototype.forEach.call(document.querySelectorAll('#grid .pickbox'), function (c) { c.checked = false; });
  });
  $('dlAll').addEventListener('click', function () { exportZip(visibleList(), currentOpts()); });
  $('dlSel').addEventListener('click', function () {
    var s = selectedList(); if (!s.length) { toast('Tick the cards you want first.', 'err'); return; }
    exportZip(s, currentOpts());
  });
  load();
})();
