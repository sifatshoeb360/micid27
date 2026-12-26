/* Automatic ID card renderer: 55 x 85 mm, built as SVG (650 x 1004 units = 300 dpi reference grid) */
window.MICCard = (function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var W = 650, H = 1004;
  var C = { maroon: '#4E071B', frame: '#F6A622', line: '#F5DA6E', paper: '#FFFFFF', paper2: '#FDFDFD' };
  var BLEED = 2 * (W / 55); // 2 mm in grid units

  function el(name, attrs, text) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) if (attrs.hasOwnProperty(k)) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function txt(parent, str, attrs) { var t = el('text', attrs, str); parent.appendChild(t); return t; }

  /* shrink font to fit; last resort squeeze so nothing can overflow */
  function fit(t, maxW, min) {
    var size = parseFloat(t.getAttribute('font-size'));
    while (t.getComputedTextLength() > maxW && size > min) { size -= 0.5; t.setAttribute('font-size', size); }
    if (t.getComputedTextLength() > maxW) {
      t.setAttribute('textLength', maxW);
      t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
  }

  /* one line if it fits at >= singleMin, otherwise two balanced lines (never clipped) */
  function block(svg, str, attrs, maxW, size, singleMin, wrapSize, wrapMin) {
    function mk(text, fs) { var a = {}; for (var k in attrs) a[k] = attrs[k]; a.y = 0; a['font-size'] = fs; return txt(svg, text, a); }
    var t = mk(str, size), fs = size;
    while (t.getComputedTextLength() > maxW && fs > singleMin) { fs -= 0.5; t.setAttribute('font-size', fs); }
    if (t.getComputedTextLength() <= maxW) return [t];
    var words = str.split(/\s+/);
    if (words.length < 2) { t.setAttribute('font-size', wrapSize); fit(t, maxW, wrapMin); return [t]; }
    svg.removeChild(t);
    var best = 1, bestW = 1e9, probe = mk(str, wrapSize);
    for (var i = 1; i < words.length; i++) {
      probe.textContent = words.slice(0, i).join(' '); var w1 = probe.getComputedTextLength();
      probe.textContent = words.slice(i).join(' '); var w2 = probe.getComputedTextLength();
      if (Math.max(w1, w2) < bestW) { bestW = Math.max(w1, w2); best = i; }
    }
    svg.removeChild(probe);
    var l1 = mk(words.slice(0, best).join(' '), wrapSize), l2 = mk(words.slice(best).join(' '), wrapSize);
    fit(l1, maxW, wrapMin); fit(l2, maxW, wrapMin);
    return [l1, l2];
  }

  function loadImg(src) {
    return new Promise(function (res) {
      if (!src) return res(null);
      var i = new Image();
      i.onload = function () { res({ w: i.naturalWidth, h: i.naturalHeight, src: src }); };
      i.onerror = function () { res(null); };
      i.src = src;
    });
  }

  function loadFonts() {
    if (!document.fonts) return Promise.resolve();
    return Promise.all([
      '800 60px Poppins', '800 60px "League Spartan"', '700 50px "League Spartan"', '700 40px "DM Sans"', 'italic 400 28px "DM Sans"',
      '700 30px Caladea', '400 30px Caladea'
    ].map(function (f) { return document.fonts.load(f, 'Mridha 0123'); })).catch(function () {});
  }

  function base(svg, bleed) {
    var b = bleed ? BLEED : 0, e = 40; // paint beyond the trim so bleed is covered
    svg.appendChild(el('rect', { x: -e, y: -e, width: W + 2 * e, height: H + 2 * e, fill: C.paper }));
    svg.appendChild(el('rect', { x: -e, y: -e, width: 129 + e, height: H + 2 * e, fill: C.maroon }));
    svg.appendChild(el('line', { x1: 77, y1: 143, x2: 77, y2: 178, stroke: '#fff', 'stroke-width': 3 }));
    var v = txt(svg, MIC.COMPANY.concern, {
      transform: 'translate(95,943) rotate(-90)', fill: '#fff', 'font-family': '"League Spartan",sans-serif',
      'font-weight': 700, 'font-size': 54, textLength: 731, lengthAdjust: 'spacingAndGlyphs'
    });
    return b;
  }

  function header(svg, x, tx, tw) {
    svg.appendChild(el('image', { href: 'logo.png', x: x, y: 43, width: 91, height: 91, preserveAspectRatio: 'xMidYMid meet' }));
    txt(svg, MIC.COMPANY.name, {
      x: tx, y: 106, fill: C.maroon, 'font-family': 'Poppins,"League Spartan",sans-serif', 'font-weight': 800,
      'font-size': 63, textLength: tw, lengthAdjust: 'spacingAndGlyphs'
    });
  }

  function setup(bleed) {
    var b = bleed ? BLEED : 0;
    var svg = el('svg', {
      xmlns: NS, viewBox: (-b) + ' ' + (-b) + ' ' + (W + 2 * b) + ' ' + (H + 2 * b),
      width: (55 + (bleed ? 4 : 0)) + 'mm', height: (85 + (bleed ? 4 : 0)) + 'mm', class: 'id-card-svg'
    });
    var host = document.getElementById('mic-measure');
    if (!host) {
      host = document.createElement('div'); host.id = 'mic-measure';
      host.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;width:700px;height:1100px;overflow:hidden';
      document.body.appendChild(host);
    }
    host.appendChild(svg); // attached so text can be measured while building
    return svg;
  }

  function front(emp, bleed, imgs) {
    var svg = setup(bleed); base(svg, bleed); header(svg, 151, 243, 343);
    var clipId = 'pc' + Math.random().toString(36).slice(2, 7);
    var defs = el('defs'); var cp = el('clipPath', { id: clipId });
    cp.appendChild(el('rect', { x: 155, y: 157, width: 446, height: 430, rx: 48 })); defs.appendChild(cp); svg.appendChild(defs);
    var fx = 155, fy = 157, fw = 446, fh = 430;
    svg.appendChild(el('rect', { x: fx, y: fy, width: fw, height: fh, rx: 48, fill: '#EDEDEF' }));
    var g = el('g', { 'clip-path': 'url(#' + clipId + ')' });
    if (imgs.photo) {
      var s = Math.max(fw / imgs.photo.w, fh / imgs.photo.h), w = imgs.photo.w * s, h = imgs.photo.h * s;
      g.appendChild(el('image', { href: imgs.photo.src, x: fx + (fw - w) / 2, y: fy, width: w, height: h, preserveAspectRatio: 'none' }));
    } else {
      g.appendChild(el('circle', { cx: 378, cy: 330, r: 80, fill: '#C9CBD1' }));
      g.appendChild(el('ellipse', { cx: 378, cy: 560, rx: 170, ry: 130, fill: '#C9CBD1' }));
    }
    svg.appendChild(g);
    svg.appendChild(el('rect', { x: fx + 1.5, y: fy + 1.5, width: fw - 3, height: fh - 3, rx: 47, fill: 'none', stroke: C.frame, 'stroke-width': 3 }));

    var maxW = 446, name = MIC.clean(emp.name), des = MIC.clean(emp.designation), bg = MIC.clean(emp.bloodGroup);
    var nameAttr = { x: 155, fill: C.maroon, 'font-family': '"DM Sans",sans-serif', 'font-weight': 700, 'letter-spacing': -1 };
    var desAttr = { x: 155, fill: '#000000', 'font-family': '"DM Sans",sans-serif', 'font-style': 'italic', 'font-weight': 700 };
    var nameEls = name ? block(svg, name, nameAttr, maxW, 44, 30, 34, 24) : [];
    var desEls = des ? block(svg, des, desAttr, maxW, 28, 20, 22, 14) : [];
    var compact = nameEls.length > 1 || desEls.length > 1;
    var y = compact ? 630 : 637;
    nameEls.forEach(function (t, i) { t.setAttribute('y', y); y += (i < nameEls.length - 1) ? 30 : 0; });
    if (nameEls.length) y += compact ? 31 : 43;
    desEls.forEach(function (t, i) { t.setAttribute('y', y); y += (i < desEls.length - 1) ? 23 : 0; });
    if (desEls.length) y += compact ? 34 : 53; else if (nameEls.length) y += 10;
    var infoSize = compact ? 27 : 32, infoGap = compact ? 30 : 46;
    var info = { x: 155, fill: '#000000', 'font-family': 'Caladea,Cambria,serif', 'font-weight': 700, 'font-size': infoSize };
    function infoLine(str) { var a2 = {}; for (var k in info) a2[k] = info[k]; a2.y = y; fit(txt(svg, str, a2), maxW, 16); }
    if (bg) { infoLine('Blood Group: ' + bg); y += infoGap; }
    infoLine('Employee ID: ' + emp.id);

    if (imgs.sig) {
      var bw = 225, bh = 68, k = Math.min(bw / imgs.sig.w, bh / imgs.sig.h), sw = imgs.sig.w * k, sh = imgs.sig.h * k;
      svg.appendChild(el('image', { href: imgs.sig.src, x: 380 - sw / 2, y: 858 - sh, width: sw, height: sh, preserveAspectRatio: 'none', style: 'mix-blend-mode:multiply' }));
    }
    svg.appendChild(el('line', { x1: 275, y1: 861, x2: 485, y2: 861, stroke: C.maroon, 'stroke-width': 3, 'stroke-dasharray': '1.6 2.2' }));
    txt(svg, 'Card Holder\u2019s Signature', { x: 380, y: 881, 'text-anchor': 'middle', fill: '#000000', 'font-family': 'Caladea,Cambria,serif', 'font-weight': 700, 'font-size': 19.5 });

    // Code-128 barcode of Employee ID only
    var bs = document.createElementNS(NS, 'svg');
    try {
      JsBarcode(bs, emp.id, { format: 'CODE128', displayValue: false, margin: 0, width: 2, height: 55, background: '#ffffff', lineColor: '#000000' });
      var bw0 = parseFloat(bs.getAttribute('width')), rects = bs.querySelectorAll('rect'), bg2 = el('g', { fill: '#000', 'shape-rendering': 'crispEdges' });
      var sx = Math.min(1.9, 387 / bw0), tw = bw0 * sx;
      Array.prototype.forEach.call(rects, function (r) {
        if (parseFloat(r.getAttribute('width')) >= bw0 - 0.5) return;
        bg2.appendChild(el('rect', { x: parseFloat(r.getAttribute('x')), y: 0, width: parseFloat(r.getAttribute('width')), height: 55 }));
      });
      bg2.setAttribute('transform', 'translate(' + (376.5 - tw / 2) + ',890) scale(' + sx + ',1)');
      svg.appendChild(bg2);
    } catch (err) { console.error('Barcode failed', err); }
    return svg;
  }

  function back(emp, bleed, imgs) {
    var svg = setup(bleed), CO = MIC.COMPANY; base(svg, bleed); header(svg, 129, 229, 349);
    svg.appendChild(el('rect', { x: 129, y: 146, width: W - 129 + 40, height: 612, fill: C.paper2 }));
    svg.appendChild(el('rect', { x: 129, y: 143, width: W - 129 + 40, height: 4, fill: C.line }));
    svg.appendChild(el('rect', { x: 129, y: 758, width: W - 129 + 40, height: 4, fill: C.line }));
    var vt = MIC.validText(emp.validTill);
    if (vt) {
      svg.appendChild(el('rect', { x: 215, y: 176, width: 348, height: 52, rx: 26, fill: C.maroon }));
      var p = txt(svg, 'Valid Till ' + vt, { x: 389, y: 213, 'text-anchor': 'middle', fill: '#fff', 'font-family': 'Caladea,Cambria,serif', 'font-weight': 700, 'font-size': 34 });
      fit(p, 320, 20);
    }
    var icons = {
      phone: 'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z',
      mail: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z',
      pin: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z'
    };
    function icon(cy, kind) {
      svg.appendChild(el('circle', { cx: 168, cy: cy, r: 22, fill: C.maroon }));
      var g = el('g', { transform: 'translate(' + (168 - 15.6) + ',' + (cy - 15.6) + ') scale(1.3)', fill: '#fff' });
      if (kind === 'globe') {
        g.removeAttribute('fill');
        g.appendChild(el('circle', { cx: 12, cy: 12, r: 9, fill: 'none', stroke: '#fff', 'stroke-width': 1.5 }));
        g.appendChild(el('ellipse', { cx: 12, cy: 12, rx: 4, ry: 9, fill: 'none', stroke: '#fff', 'stroke-width': 1.5 }));
        g.appendChild(el('path', { d: 'M3 12h18M4.5 7.5h15M4.5 16.5h15', fill: 'none', stroke: '#fff', 'stroke-width': 1.5 }));
      } else g.appendChild(el('path', { d: icons[kind], 'fill-rule': 'evenodd' }));
      svg.appendChild(g);
    }
    var ca = { 'font-family': 'Caladea,Cambria,serif', 'font-weight': 700, fill: '#000000', 'font-size': 31 };
    function line(str, y, extra) {
      var a = {}; for (var k in ca) a[k] = ca[k]; a.x = 207; a.y = y; for (var j in extra || {}) a[j] = extra[j];
      return fit(txt(svg, str, a) && svg.lastChild, 435, 18), svg.lastChild;
    }
    icon(283, 'phone'); line(CO.phone, 292, { 'letter-spacing': 1.5 });
    icon(351, 'mail'); line(CO.email, 354);
    icon(416, 'globe'); line(CO.website, 420);
    icon(485, 'pin'); CO.addressLines.forEach(function (l, i) { line(l, 489 + 34 * i); });

    // QR code: URL only, error correction L, white quiet zone
    svg.appendChild(el('rect', { x: 275, y: 571, width: 208, height: 184, fill: '#fff' }));
    try {
      var qr = qrcode(0, 'L'); qr.addData(MIC.profileUrl(emp.id)); qr.make();
      var n = qr.getModuleCount(), m = 180 / n, d = '';
      for (var r = 0; r < n; r++) {
        var c = 0;
        while (c < n) {
          if (qr.isDark(r, c)) { var s = c; while (c < n && qr.isDark(r, c)) c++; d += 'M' + (s * m).toFixed(3) + ' ' + (r * m).toFixed(3) + 'h' + ((c - s) * m).toFixed(3) + 'v' + m.toFixed(3) + 'h-' + ((c - s) * m).toFixed(3) + 'z'; }
          else c++;
        }
      }
      svg.appendChild(el('path', { d: d, fill: '#000', 'shape-rendering': 'crispEdges', transform: 'translate(289,575)' }));
    } catch (err) { console.error('QR failed', err); }

    CO.policy.forEach(function (l, i) {
      fit(txt(svg, l, { x: 379, y: 787 + 27 * i, 'text-anchor': 'middle', fill: '#000000', 'font-family': 'Caladea,Cambria,serif', 'font-weight': 700, 'font-size': 19.5 }), 500, 12);
    });
    if (imgs.auth) {
      var k = Math.min(190 / imgs.auth.w, 66 / imgs.auth.h), sw = imgs.auth.w * k, sh = imgs.auth.h * k;
      svg.appendChild(el('image', { href: imgs.auth.src, x: 370 - sw / 2, y: 900 - sh, width: sw, height: sh, preserveAspectRatio: 'none', style: 'mix-blend-mode:multiply' }));
    }
    svg.appendChild(el('line', { x1: 221, y1: 903, x2: 517, y2: 903, stroke: C.maroon, 'stroke-width': 3, 'stroke-dasharray': '1.6 2.2' }));
    txt(svg, 'Authorized Signature', { x: 370, y: 931, 'text-anchor': 'middle', fill: '#000000', 'font-family': 'Caladea,Cambria,serif', 'font-weight': 700, 'font-size': 28 });
    return svg;
  }

  /* Public API: appends both sides into the given containers and resolves when ready */
  function render(emp, frontHost, backHost, opts) {
    opts = opts || {};
    var bleed = !!opts.bleed;
    return Promise.all([loadFonts(), loadImg(MIC.assetSrc(emp.photo, emp.photoV)), loadImg(MIC.assetSrc(emp.signature, emp.signatureV)), loadImg(MIC.assetSrc(MIC.COMPANY.authorizedSignature)), loadImg('logo.png')])
      .then(function (r) {
        var imgs = { photo: r[1], sig: r[2], auth: r[3] };
        var f, b;
        frontHost.innerHTML = ''; backHost.innerHTML = '';
        // measuring needs the SVG attached to the DOM
        var tmpF = document.createElement('div'); var tmpB = document.createElement('div');
        frontHost.appendChild(tmpF); backHost.appendChild(tmpB);
        f = front(emp, bleed, imgs); tmpF.appendChild(f);
        b = back(emp, bleed, imgs); tmpB.appendChild(b);
        // the SVG is built before it is attached, so re-fit text now that it can be measured
        return { front: f, back: b };
      });
  }

  return { render: render, build: { front: front, back: back }, loadImg: loadImg, loadFonts: loadFonts };
})();
