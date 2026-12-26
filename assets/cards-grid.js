/* Batch ID cards: grid preview, per-card PDF (print or press), SVG and ZIP export.
   Depends on: common.js, card.js, pdf-lib, JSZip. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
  var DPI = 600, SHEET_DPI = 300;
  var FONTS = [
    ['DM Sans', 700, 'normal', 'dm-sans-latin-700-normal.woff2'],
    ['DM Sans', 400, 'italic', 'dm-sans-latin-400-italic.woff2'],
    ['DM Sans', 400, 'normal', 'dm-sans-latin-400-normal.woff2'],
    ['DM Sans', 700, 'italic', 'dm-sans-latin-700-italic.woff2'],
    ['Caladea', 400, 'normal', 'caladea-latin-400-normal.woff2'],
    ['Caladea', 700, 'normal', 'caladea-latin-700-normal.woff2'],
    ['League Spartan', 700, 'normal', 'league-spartan-latin-700-normal.woff2'],
    ['League Spartan', 800, 'normal', 'league-spartan-latin-800-normal.woff2'],
    ['Poppins', 800, 'normal', 'poppins-latin-800-normal.woff2']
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
    })).then(function (parts) { fontCss = parts.join('\n'); return fontCss; });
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
  /* ---------- rasterising ---------- */
  function rasterCanvas(svgString, wPx, hPx) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' }));
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas'); c.width = wPx; c.height = hPx;
        var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, wPx, hPx);
        x.drawImage(img, 0, 0, wPx, hPx);
        URL.revokeObjectURL(url); res(c);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('A card could not be drawn.')); };
      img.src = url;
    });
  }
  function canvasPng(canvas) {
    return new Promise(function (res) {
      canvas.toBlob(function (b) { b.arrayBuffer().then(function (ab) { res(new Uint8Array(ab)); }); }, 'image/png');
    });
  }
  /* Basic RGB -> CMYK (no printer profile). The printer's ICC profile gives the final colours. */
  function cmykBytes(canvas) {
    var w = canvas.width, h = canvas.height, d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    var out = new Uint8Array(w * h * 4);
    for (var i = 0, j = 0; i < d.length; i += 4, j += 4) {
      var r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      var k = 1 - Math.max(r, g, b), c = 0, m = 0, y = 0;
      if (k < 1) { c = (1 - r - k) / (1 - k); m = (1 - g - k) / (1 - k); y = (1 - b - k) / (1 - k); }
      out[j] = Math.round(c * 255); out[j + 1] = Math.round(m * 255); out[j + 2] = Math.round(y * 255); out[j + 3] = Math.round(k * 255);
    }
    return out;
  }

  /* ---------- PDF helpers ---------- */
  var uid = 0;
  var pt = function (v) { return v * 72 / 25.4; };
  function embedCanvas(doc, canvas, cmyk) {
    if (!cmyk) return canvasPng(canvas).then(function (bytes) { return doc.embedPng(bytes).then(function (img) { return { pdf: img }; }); });
    var stream = doc.context.flateStream(cmykBytes(canvas), {
      Type: PDFLib.PDFName.of('XObject'), Subtype: PDFLib.PDFName.of('Image'),
      Width: PDFLib.PDFNumber.of(canvas.width), Height: PDFLib.PDFNumber.of(canvas.height),
      ColorSpace: PDFLib.PDFName.of('DeviceCMYK'), BitsPerComponent: PDFLib.PDFNumber.of(8)
    });
    return Promise.resolve({ ref: doc.context.register(stream), name: 'Im' + (++uid) });
  }
  /* x, y, w, h in mm */
  function drawEmb(page, e, x, y, w, h) {
    if (e.pdf) return page.drawImage(e.pdf, { x: pt(x), y: pt(y), width: pt(w), height: pt(h) });
    var nm = page.node.newXObject(e.name, e.ref); // pdf-lib returns the resource name it actually registered
    page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(pt(w), 0, 0, pt(h), pt(x), pt(y)),
      PDFLib.drawObject(nm), PDFLib.popGraphicsState());
  }
  /* Crop marks around a trim box (all in mm). Drawn outside the 2 mm bleed. */
  function cropMarks(page, L, Bo, R, T) {
    var off = 3, len = 4, rgb = PDFLib.rgb(0, 0, 0);
    function seg(x1, y1, x2, y2) { page.drawLine({ start: { x: pt(x1), y: pt(y1) }, end: { x: pt(x2), y: pt(y2) }, thickness: 0.25, color: rgb }); }
    [L, R].forEach(function (x) { seg(x, T + off, x, T + off + len); seg(x, Bo - off, x, Bo - off - len); });
    [Bo, T].forEach(function (y) { seg(L - off, y, L - off - len, y); seg(R + off, y, R + off + len, y); });
  }
  /* One card per page: front, then back. Press = 2 mm bleed + crop marks on an 8 mm margin. */
  function buildCardPdf(front, back, press, cmyk) {
    var M = press ? 8 : 0, B = press ? 2 : 0;
    var doc;
    return PDFLib.PDFDocument.create().then(function (d) { doc = d; return Promise.all([embedCanvas(doc, front, cmyk), embedCanvas(doc, back, cmyk)]); })
      .then(function (embs) {
        return embs.reduce(function (p, e) {
          return p.then(function () {
            var page = doc.addPage([pt(55 + 2 * M), pt(85 + 2 * M)]);
            drawEmb(page, e, M - B, M - B, 55 + 2 * B, 85 + 2 * B);
            if (press) cropMarks(page, M, M, M + 55, M + 85);
          });
        }, Promise.resolve());
      }).then(function () { return doc.save(); });
  }

  /* A4 sheet: 3 x 3 cards of 55 x 85 mm (actual size), 10 mm gaps, crop marks. Front page, then back page, for each 9 cards. */
  var SHEET = { W: 210, H: 297, COLS: 3, ROWS: 3, GAP: 10, CW: 55, CH: 85 };
  function sheetCell(i) {
    var gx = (SHEET.W - (SHEET.COLS * SHEET.CW + (SHEET.COLS - 1) * SHEET.GAP)) / 2;
    var gy = (SHEET.H - (SHEET.ROWS * SHEET.CH + (SHEET.ROWS - 1) * SHEET.GAP)) / 2;
    var col = i % SHEET.COLS, row = Math.floor(i / SHEET.COLS);
    var x = gx + col * (SHEET.CW + SHEET.GAP), bottomDown = gy + row * (SHEET.CH + SHEET.GAP) + SHEET.CH;
    return { x: x, y: SHEET.H - bottomDown };
  }

  /* ---------- export ---------- */
  function saveBlob(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }
  /* One employee -> { pdf: Uint8Array, svgs: {front, back} | null } */
  function exportOne(emp, opts) {
    var press = !!opts.press, dpi = DPI;
    return renderSides(emp, press).then(function (sides) {
      var wMm = press ? 59 : 55, hMm = press ? 89 : 85;
      var wPx = Math.round(wMm / 25.4 * dpi), hPx = Math.round(hMm / 25.4 * dpi);
      return Promise.all([rasterCanvas(svgText(sides.front, wPx + 'px', hPx + 'px'), wPx, hPx),
                          rasterCanvas(svgText(sides.back, wPx + 'px', hPx + 'px'), wPx, hPx)])
        .then(function (cv) { return buildCardPdf(cv[0], cv[1], press, !!opts.cmyk); })
        .then(function (pdf) {
          var out = { pdf: pdf, svgs: null };
          if (opts.svg) out.svgs = { front: svgText(sides.front), back: svgText(sides.back) }; // vector, mm sizes
          return out;
        });
    });
  }
  function exportZip(list, opts) {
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
      saveBlob(blob, 'MRIDHA_ID_CARDS_' + d + (opts.press ? '_press' : '') + (opts.cmyk ? '_cmyk' : '') + '.zip');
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
  function exportSheet(list, opts) {
    if (!list.length) { toast('Nothing selected.', 'err'); return; }
    setBusy(true);
    var doc, cards = [], i = 0;
    return PDFLib.PDFDocument.create().then(function (d) { doc = d; }).then(function () {
      return list.reduce(function (p, emp) {
        return p.then(function () {
          i++; progress('Drawing card ' + i + ' of ' + list.length + ': ' + emp.id + '…');
          return renderSides(emp, false).then(function (sides) {
            var wPx = Math.round(55 / 25.4 * SHEET_DPI), hPx = Math.round(85 / 25.4 * SHEET_DPI);
            return Promise.all([rasterCanvas(svgText(sides.front, wPx + 'px', hPx + 'px'), wPx, hPx),
                                rasterCanvas(svgText(sides.back, wPx + 'px', hPx + 'px'), wPx, hPx)]);
          }).then(function (cv) {
            return Promise.all([embedCanvas(doc, cv[0], !!opts.cmyk), embedCanvas(doc, cv[1], !!opts.cmyk)]);
          }).then(function (e) { cards.push({ front: e[0], back: e[1] }); });
        });
      }, Promise.resolve());
    }).then(function () {
      progress('Building A4 pages…');
      for (var s = 0; s < cards.length; s += SHEET.COLS * SHEET.ROWS) {
        var chunk = cards.slice(s, s + SHEET.COLS * SHEET.ROWS);
        ['front', 'back'].forEach(function (side) {
          var page = doc.addPage([pt(SHEET.W), pt(SHEET.H)]);
          chunk.forEach(function (c, k) { var cell = sheetCell(k); drawEmb(page, c[side], cell.x, cell.y, SHEET.CW, SHEET.CH); });
          chunk.forEach(function (c, k) { var cell = sheetCell(k); cropMarks(page, cell.x, cell.y, cell.x + SHEET.CW, cell.y + SHEET.CH); });
        });
      }
      return doc.save();
    }).then(function (bytes) {
      saveBlob(new Blob([bytes], { type: 'application/pdf' }), 'MRIDHA_ID_CARDS_A4' + (opts.cmyk ? '_cmyk' : '') + '.pdf');
      progress('Done: ' + list.length + ' card(s) on A4 sheets (front page, then back page).');
    }).catch(function (e) { toast('A4 export failed: ' + e.message, 'err'); }).then(function () { setBusy(false); });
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
  function currentOpts() { return { press: $('press').checked, svg: $('svg').checked, cmyk: $('cmyk').checked }; }
  function setBusy(on) {
    ['dlAll', 'dlSel', 'a4', 'selAll', 'selNone'].forEach(function (id) { $(id).disabled = on; });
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
  $('a4').addEventListener('click', function () {
    var s = selectedList(); exportSheet(s.length ? s : visibleList(), currentOpts());
  });
  $('dlSel').addEventListener('click', function () {
    var s = selectedList(); if (!s.length) { toast('Tick the cards you want first.', 'err'); return; }
    exportZip(s, currentOpts());
  });
  load();
})();
