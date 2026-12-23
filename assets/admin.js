/* Admin dashboard: reads/writes data.json and assets through the GitHub Contents REST API */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var S = { owner: '', repo: '', token: '', branch: '', list: [], editing: null, newPhoto: null, newSig: null, dirtyOrder: false };
  var KEY = 'mic_admin_session';

  /* ---------- UI helpers ---------- */
  var toastT;
  function toast(msg, kind) {
    var t = $('toast'); t.textContent = msg; t.className = kind || 'ok';
    clearTimeout(toastT); toastT = setTimeout(function () { t.className = ''; t.style.display = 'none'; }, kind === 'err' ? 9000 : 4000);
    t.style.display = 'block';
  }
  function busy(on, text) { $('busy').classList.toggle('on', !!on); if (text) $('busyT').textContent = text; }
  function confirmBox(title, body, yes) {
    return new Promise(function (res) {
      $('dlgT').textContent = title; $('dlgB').textContent = body; $('dlgYes').textContent = yes || 'Confirm';
      var d = $('dlg'); d.showModal();
      function done(v) { d.close(); $('dlgYes').onclick = $('dlgNo').onclick = null; res(v); }
      $('dlgYes').onclick = function () { done(true); }; $('dlgNo').onclick = function () { done(false); };
    });
  }

  /* ---------- GitHub API ---------- */
  function gh(path, opts) {
    opts = opts || {};
    return fetch('https://api.github.com' + path, {
      method: opts.method || 'GET',
      headers: { 'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer ' + S.token, 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store'
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { }
        if (!r.ok) {
          var m = (j && j.message) || ('HTTP ' + r.status);
          if (r.status === 401) m = 'GitHub rejected the token (401). Check it is correct and not expired.';
          else if (r.status === 403) m = 'GitHub denied access (403): ' + m + '. The token needs Contents: Read and write for this repository.';
          else if (r.status === 404) m = 'Not found (404). Check the owner, repository name and that the token can access this repository.';
          else if (r.status === 409 || r.status === 422) m = 'Conflict while saving: ' + m + '. Reload and try again.';
          var e = new Error(m); e.status = r.status; throw e;
        }
        return j;
      });
    });
  }
  var base = function () { return '/repos/' + encodeURIComponent(S.owner) + '/' + encodeURIComponent(S.repo); };
  var enc = function (p) { return p.split('/').map(encodeURIComponent).join('/'); };
  function b64utf8(s) { return btoa(unescape(encodeURIComponent(s))); }
  function fromB64utf8(b) { return decodeURIComponent(escape(atob(b.replace(/\s/g, '')))); }
  function blobB64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader(); r.onload = function () { res(String(r.result).split(',')[1]); }; r.onerror = function () { rej(new Error('Could not read image.')); }; r.readAsDataURL(blob);
    });
  }

  /* fetch latest data.json + SHA from the default branch */
  function readData() {
    return gh(base() + '/contents/data.json?ref=' + encodeURIComponent(S.branch) + '&t=' + Date.now()).catch(function (e) {
      if (e.status === 404) return null; // first run: data.json does not exist yet, it is created on first save
      throw e;
    }).then(function (f) {
      if (!f) return { sha: null, list: [] };
      var arr;
      try { arr = JSON.parse(fromB64utf8(f.content)); } catch (e) { throw new Error('data.json on GitHub is not valid JSON; nothing was changed.'); }
      if (!Array.isArray(arr)) throw new Error('data.json on GitHub is not an array; nothing was changed.');
      return { sha: f.sha, list: arr };
    });
  }
  function writeData(list, sha, message) {
    var body = { message: message, content: b64utf8(JSON.stringify(list, null, 2) + '\n'), branch: S.branch };
    if (sha) body.sha = sha;
    return gh(base() + '/contents/data.json', { method: 'PUT', body: body });
  }
  /* read-modify-write with the freshest SHA; retry once on conflict */
  function mutate(fn, message) {
    return gitCommit(message, [], fn); // one commit: head re-read, data.json rebuilt, branch moved
  }
  function putFile(path, b64, message) {
    return gh(base() + '/contents/' + enc(path) + '?ref=' + encodeURIComponent(S.branch) + '&t=' + Date.now()).then(function (f) { return f.sha; }, function (e) { if (e.status === 404) return null; throw e; })
      .then(function (sha) {
        var body = { message: message, content: b64, branch: S.branch }; if (sha) body.sha = sha;
        return gh(base() + '/contents/' + enc(path), { method: 'PUT', body: body });
      });
  }

  /* ---------- image normalisation ---------- */
  function decode(file) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), i = new Image();
      i.onload = function () { URL.revokeObjectURL(u); if (!i.naturalWidth) { rej(new Error('“' + file.name + '” has no image size. Try another file.')); return; } res(i); };
      i.onerror = function () { URL.revokeObjectURL(u); rej(new Error('“' + file.name + '” could not be decoded as an image in this browser.')); };
      i.src = u;
    });
  }
  function canvasBlob(c, type, q) { return new Promise(function (res) { c.toBlob(res, type, q); }); }
  var PHOTO_RATIO = 4 / 5; // portrait 4:5 (width / height), the maximum photo shape used on cards
  function clampN(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function faceBox(img) {
    if (typeof window.FaceDetector !== 'function') return Promise.resolve(null);
    return new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }).detect(img)
      .then(function (f) { return f && f.length ? f[0].boundingBox : null; }, function () { return null; });
  }
  /* Crop to the exact card frame shape. If the browser can find a face, the head is centred with room above it. */
  function normPhoto(file) {
    return decode(file).then(function (img) {
      var W = img.naturalWidth, H = img.naturalHeight;
      return faceBox(img).then(function (fb) {
        var cw, ch, cx, cy;
        if (fb && fb.height > 0) {
          ch = Math.min(H, fb.height / 0.42); cw = ch * PHOTO_RATIO;
          if (cw > W) { cw = W; ch = cw / PHOTO_RATIO; }
          cx = fb.x + fb.width / 2 - cw / 2; cy = fb.y - 0.18 * ch;
        } else {
          cw = Math.min(W, H * PHOTO_RATIO); ch = cw / PHOTO_RATIO;
          cx = (W - cw) / 2; cy = (H - ch) * 0.2; // no face data: slightly above centre, room for the head
        }
        cx = clampN(cx, 0, W - cw); cy = clampN(cy, 0, H - ch);
        var outW = Math.min(960, Math.round(cw)), outH = Math.round(outW / PHOTO_RATIO); // 960 × 1200 max
        var c = document.createElement('canvas'); c.width = outW; c.height = outH;
        var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, outW, outH); x.imageSmoothingQuality = 'high';
        x.drawImage(img, cx, cy, cw, ch, 0, 0, outW, outH);
        var q = 0.92;
        return (function step() { return canvasBlob(c, 'image/jpeg', q).then(function (b) { if (b.size > 1000000 && q > 0.6) { q -= 0.08; return step(); } return b; }); })();
      });
    });
  }
  /* Trim the blank margin around the signature so it fills its box; keeps the ink exactly as drawn. */
  function normSig(file) {
    return decode(file).then(function (img) {
      var k = Math.min(1, 1500 / img.naturalWidth), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, h);
      var d = x.getImageData(0, 0, w, h).data, minX = w, minY = h, maxX = -1, maxY = -1;
      for (var yy = 0; yy < h; yy++) {
        for (var xx = 0; xx < w; xx++) {
          var i = (yy * w + xx) * 4;
          if (d[i + 3] > 20 && (d[i] + d[i + 1] + d[i + 2]) / 3 < 235) {
            if (xx < minX) minX = xx; if (xx > maxX) maxX = xx; if (yy < minY) minY = yy; if (yy > maxY) maxY = yy;
          }
        }
      }
      if (maxX < 0) return canvasBlob(c, 'image/png'); // nothing found: keep the whole picture
      var pad = Math.round(0.03 * Math.max(maxX - minX, maxY - minY));
      minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
      maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
      var o = document.createElement('canvas'); o.width = maxX - minX + 1; o.height = maxY - minY + 1;
      var ox = o.getContext('2d'); ox.imageSmoothingQuality = 'high';
      ox.drawImage(c, minX, minY, o.width, o.height, 0, 0, o.width, o.height);
      return canvasBlob(o, 'image/png');
    });
  }
  function preview(inputId, prevId, kind) {
    $(inputId).addEventListener('change', function (e) {
      var f = e.target.files[0], p = $(prevId); p.innerHTML = '';
      S[kind] = f || null;
      if (f) { var i = new Image(); i.alt = 'Selected file preview'; i.src = URL.createObjectURL(f); p.appendChild(i); }
    });
  }

  /* ---------- rendering ---------- */
  function ordered(list) { return MIC.sortEmployees(list); }
  function renderRows() {
    var tb = $('rows'); tb.innerHTML = '';
    S.list = ordered(S.list);
    if (!S.list.length) { tb.innerHTML = '<tr><td colspan="8">No employees yet.</td></tr>'; return; }
    S.list.forEach(function (e, idx) {
      var tr = document.createElement('tr'); tr.draggable = true; tr.dataset.id = e.id;
      tr.innerHTML = '<td class="h" title="Drag to reorder" aria-hidden="true">⠿</td>' +
        '<td>' + '<img class="thumb" alt="Photo of ' + MIC.esc(e.name || e.id) + '" src="' + MIC.esc(e.photo ? MIC.assetSrc(e.photo, e.photoV) : 'logo.png') + '" onerror="this.src=\'logo.png\'"></td>' +
        '<td>' + (isFinite(parseFloat(e.displayOrder)) ? MIC.esc(e.displayOrder) : '—') + '</td>' +
        '<td><strong>' + MIC.esc(e.id) + '</strong></td><td>' + MIC.esc(e.name || '') + '</td><td>' + MIC.esc(e.designation || '') + '</td>' +
        '<td class="' + (MIC.isActive(e) ? 'st-a' : 'st-i') + '">' + (MIC.isActive(e) ? 'Active' : 'Inactive') + '</td>' +
        '<td class="act"><a class="btn" target="_blank" rel="noopener" href="' + MIC.esc('./?id=' + encodeURIComponent(e.id)) + '">Profile</a>' +
        '<a class="btn" target="_blank" rel="noopener" href="' + MIC.esc(MIC.cardUrl(e.id)) + '">ID Card</a>' +
        '<button type="button" data-a="edit">Edit</button><button type="button" class="d" data-a="del">Delete</button>' +
        '<button type="button" data-a="up" aria-label="Move up">↑</button><button type="button" data-a="down" aria-label="Move down">↓</button></td>';
      var labels = ['', 'Photo', 'Order', 'ID', 'Name', 'Designation', 'Status', 'Actions'];
      tr.querySelectorAll('td').forEach(function (td, i) { td.setAttribute('data-label', labels[i] || ''); });
      tb.appendChild(tr);
    });
  }

  var dragId = null;
  $('rows').addEventListener('dragstart', function (e) { var tr = e.target.closest('tr'); if (!tr) return; dragId = tr.dataset.id; tr.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragId); } catch (x) { } });
  $('rows').addEventListener('dragend', function () { dragId = null; document.querySelectorAll('#rows tr').forEach(function (r) { r.classList.remove('drag', 'over'); }); });
  $('rows').addEventListener('dragover', function (e) { var tr = e.target.closest('tr'); if (!tr || !dragId) return; e.preventDefault(); document.querySelectorAll('#rows tr').forEach(function (r) { r.classList.remove('over'); }); tr.classList.add('over'); });
  $('rows').addEventListener('drop', function (e) {
    var tr = e.target.closest('tr'); if (!tr || !dragId) return; e.preventDefault();
    moveTo(dragId, tr.dataset.id);
  });
  function reindex() { S.list.forEach(function (e, i) { e.displayOrder = i + 1; }); S.dirtyOrder = true; renderRows(); }
  function moveTo(fromId, toId) {
    var a = S.list.findIndex(function (e) { return e.id === fromId; }), b = S.list.findIndex(function (e) { return e.id === toId; });
    if (a < 0 || b < 0 || a === b) return;
    var it = S.list.splice(a, 1)[0]; S.list.splice(b, 0, it);
    // keep active employees ahead of inactive
    S.list = S.list.filter(MIC.isActive).concat(S.list.filter(function (e) { return !MIC.isActive(e); }));
    reindex();
  }
  $('rows').addEventListener('click', function (ev) {
    var b = ev.target.closest('button'); if (!b) return;
    var id = b.closest('tr').dataset.id, i = S.list.findIndex(function (e) { return e.id === id; });
    if (b.dataset.a === 'edit') startEdit(S.list[i]);
    else if (b.dataset.a === 'del') delEmp(S.list[i]);
    else if (b.dataset.a === 'up' && i > 0) moveTo(id, S.list[i - 1].id);
    else if (b.dataset.a === 'down' && i < S.list.length - 1) moveTo(id, S.list[i + 1].id);
  });

  /* ---------- form ---------- */
  var F = { id: 'f_id', name: 'f_name', designation: 'f_des', department: 'f_dep', bloodGroup: 'f_bg', validTill: 'f_valid', phone: 'f_phone', email: 'f_email', status: 'f_status', displayOrder: 'f_order' };
  function resetForm() {
    S.editing = null; S.newPhoto = S.newSig = null;
    Object.keys(F).forEach(function (k) { $(F[k]).value = k === 'status' ? 'Active' : ''; });
    $('f_id').readOnly = false; $('f_photo').value = $('f_sig').value = ''; $('photoPrev').innerHTML = $('sigPrev').innerHTML = '';
    $('formTitle').textContent = 'Add employee'; $('cancelEdit').hidden = true; $('idHint').textContent = 'Permanent. It becomes the profile URL and cannot be changed later.';
  }
  function startEdit(e) {
    resetForm(); S.editing = e.id;
    Object.keys(F).forEach(function (k) { $(F[k]).value = e[k] == null ? (k === 'status' ? 'Active' : '') : e[k]; });
    $('f_id').readOnly = true; $('formTitle').textContent = 'Edit ' + e.id; $('cancelEdit').hidden = false;
    $('idHint').textContent = 'Employee ID is locked so the profile URL never changes. Leave the file inputs empty to keep the current photo and signature.';
    if (e.photo) { var i = new Image(); i.alt = 'Current photo'; i.src = MIC.assetSrc(e.photo, e.photoV); $('photoPrev').appendChild(i); }
    if (e.signature) { var j = new Image(); j.alt = 'Current signature'; j.src = MIC.assetSrc(e.signature, e.signatureV); $('sigPrev').appendChild(j); }
    window.scrollTo({ top: 0, behavior: 'smooth' }); $('f_name').focus();
  }
  $('cancelEdit').addEventListener('click', resetForm);

  function saveEmp() {
    var id = MIC.normId($('f_id').value);
    if (!id) { toast('Employee ID is required.', 'err'); $('f_id').focus(); return; }
    if (!/^[A-Z0-9][A-Z0-9_\-]*$/.test(id)) { toast('Employee ID may only use letters, numbers, hyphen and underscore.', 'err'); return; }
    var editing = S.editing, photoF = S.newPhoto, sigF = S.newSig;
    var stamp = Math.floor(Date.now() / 1000); // new file name per upload: browsers and GitHub Pages cannot serve a stale copy
    // a new name per upload: GitHub Pages and phone browsers cannot serve a stale copy. The old file is removed in the same commit.
    var photoPath = photoF ? 'photos/' + id + '_' + stamp + '.jpg' : '';
    var sigPath = sigF ? 'signatures/' + id + '_' + stamp + '.png' : '';
    busy(true, 'Preparing…');
    var files = [], jobs = [];
    if (photoF) jobs.push(normPhoto(photoF).then(blobB64).then(function (b) { files.push({ path: photoPath, b64: b }); }));
    if (sigF) jobs.push(normSig(sigF).then(blobB64).then(function (b) { files.push({ path: sigPath, b64: b }); }));
    Promise.all(jobs).then(function () {
      busy(true, 'Saving to GitHub…');
      return gitCommit((editing ? 'Update employee ' : 'Add employee ') + id, files, function (list, removed) {
        var i = list.findIndex(function (e) { return MIC.normId(e.id) === id; });
        if (!editing && i > -1) throw new Error('Employee ID ' + id + ' already exists. Use Edit instead.');
        var prev = i > -1 ? list[i] : {};
        if (photoF && prev.photo) removed.push(prev.photo);
        if (sigF && prev.signature) removed.push(prev.signature);
        var ord = parseFloat($('f_order').value);
        if (!isFinite(ord)) ord = isFinite(parseFloat(prev.displayOrder)) ? parseFloat(prev.displayOrder) : list.reduce(function (m, e) { return Math.max(m, parseFloat(e.displayOrder) || 0); }, 0) + 1;
        var rec = {
          id: id, name: $('f_name').value.trim(), designation: $('f_des').value.trim(), department: $('f_dep').value.trim(),
          bloodGroup: $('f_bg').value.trim(), validTill: $('f_valid').value.trim(), phone: $('f_phone').value.trim(), email: $('f_email').value.trim(),
          status: $('f_status').value, displayOrder: ord,
          photo: photoF ? photoPath : (prev.photo || ''),
          signature: sigF ? sigPath : (prev.signature || ''),
          photoV: photoF ? stamp : (prev.photoV || ''),
          signatureV: sigF ? stamp : (prev.signatureV || '')
        };
        if (i > -1) list[i] = rec; else list.push(rec);
        return list;
      });
    }).then(function (list) {
      S.list = list; resetForm(); renderRows();
      toast('Saved ' + id + '. Photo: ' + (photoF ? 'uploaded' : 'not changed (no new file selected)') + '. Signature: ' + (sigF ? 'uploaded' : 'not changed') + '.');
    }).catch(function (e) { toast(e.message, 'err'); }).then(function () { busy(false); });
  }
  $('saveEmp').addEventListener('click', saveEmp);

  function delEmp(e) {
    confirmBox('Delete ' + e.id + '?', 'This removes the record from the directory and the profile and card links will stop working. The uploaded photo and signature files stay in the repository, and the previous data.json can be restored from Git history.', 'Delete')
      .then(function (ok) {
        if (!ok) return;
        busy(true, 'Saving to GitHub…');
        return mutate(function (list) { return list.filter(function (x) { return MIC.normId(x.id) !== e.id; }); }, 'Delete employee ' + e.id)
          .then(function (list) { S.list = list; if (S.editing === e.id) resetForm(); renderRows(); toast('Deleted ' + e.id + '.'); })
          .catch(function (er) { toast(er.message, 'err'); }).then(function () { busy(false); });
      });
  }

  $('saveOrder').addEventListener('click', function () {
    var order = {}; S.list.forEach(function (e, i) { order[e.id] = i + 1; });
    busy(true, 'Saving order to GitHub…');
    mutate(function (list) { list.forEach(function (e) { if (order[MIC.normId(e.id)]) e.displayOrder = order[MIC.normId(e.id)]; }); return list; }, 'Update employee display order')
      .then(function (list) { S.list = list; S.dirtyOrder = false; renderRows(); toast('Order saved.'); })
      .catch(function (e) { toast(e.message, 'err'); }).then(function () { busy(false); });
  });

  /* ---------- export / import ---------- */
  function exportData() {
    readData().then(function (cur) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(cur.list, null, 2) + '\n'], { type: 'application/json' }));
      a.download = 'data-backup-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(a); a.click(); a.remove();
    }).catch(function (e) { toast(e.message, 'err'); });
  }
  $('exportBtn').addEventListener('click', exportData); $('exportBtn2').addEventListener('click', exportData);
  $('importFile').addEventListener('change', function (ev) {
    var f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    f.text().then(function (t) {
      var arr = JSON.parse(t); if (!Array.isArray(arr)) throw new Error('The file must contain a JSON array.');
      var seen = {};
      arr = arr.map(function (e) {
        if (!e || !MIC.clean(e.id)) throw new Error('Every record needs an id.');
        e.id = MIC.normId(e.id); if (seen[e.id]) throw new Error('Duplicate ID in file: ' + e.id); seen[e.id] = 1; return e;
      });
      return confirmBox('Replace all employee data?', 'The file has ' + arr.length + ' record(s). data.json on GitHub will be replaced by it. The old version stays in Git history.', 'Replace').then(function (ok) {
        if (!ok) return;
        busy(true, 'Saving to GitHub…');
        return mutate(function () { return arr; }, 'Import employee data (' + arr.length + ' records)').then(function (l) { S.list = l; renderRows(); toast('Imported ' + l.length + ' records.'); });
      });
    }).catch(function (e) { toast('Import failed: ' + e.message, 'err'); }).then(function () { busy(false); });
  });

  /* ---------- bulk import: Excel rows + photos/signatures matched by Employee ID ---------- */
  var BI = { photos: {}, sigs: {}, plan: null };
  var BI_FIELDS = [
    { k: 'id', h: 'Employee ID', a: ['id', 'employeeid', 'empid', 'employeeno', 'employeenumber'] },
    { k: 'name', h: 'Full Name', a: ['name', 'fullname', 'employeename'] },
    { k: 'designation', h: 'Designation', a: ['designation', 'title', 'position'] },
    { k: 'department', h: 'Department', a: ['department', 'dept'] },
    { k: 'bloodGroup', h: 'Blood Group', a: ['bloodgroup', 'blood', 'bg'] },
    { k: 'validTill', h: 'Valid Till', a: ['validtill', 'validuntil', 'validity', 'expiry', 'expires'] },
    { k: 'phone', h: 'Mobile', a: ['mobile', 'phone', 'phonenumber', 'contact'] },
    { k: 'email', h: 'Email', a: ['email', 'emailaddress', 'mail'] },
    { k: 'status', h: 'Status', a: ['status'] },
    { k: 'displayOrder', h: 'Display Order', a: ['displayorder', 'order', 'serial', 'sequence'] }
  ];
  var BI_BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
  var BI_ACTION = { 'new': 'New', 'update': 'Update', 'skip': 'Skipped (already exists)', 'images': 'Photo/signature only', 'error': 'Error: not imported' };

  function nk(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function fieldOf(h) {
    var k = nk(h);
    for (var i = 0; i < BI_FIELDS.length; i++) { if (BI_FIELDS[i].a.indexOf(k) > -1) return BI_FIELDS[i].k; }
    return null;
  }
  function idFromFileName(name) { return MIC.normId(String(name).replace(/\.[^.]+$/, '')); }
  function isImage(f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|bmp)$/i.test(f.name); }

  function parseSheet(buf) {
    var wb = XLSX.read(new Uint8Array(buf), { type: 'array' });
    var name = wb.SheetNames.indexOf('Employees') > -1 ? 'Employees' : wb.SheetNames[0];
    var ws = wb.Sheets[name];
    if (!ws) throw new Error('The Excel file has no sheet.');
    var grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false, dateNF: 'dd/mm/yyyy', blankrows: true });
    var hdr = -1, map = {};
    for (var r = 0; r < Math.min(grid.length, 5) && hdr < 0; r++) {
      var m = {};
      (grid[r] || []).forEach(function (cell, c) { var f = fieldOf(cell); if (f && m[f] === undefined) m[f] = c; });
      if (m.id !== undefined) { hdr = r; map = m; }
    }
    if (hdr < 0) throw new Error('Header row not found. The first column must be “Employee ID”. Use the template.');
    var rows = [];
    for (var i = hdr + 1; i < grid.length; i++) {
      var line = grid[i] || [], o = { _line: i + 1 }, any = false;
      BI_FIELDS.forEach(function (f) {
        var v = map[f.k] === undefined ? '' : String(line[map[f.k]] == null ? '' : line[map[f.k]]).trim();
        o[f.k] = v; if (v) any = true;
      });
      if (any) rows.push(o);
    }
    return rows;
  }

  function buildPlan(rows) {
    var existing = {};
    S.list.forEach(function (e) { existing[MIC.normId(e.id)] = e; });
    var mode = $('b_mode').value, items = [], count = {}, inFile = {};
    rows.forEach(function (r) { var id = MIC.normId(r.id); if (id) count[id] = (count[id] || 0) + 1; });

    rows.forEach(function (r) {
      var it = { line: r._line, id: MIC.normId(r.id), errors: [], warnings: [], action: '', rec: null, photo: null, sig: null };
      inFile[it.id] = true;
      if (!it.id) it.errors.push('Employee ID is empty');
      else if (!/^[A-Z0-9][A-Z0-9_\-]*$/.test(it.id)) it.errors.push('Invalid ID (letters, numbers, - and _ only)');
      else if (count[it.id] > 1) it.errors.push('This ID appears more than once in the file');
      var name = MIC.clean(r.name);
      if (!name) it.errors.push('Full Name is empty');
      if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) it.errors.push('Email looks invalid');
      var st = nk(r.status), status = !st ? '' : st === 'active' ? 'Active' : st === 'inactive' ? 'Inactive' : null;
      if (status === null) it.errors.push('Status must be Active or Inactive');
      if (r.displayOrder !== '' && !isFinite(parseFloat(r.displayOrder))) it.errors.push('Display Order must be a number');
      var bg = r.bloodGroup.toUpperCase().replace(/\s/g, '');
      if (bg && BI_BLOOD.indexOf(bg) < 0) it.warnings.push('Blood group is unusual');
      if (r.validTill && !/^\d{2}\/\d{2}\/\d{4}$/.test(r.validTill)) it.warnings.push('Valid Till should be dd/mm/yyyy');

      it.rec = {
        id: it.id, name: name, designation: MIC.clean(r.designation), department: MIC.clean(r.department),
        bloodGroup: bg, validTill: MIC.clean(r.validTill), phone: MIC.clean(r.phone), email: MIC.clean(r.email),
        status: status, displayOrder: r.displayOrder !== '' && isFinite(parseFloat(r.displayOrder)) ? parseFloat(r.displayOrder) : null
      };

      if (it.errors.length) it.action = 'error';
      else if (existing[it.id]) it.action = mode === 'update' ? 'update' : 'skip';
      else it.action = 'new';

      var hasImg = !!(BI.photos[it.id] || BI.sigs[it.id]);
      if (it.action === 'new' || it.action === 'update') {
        it.photo = BI.photos[it.id] || null; it.sig = BI.sigs[it.id] || null;
      } else if (it.action === 'skip' && hasImg) {
        it.warnings.push('Photo/signature ignored: record kept. Choose Update mode to replace it');
      }
      items.push(it);
    });

    // photos or signatures with no Excel row: attach to an existing employee only
    var extra = {};
    Object.keys(BI.photos).concat(Object.keys(BI.sigs)).forEach(function (id) {
      if (inFile[id] || extra[id]) return;
      extra[id] = true;
      var it = { line: '—', id: id, errors: [], warnings: [], action: 'images', rec: null, photo: BI.photos[id] || null, sig: BI.sigs[id] || null };
      if (!existing[id]) { it.action = 'error'; it.errors.push('No employee with this ID. Add the row in Excel first'); }
      items.push(it);
    });
    return { items: items, mode: mode };
  }

  function renderPreview(plan) {
    var out = $('bulkOut'); out.innerHTML = '';
    var c = { 'new': 0, update: 0, skip: 0, images: 0, error: 0 };
    plan.items.forEach(function (it) { c[it.action]++; });
    var sum = document.createElement('p'); sum.className = 'hint'; sum.style.color = 'var(--ink)';
    sum.textContent = 'Preview: ' + c['new'] + ' new, ' + c.update + ' to update, ' + c.images + ' photo/signature only, ' +
      c.skip + ' skipped, ' + c.error + ' with errors (these are NOT imported).';
    out.appendChild(sum);
    var wrap = document.createElement('div'); wrap.className = 'tw';
    var t = document.createElement('table'); t.style.minWidth = '640px';
    var head = t.createTHead().insertRow();
    ['Row', 'Employee ID', 'Name', 'Action', 'Photo', 'Signature', 'Notes'].forEach(function (h) { var th = document.createElement('th'); th.textContent = h; head.appendChild(th); });
    var body = t.createTBody();
    plan.items.forEach(function (it) {
      var tr = body.insertRow();
      var vals = [it.line, it.id, it.rec ? it.rec.name : '', BI_ACTION[it.action], it.photo ? '✓' : '—', it.sig ? '✓' : '—',
        it.errors.concat(it.warnings).join(' · ')];
      vals.forEach(function (v, i) {
        var td = tr.insertCell(); td.textContent = String(v == null ? '' : v);
        if (i === 3) td.style.fontWeight = '700';
        if (i === 3) td.style.color = it.action === 'error' ? 'var(--bad)' : it.action === 'skip' ? 'var(--muted)' : 'var(--ok)';
      });
    });
    wrap.appendChild(t); out.appendChild(wrap);
    $('bulkRun').disabled = !(c['new'] + c.update + c.images);
  }

  function bulkReset() {
    BI.plan = null; $('bulkRun').disabled = true; $('bulkOut').innerHTML = '';
  }
  function bulkCollect(files, into) {
    Array.prototype.forEach.call(files, function (f) {
      if (!isImage(f)) return;
      var id = idFromFileName(f.name); if (!id) return;
      into[id] = f;
    });
    return Object.keys(into).length;
  }
  $('b_photos').addEventListener('change', function (e) {
    BI.photos = {}; var n = bulkCollect(e.target.files, BI.photos); $('b_photosN').textContent = n + ' photo file(s) matched by ID. Re-run Preview.'; bulkReset();
  });
  $('b_sigs').addEventListener('change', function (e) {
    BI.sigs = {}; var n = bulkCollect(e.target.files, BI.sigs); $('b_sigsN').textContent = n + ' signature file(s) matched by ID. Re-run Preview.'; bulkReset();
  });
  $('b_xlsx').addEventListener('change', bulkReset);
  $('b_mode').addEventListener('change', bulkReset);

  $('bulkPreview').addEventListener('click', function () {
    if (typeof XLSX === 'undefined') { toast('Excel library did not load. Refresh the page.', 'err'); return; }
    if (!S.list) { toast('Connect first.', 'err'); return; }
    var f = $('b_xlsx').files[0];
    var prep = f ? f.arrayBuffer().then(function (buf) { return parseSheet(buf); }) : Promise.resolve([]);
    if (!f && !Object.keys(BI.photos).length && !Object.keys(BI.sigs).length) { toast('Choose an Excel file, or photo/signature files.', 'err'); return; }
    prep.then(function (rows) {
      BI.plan = buildPlan(rows);
      renderPreview(BI.plan);
    }).catch(function (e) { toast('Could not read the file: ' + e.message, 'err'); });
  });

  $('bulkClear').addEventListener('click', function () {
    ['b_xlsx', 'b_photos', 'b_sigs'].forEach(function (id) { $(id).value = ''; });
    BI.photos = {}; BI.sigs = {}; $('b_photosN').textContent = ''; $('b_sigsN').textContent = ''; bulkReset();
  });

  $('bulkTpl').addEventListener('click', function () {
    if (typeof XLSX === 'undefined') { toast('Excel library did not load. Refresh the page.', 'err'); return; }
    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet([BI_FIELDS.map(function (f) { return f.h; })]);
    ws['!cols'] = BI_FIELDS.map(function (f) { return { wch: Math.max(14, f.h.length + 4) }; });
    XLSX.utils.book_append_sheet(wb, ws, 'Employees');
    var notes = [
      ['How to fill the Employees sheet'],
      ['1. One row per employee. Employee ID is required and must be unique, e.g. EMP000123.'],
      ['2. Full Name is required. All other columns are optional.'],
      ['3. Status: Active or Inactive. Blank means Active.'],
      ['4. Valid Till: dd/mm/yyyy, e.g. 31/12/2027.'],
      ['5. Blood Group: A+, A-, B+, B-, AB+, AB-, O+ or O-.'],
      ['6. Mobile and Email appear on the online profile only, never on the printed card.'],
      ['7. Display Order: a number used for sorting. Blank means the employee is added at the end.'],
      ['8. Photos and signatures are NOT in this sheet. Upload them in the Bulk import section, named by Employee ID: EMP000123.jpg and EMP000123.png.'],
      ['9. In Update mode, a blank cell keeps the existing value.'],
      ['10. Photos can be uploaded later. Leave the Excel file empty and select only the image files.']
    ];
    var wn = XLSX.utils.aoa_to_sheet(notes); wn['!cols'] = [{ wch: 120 }];
    XLSX.utils.book_append_sheet(wb, wn, 'Instructions');
    XLSX.writeFile(wb, 'mic-employee-template.xlsx');
  });

  /* One atomic commit: blobs -> tree -> commit -> move branch. Re-reads head so nothing newer is overwritten. */
  function gitCommit(message, files, applyFn) {
    function attempt(n) {
      return gh(base() + '/git/ref/heads/' + enc(S.branch)).then(function (ref) {
        var head = ref.object.sha;
        return gh(base() + '/git/commits/' + head).then(function (hc) {
          var blobSha = {};
          return gh(base() + '/contents/data.json?ref=' + head + '&t=' + Date.now()).catch(function (e) {
            if (e.status === 404) return null; throw e;
          }).then(function (f) {
            var cur = f ? JSON.parse(fromB64utf8(f.content)) : [];
            if (!Array.isArray(cur)) throw new Error('data.json on GitHub is not an array; nothing was changed.');
            var removed = [];
            var next = applyFn(cur.slice(), removed);
            var all = files.concat([{ path: 'data.json', b64: b64utf8(JSON.stringify(next, null, 2) + '\n') }]);
            var keep = {}; all.forEach(function (f) { keep[f.path] = true; });
            var tree = [];
            var toDelete = removed.filter(function (p) { return p && !keep[p]; });
            var listing = toDelete.length ? gh(base() + '/git/trees/' + hc.tree.sha + '?recursive=1') : Promise.resolve({ tree: [] });
            return listing.then(function (lt) {
              var have = {};
              (lt.tree || []).forEach(function (t) { if (t.type === 'blob') have[t.path] = true; });
              toDelete.forEach(function (p) { if (have[p]) tree.push({ path: p, mode: '100644', type: 'blob', sha: null }); });
            }).then(function () { return all.reduce(function (p, fl) {
              return p.then(function () {
                return gh(base() + '/git/blobs', { method: 'POST', body: { content: fl.b64, encoding: 'base64' } }).then(function (b) {
                  blobSha[fl.path] = b.sha;
                  tree.push({ path: fl.path, mode: '100644', type: 'blob', sha: b.sha });
                  busy(true, 'Uploading ' + tree.length + ' of ' + all.length + '…');
                });
              });
            }, Promise.resolve()); }).then(function () {
              return gh(base() + '/git/trees', { method: 'POST', body: { base_tree: hc.tree.sha, tree: tree } });
            }).then(function (t) {
              return gh(base() + '/git/commits', { method: 'POST', body: { message: message, tree: t.sha, parents: [head] } });
            }).then(function (nc) {
              return gh(base() + '/git/refs/heads/' + enc(S.branch), { method: 'PATCH', body: { sha: nc.sha, force: false } }).then(function () {
                return verifyFiles(nc.sha, blobSha);
              });
            }).then(function () { return next; });
          });
        });
      }).catch(function (e) {
        if (n < 2 && (e.status === 409 || e.status === 422)) return attempt(n + 1);
        throw e;
      });
    }
    return attempt(0);
  }

  /* After the commit, read each uploaded file back from GitHub and compare its sha. A mismatch is reported, never hidden. */
  function verifyFiles(commitSha, blobSha) {
    var paths = Object.keys(blobSha).filter(function (p) { return p !== 'data.json'; });
    return paths.reduce(function (p, path) {
      return p.then(function () {
        return gh(base() + '/contents/' + path + '?ref=' + commitSha + '&t=' + Date.now()).then(function (f) {
          if (f.sha !== blobSha[path]) throw new Error('GitHub still has an older ' + path + '. Save again.');
        });
      });
    }, Promise.resolve());
  }

  function applyBulk(list, todo, mode, stamp, removed) {
    var idx = {};
    list.forEach(function (e, i) { idx[MIC.normId(e.id)] = i; });
    var maxOrd = list.reduce(function (m, e) { var o = parseFloat(e.displayOrder); return isFinite(o) && o > m ? o : m; }, 0);
    todo.forEach(function (it) {
      var i = idx[it.id];
      var photoPath = it.photo ? 'photos/' + it.id + '_' + stamp + '.jpg' : null, sigPath = it.sig ? 'signatures/' + it.id + '_' + stamp + '.png' : null;
      if (it.action === 'images') {
        if (i === undefined) throw new Error(it.id + ' is no longer in data.json.');
        if (photoPath) { removed.push(list[i].photo); list[i].photo = photoPath; list[i].photoV = stamp; }
        if (sigPath) { removed.push(list[i].signature); list[i].signature = sigPath; list[i].signatureV = stamp; }
        return;
      }
      if (i !== undefined) {
        if (mode !== 'update') return; // record was added meanwhile: keep it
        var cur = list[i], src = it.rec;
        Object.keys(src).forEach(function (k) { if (src[k] !== '' && src[k] != null) cur[k] = src[k]; });
        if (photoPath) { removed.push(cur.photo); cur.photo = photoPath; cur.photoV = stamp; }
        if (sigPath) { removed.push(cur.signature); cur.signature = sigPath; cur.signatureV = stamp; }
      } else {
        var rec = it.rec;
        rec.status = rec.status || 'Active';
        if (rec.displayOrder == null) { maxOrd += 1; rec.displayOrder = maxOrd; }
        else if (rec.displayOrder > maxOrd) maxOrd = rec.displayOrder;
        rec.photo = photoPath || ''; rec.signature = sigPath || ''; rec.photoV = photoPath ? stamp : ''; rec.signatureV = sigPath ? stamp : '';
        list.push(rec); idx[it.id] = list.length - 1;
      }
    });
    return list;
  }

  $('bulkRun').addEventListener('click', function () {
    var plan = BI.plan; if (!plan) return;
    var todo = plan.items.filter(function (it) { return it.action === 'new' || it.action === 'update' || it.action === 'images'; });
    if (!todo.length) { toast('Nothing to import.', 'err'); return; }
    var c = { 'new': 0, update: 0, images: 0 };
    todo.forEach(function (it) { c[it.action]++; });
    confirmBox('Import ' + todo.length + ' change(s)?',
      'New: ' + c['new'] + '. Updated: ' + c.update + '. Photo/signature only: ' + c.images + '. Rows with errors are skipped. Everything is saved in one Git commit.', 'Import')
      .then(function (ok) { if (ok) return doBulk(plan, todo); });
  });

  function doBulk(plan, todo) {
    var stamp = Math.floor(Date.now() / 1000);
    busy(true, 'Preparing images…');
    var imgs = [];
    todo.forEach(function (it) {
      if (it.photo) imgs.push({ id: it.id, kind: 'photo', file: it.photo });
      if (it.sig) imgs.push({ id: it.id, kind: 'sig', file: it.sig });
    });
    var files = [];
    return imgs.reduce(function (p, job) {
      return p.then(function () {
        busy(true, 'Preparing image ' + (files.length + 1) + ' of ' + imgs.length + '…');
        var conv = job.kind === 'photo' ? normPhoto(job.file) : normSig(job.file);
        return conv.then(blobB64).then(function (b64) {
          files.push({ path: (job.kind === 'photo' ? 'photos/' + job.id + '_' + stamp + '.jpg' : 'signatures/' + job.id + '_' + stamp + '.png'), b64: b64 });
        });
      });
    }, Promise.resolve()).then(function () {
      busy(true, 'Saving to GitHub…');
      var msg = 'Bulk import: ' + todo.length + ' change(s)';
      return gitCommit(msg, files, function (list, removed) { return applyBulk(list, todo, plan.mode, stamp, removed); });
    }).then(function (list) {
      S.list = list; BI.plan = null; $('bulkRun').disabled = true; renderRows();
      $('bulkOut').innerHTML = ''; $('bulkOut').textContent = 'Done. Imported ' + todo.length + ' change(s). Data is now ' + list.length + ' employees.';
      toast('Bulk import saved (' + todo.length + ' change(s)).');
    }).catch(function (e) {
      toast('Import failed: ' + e.message + ' GitHub was not changed.', 'err');
    }).then(function () { busy(false); });
  }

  /* ---------- session ---------- */
  function connect() {
    S.owner = $('owner').value.trim(); S.repo = $('repo').value.trim(); S.token = $('token').value.trim();
    if (!S.owner || !S.repo || !S.token) { toast('Enter owner, repository and token.', 'err'); return; }
    busy(true, 'Connecting to GitHub…');
    gh(base()).then(function (r) {
      S.branch = r.default_branch;
      return readData();
    }).then(function (cur) {
      S.list = cur.list; localStorage.setItem(KEY, JSON.stringify({ owner: S.owner, repo: S.repo, token: S.token }));
      $('login').hidden = true; $('dash').hidden = false; $('hb').hidden = false; renderRows(); toast('Connected to ' + S.owner + '/' + S.repo + ' (' + S.branch + ').');
    }).catch(function (e) { toast(e.message, 'err'); }).then(function () { busy(false); });
  }
  $('connect').addEventListener('click', connect);
  $('token').addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(); });
  $('logout').addEventListener('click', function () {
    try { localStorage.removeItem(KEY); } catch (e) { }
    S.token = ''; $('token').value = ''; $('dash').hidden = true; $('hb').hidden = true; $('login').hidden = false; resetForm(); toast('Logged out. Saved credentials removed from this browser.');
  });
  window.addEventListener('beforeunload', function (e) { if (S.dirtyOrder) { e.preventDefault(); e.returnValue = ''; } });
  preview('f_photo', 'photoPrev', 'newPhoto'); preview('f_sig', 'sigPrev', 'newSig');

  try {
    var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && saved.token) { $('owner').value = saved.owner; $('repo').value = saved.repo; $('token').value = saved.token; connect(); }
  } catch (e) { }
})();
