/* Shared constants and helpers for MRIDHA GROUP ID system */
window.MIC = (function () {
  'use strict';
  var BASE_URL = 'https://sifatshoeb360.github.io/micid27/';
  var COMPANY = {
    name: 'MRIDHA GROUP',
    concern: 'Mridha International Corporation',
    phone: '02-222274259-61',
    email: 'mridha.mic@gmail.com',
    website: 'www.mridhagroup.com',
    addressLines: ['Awal Centre (11th Floor)', '34 Kamal Ataturk Avenue', 'Banani, Dhaka-1213'],
    address: 'Awal Centre (11th Floor), 34 Kamal Ataturk Avenue, Banani, Dhaka-1213',
    policy: ['This card is not transferable and must be returned', 'upon termination or end of the service.'],
    authorizedSignature: 'assets/authorized-signature.png'
  };

  function normId(v) { return String(v == null ? '' : v).trim().toUpperCase(); }
  function profileUrl(id) { return BASE_URL + '?id=' + encodeURIComponent(normId(id)); }
  function cardUrl(id) { return 'card.html?id=' + encodeURIComponent(normId(id)); }
  function clean(v) { return v == null ? '' : String(v).trim(); }
  /* Valid-till dates: stored as dd/mm/yyyy. Accepts yyyy-mm-dd (date picker), dd/mm/yyyy and older mm/dd/yy entries. */
  function validText(v) {
    var s = clean(v); if (!s) return '';
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return m[3] + '/' + m[2] + '/' + m[1];
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    if (!m) return s;
    var a = +m[1], b = +m[2], y = m[3].length === 2 ? '20' + m[3] : m[3], d, mo;
    if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else { d = a; mo = b; }
    return String(d).padStart(2, '0') + '/' + String(mo).padStart(2, '0') + '/' + y;
  }
  /* dd/mm/yyyy (stored) -> yyyy-mm-dd (for the date input) */
  function toIsoDate(v) {
    var s = validText(v), m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return m ? m[3] + '-' + m[2] + '-' + m[1] : '';
  }
  /* yyyy-mm-dd (date input) -> dd/mm/yyyy (stored) */
  function fromIsoDate(iso) { return validText(iso); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isActive(e) { return clean(e.status).toLowerCase() !== 'inactive'; }

  /* Active first, then displayOrder (missing = last), then name/id */
  function sortEmployees(list) {
    return list.slice().sort(function (a, b) {
      var aa = isActive(a) ? 0 : 1, bb = isActive(b) ? 0 : 1;
      if (aa !== bb) return aa - bb;
      var ao = isFinite(parseFloat(a.displayOrder)) ? parseFloat(a.displayOrder) : 1e9;
      var bo = isFinite(parseFloat(b.displayOrder)) ? parseFloat(b.displayOrder) : 1e9;
      if (ao !== bo) return ao - bo;
      return (clean(a.name) || a.id).localeCompare(clean(b.name) || b.id);
    });
  }

  function loadEmployees() {
    return fetch('data.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (r.status === 404) return [];
      if (!r.ok) throw new Error('data.json could not be loaded (HTTP ' + r.status + ').');
      return r.json();
    }).then(function (d) {
      if (!Array.isArray(d)) throw new Error('data.json must contain an array.');
      return d.filter(function (e) { return e && clean(e.id); }).map(function (e) { e.id = normId(e.id); return e; });
    });
  }

  /* v = the upload version stored with the record (changes on every new photo/signature), so a fixed file name is never served stale */
  function assetSrc(path, v) { return path ? path + '?v=' + (v || Date.now()) : ''; }

  return { BASE_URL: BASE_URL, COMPANY: COMPANY, normId: normId, profileUrl: profileUrl, cardUrl: cardUrl,
    clean: clean, esc: esc, validText: validText, toIsoDate: toIsoDate, fromIsoDate: fromIsoDate, isActive: isActive, sortEmployees: sortEmployees, loadEmployees: loadEmployees, assetSrc: assetSrc };
})();
