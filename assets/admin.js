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
    function attempt(n) {
      return readData().then(function (cur) {
        var next = fn(cur.list.slice());
        return writeData(next, cur.sha, message).then(function () { return next; });
      }).catch(function (e) { if (n < 1 && (e.status === 409 || e.status === 422)) return attempt(n + 1); throw e; });
    }
    return attempt(0);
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
      i.onload = function () { URL.revokeObjectURL(u); res(i); };
      i.onerror = function () { URL.revokeObjectURL(u); rej(new Error('“' + file.name + '” could not be decoded as an image in this browser.')); };
      i.src = u;
    });
  }
  function canvasBlob(c, type, q) { return new Promise(function (res) { c.toBlob(res, type, q); }); }
  function normPhoto(file) {
    return decode(file).then(function (img) {
      var side = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(1200, side);
      var c = document.createElement('canvas'); c.width = c.height = out;
      var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, out, out); x.imageSmoothingQuality = 'high';
      var sx = (img.naturalWidth - side) / 2, sy = 0; // keep head room: bias to top
      x.drawImage(img, sx, sy, side, side, 0, 0, out, out);
      var q = 0.92;
      return (function step() { return canvasBlob(c, 'image/jpeg', q).then(function (b) { if (b.size > 1000000 && q > 0.6) { q -= 0.08; return step(); } return b; }); })();
    });
  }
  function normSig(file) {
    return decode(file).then(function (img) {
      var k = Math.min(1, 1000 / img.naturalWidth), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      var x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
      return canvasBlob(c, 'image/png');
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
        '<td>' + '<img class="thumb" alt="Photo of ' + MIC.esc(e.name || e.id) + '" src="' + MIC.esc(e.photo ? MIC.assetSrc(e.photo) : 'logo.png') + '" onerror="this.src=\'logo.png\'"></td>' +
        '<td>' + (isFinite(parseFloat(e.displayOrder)) ? MIC.esc(e.displayOrder) : '—') + '</td>' +
        '<td><strong>' + MIC.esc(e.id) + '</strong></td><td>' + MIC.esc(e.name || '') + '</td><td>' + MIC.esc(e.designation || '') + '</td>' +
        '<td class="' + (MIC.isActive(e) ? 'st-a' : 'st-i') + '">' + (MIC.isActive(e) ? 'Active' : 'Inactive') + '</td>' +
        '<td class="act"><a class="btn" target="_blank" rel="noopener" href="' + MIC.esc('./?id=' + encodeURIComponent(e.id)) + '">Profile</a>' +
        '<a class="btn" target="_blank" rel="noopener" href="' + MIC.esc(MIC.cardUrl(e.id)) + '">ID Card</a>' +
        '<button type="button" data-a="edit">Edit</button><button type="button" class="d" data-a="del">Delete</button>' +
        '<button type="button" data-a="up" aria-label="Move up">↑</button><button type="button" data-a="down" aria-label="Move down">↓</button></td>';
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
    if (e.photo) { var i = new Image(); i.alt = 'Current photo'; i.src = MIC.assetSrc(e.photo); $('photoPrev').appendChild(i); }
    if (e.signature) { var j = new Image(); j.alt = 'Current signature'; j.src = MIC.assetSrc(e.signature); $('sigPrev').appendChild(j); }
    window.scrollTo({ top: 0, behavior: 'smooth' }); $('f_name').focus();
  }
  $('cancelEdit').addEventListener('click', resetForm);

  function saveEmp() {
    var id = MIC.normId($('f_id').value);
    if (!id) { toast('Employee ID is required.', 'err'); $('f_id').focus(); return; }
    if (!/^[A-Z0-9][A-Z0-9_\-]*$/.test(id)) { toast('Employee ID may only use letters, numbers, hyphen and underscore.', 'err'); return; }
    var editing = S.editing, photoF = S.newPhoto, sigF = S.newSig;
    busy(true, 'Saving to GitHub…');
    var photoPath, sigPath;
    readData().then(function (cur) {
      var existing = cur.list.filter(function (e) { return MIC.normId(e.id) === id; })[0];
      if (!editing && existing) throw new Error('Employee ID ' + id + ' already exists. Use Edit instead.');
      var prev = existing || {};
      photoPath = prev.photo || ''; sigPath = prev.signature || '';
      var jobs = [];
      if (photoF) { photoPath = 'photos/' + id + '.jpg'; jobs.push(normPhoto(photoF).then(blobB64).then(function (b) { return putFile(photoPath, b, 'Update photo for ' + id); })); }
      if (sigF) { sigPath = 'signatures/' + id + '.png'; jobs.push(normSig(sigF).then(blobB64).then(function (b) { return putFile(sigPath, b, 'Update signature for ' + id); })); }
      return Promise.all(jobs);
    }).then(function () {
      return mutate(function (list) {
        var i = list.findIndex(function (e) { return MIC.normId(e.id) === id; });
        if (!editing && i > -1) throw new Error('Employee ID ' + id + ' already exists.');
        var prev = i > -1 ? list[i] : {};
        var ord = parseFloat($('f_order').value);
        if (!isFinite(ord)) ord = isFinite(parseFloat(prev.displayOrder)) ? parseFloat(prev.displayOrder) : list.reduce(function (m, e) { return Math.max(m, parseFloat(e.displayOrder) || 0); }, 0) + 1;
        var rec = {
          id: id, name: $('f_name').value.trim(), designation: $('f_des').value.trim(), department: $('f_dep').value.trim(),
          bloodGroup: $('f_bg').value.trim(), validTill: $('f_valid').value.trim(), phone: $('f_phone').value.trim(), email: $('f_email').value.trim(),
          status: $('f_status').value, displayOrder: ord, photo: photoPath || '', signature: sigPath || ''
        };
        if (i > -1) list[i] = rec; else list.push(rec);
        return list;
      }, (editing ? 'Update employee ' : 'Add employee ') + id);
    }).then(function (list) {
      S.list = list; resetForm(); renderRows(); toast('Saved ' + id + '. Profile: ' + MIC.profileUrl(id));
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
