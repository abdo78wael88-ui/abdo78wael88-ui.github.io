/* EL ANKBOT - تصفير المسجل.
   بيمسح كل سطور البيع المسجلة من اللوحة، ومن النسخة اللي على النت،
   وبيسيب الأجهزة والأسعار والمشروبات ومصاريف المحل زي ما هي.

   الطريقة: بيحط «علامة تصفير» (وقت التصفير) في المفتاح ank-reset.v1،
   وأي سطر بيعه اتسجل قبل الوقت ده بيتشال من أي قراءة للبيانات.
   يعني حتى لو جهاز تاني حاول يرفع السطور القديمة تاني بالزامن،
   مش هترجع تظهر في اللوحة ولا تتحسب.
   وملفات النت (state.json و backup.json) بتتكتب من غير السطور القديمة. */
(function () {
  "use strict";
  if (window.__ankReset) return;
  window.__ankReset = 1;

  var PFX = "ankbot:";
  var LOG = PFX + "ank-log.v2";          /* سطور البيع */
  var SNAP = PFX + "ank-snapshots.v1";   /* النسخ التلقائية (على الجهاز ده بس) */
  var WM = PFX + "ank-reset.v1";         /* علامة التصفير */
  var CFG_KEY = "ank-cloud.v1";          /* فيه المفتاح واسم الريبو */
  var API = "https://api.github.com";
  var DEFAULT_REPO = "abdo78wael88-ui/ankbot-backup";
  var STATE_FILE = "state.json";         /* بتاع المزامنة */
  var BACKUP_FILE = "backup.json";       /* بتاع النسخ على النت */

  var LAST_KEY = "ank-reset-last.v1";    /* نتيجة آخر تصفير على الجهاز ده (مش بتتزامن) */
  var busy = false;
  var last = null;                        /* نتيجة آخر تصفير على الجهاز ده */

  /* ---------- helpers ---------- */
  function nowTs() { return Date.now(); }
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function stamp(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    return d.toLocaleDateString("en-CA") + " · " + two(d.getHours()) + ":" + two(d.getMinutes());
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function b64(text) {
    var bytes = new TextEncoder().encode(text);
    var bin = "", chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  function unb64(s) {
    var bin = atob(String(s).replace(/\s+/g, ""));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function readCfg() {
    try {
      var v = JSON.parse(localStorage.getItem(CFG_KEY) || "null");
      return v && typeof v === "object" ? v : null;
    } catch (e) { return null; }
  }
  function repoName(c) { return (c && c.repo) || DEFAULT_REPO; }

  /* ---------- علامة التصفير + فلتر القراءة ---------- */
  function readWm() {
    try {
      var v = JSON.parse(localStorage.getItem(WM) || "null");
      var t = v && Number(v.ts);
      return (t && isFinite(t) && t > 0) ? t : 0;
    } catch (e) { return 0; }
  }
  var cRaw = null, cOut = null, cWm = 0;
  function filterRaw(raw) {
    var wm = readWm();
    if (!wm) return raw;
    if (raw === cRaw && wm === cWm) return cOut;
    var arr;
    try { arr = JSON.parse(raw); } catch (e) { return raw; }
    if (!Array.isArray(arr)) return raw;
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (it && typeof it.at === "number" && it.at < wm) continue;
      out.push(it);
    }
    var res = (out.length === arr.length) ? raw : JSON.stringify(out);
    cRaw = raw; cOut = res; cWm = wm;
    return res;
  }
  function installFilter() {
    try {
      var orig = Storage.prototype.getItem;
      if (orig.__ankResetWrapped) return;
      var wrapped = function (key) {
        var raw = orig.apply(this, arguments);
        if (raw != null && key === LOG) return filterRaw(raw);
        return raw;
      };
      wrapped.__ankResetWrapped = 1;
      Storage.prototype.getItem = wrapped;
    } catch (e) {}
  }

  /* ---------- github ---------- */
  function api(c, path, opts) {
    opts = opts || {};
    var headers = {
      "Authorization": "Bearer " + c.token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (opts.body) headers["Content-Type"] = "application/json";
    return fetch(API + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store"
    }).then(function (r) {
      return r.text().then(function (t) {
        if (r.status === 404) return { __missing: true };
        if (!r.ok) {
          var e = new Error("http " + r.status);
          e.status = r.status;
          throw e;
        }
        try { return t ? JSON.parse(t) : null; } catch (e2) { return null; }
      });
    });
  }
  function getFile(c, name) {
    return api(c, "/repos/" + repoName(c) + "/contents/" + name).then(function (j) {
      if (!j || j.__missing) return null;
      return { sha: j.sha, text: unb64(j.content || "") };
    });
  }
  function putFile(c, name, text, sha, message) {
    var body = { message: message, content: b64(text) };
    if (sha) body.sha = sha;
    return api(c, "/repos/" + repoName(c) + "/contents/" + name, { method: "PUT", body: body });
  }

  /* ---------- تصفير ملفات النت ---------- */
  function buildBackup(c) {
    var a = window.__ankBackupApi;
    if (!a || !a.build) return null;
    var b = a.build();
    if (!b || !b.data || !Object.keys(b.data).length) return null;
    return JSON.stringify({
      app: b.app, kind: b.kind, version: b.version,
      exportedAt: b.exportedAt, exportedAtLocal: b.exportedAtLocal,
      counts: b.counts, keys: b.keys,
      device: c.device, deviceAt: nowTs(),
      data: b.data
    });
  }
  function resetBackup(c, wm) {
    return getFile(c, BACKUP_FILE).then(function (f) {
      var text = buildBackup(c);
      if (!text) return "none";
      return putFile(c, BACKUP_FILE, text, f ? f.sha : null, "تصفير المسجل · " + stamp(wm))
        .then(function () { return "ok"; }, function (e) {
          if (e && (e.status === 409 || e.status === 422)) {
            return getFile(c, BACKUP_FILE).then(function (f2) {
              return putFile(c, BACKUP_FILE, text, f2 ? f2.sha : null, "تصفير المسجل · " + stamp(wm))
                .then(function () { return "ok"; }, function () { return "err"; });
            });
          }
          return "err";
        });
    });
  }
  function resetState(c, wm) {
    return getFile(c, STATE_FILE).then(function (f) {
      if (!f) return "none";
      var doc = null;
      try { doc = JSON.parse(f.text); } catch (e) { doc = null; }
      if (!doc || !doc.data) return "none";
      var data = {}, keys = Object.keys(doc.data);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        data[k] = (k === LOG) ? filterRaw(String(doc.data[k] || "[]")) : doc.data[k];
      }
      data[WM] = JSON.stringify({ ts: wm, at: wm });
      var atMap = doc.atMap || {};
      atMap[LOG] = nowTs();
      atMap[WM] = nowTs();
      var next = JSON.stringify({
        app: doc.app || "ankbot-sync", v: doc.v || 1,
        rev: (Number(doc.rev) || 0) + 1,
        at: nowTs(), device: doc.device || "",
        atMap: atMap, data: data
      });
      var put = function (sha) {
        return putFile(c, STATE_FILE, next, sha, "تصفير المسجل · " + stamp(wm))
          .then(function () { return "ok"; }, function (e) {
            if (e && (e.status === 409 || e.status === 422)) return "conflict";
            return "err";
          });
      };
      return put(f.sha).then(function (r) {
        if (r !== "conflict") return r;
        return getFile(c, STATE_FILE).then(function (f2) { return put(f2 ? f2.sha : null); });
      });
    });
  }

  /* ---------- التصفير نفسه ---------- */
  function readLast() {
    try {
      var v = JSON.parse(localStorage.getItem(LAST_KEY) || "null");
      return v && typeof v === "object" && v.at ? v : null;
    } catch (e) { return null; }
  }
  function writeLast(v) {
    try { localStorage.setItem(LAST_KEY, JSON.stringify(v)); } catch (e) {}
  }

  function doReset() {
    if (busy) return;
    busy = true;
    var wm = nowTs();
    last = { at: wm, sync: "working", backup: "working" };
    writeLast(last);
    render();

    /* ١) العلامة الأول، عشان أي قراءة بعد كده متشوفش السطور القديمة */
    try { localStorage.setItem(WM, JSON.stringify({ ts: wm, at: wm })); } catch (e) {}
    /* ٢) مسح سطور البيع فعليًا من التخزين */
    try {
      var raw = localStorage.getItem(LOG);
      if (raw != null && raw !== "[]") localStorage.setItem(LOG, raw);
    } catch (e) {}
    /* ٣) مسح النسخ التلقائية القديمة (فيها نفس المبيعات) */
    try { localStorage.setItem(SNAP, "[]"); } catch (e) {}

    /* ٤) ملفات النت */
    var c = readCfg();
    if (!c || !c.token) {
      last.sync = "nokey";
      last.backup = "nokey";
      writeLast(last);
      finish();
      return;
    }
    Promise.all([resetState(c, wm), resetBackup(c, wm)]).then(function (r) {
      last.sync = r[0];
      last.backup = r[1];
      writeLast(last);
      finish();
    }, function () {
      last.sync = "err";
      last.backup = "err";
      writeLast(last);
      finish();
    });
  }

  function finish() {
    /* المزامنة تكمل لوحدها لو شغالة، وبتشيل أي سطر قديم جاي من جهاز تاني */
    try {
      if (window.__ankSyncApi && window.__ankSyncApi.state) {
        var st = window.__ankSyncApi.state();
        if (st && st.kind && st.kind !== "off" && st.kind !== "nokey") window.__ankSyncApi.cycle();
      }
    } catch (e) {}
    busy = false;
    render();
    /* إعادة تحميل عشان اللوحة تقرا السجل الجديد من الأول */
    setTimeout(function () { try { location.reload(); } catch (e) {} }, 2200);
  }

  /* ---------- الصندوق ---------- */
  function rowsNow() {
    try {
      var a = JSON.parse(localStorage.getItem(LOG) || "[]");
      return Array.isArray(a) ? a.length : 0;
    } catch (e) { return 0; }
  }
  function resText(r, kind) {
    if (r === "ok") return kind === "sync" ? "ملف المزامنة على النت اتفضّى ✓" : "النسخة اللي على النت اتفضّت ✓";
    if (r === "none") return kind === "sync" ? "مفيش ملف مزامنة على النت (المزامنة مش مستخدمة)." : "مفيش نسخة على النت.";
    if (r === "conflict") return "النت كان مشغول شوية، هيكمّل لوحده.";
    if (r === "nokey") return "النسخ على النت مش متشغّل على الجهاز ده.";
    if (r === "working") return "بيمسح...";
    return "مش عارف يمسح على النت دلوقتي. جرّب تاني بعد شوية.";
  }
  function boxHTML() {
    var rec = last || readLast();
    var h = "";
    if (!rec) {
      h += '<p class="ank-note" style="margin-top:0">بيمسح كل سطور البيع المسجلة (اليوم واللي قبله) من اللوحة ومن النسخة اللي على النت. ' +
        'الأجهزة والأسعار والمشروبات والمصاريف مش هتتأثر.</p>';
      if (readWm()) h += '<p class="ank-note" style="color:#00e676">آخر تصفير: ' + esc(stamp(readWm())) + " · السجل فيه دلوقتي " + rowsNow() + " سطر.</p>";
      h += '<div class="ank-bar" style="margin-top:10px"><button type="button" class="ank-btn off" data-ank-reset="go" ' +
        'style="background:#3a1220;border:1.5px solid #ff3d71;color:#ffd0dd">صفّر المسجل</button></div>';
      return h;
    }
    if (rec.sync === "working") {
      h += '<p class="ank-note" style="margin-top:0;color:#ffb300">بيمسح المسجل... استنى ثانية.</p>';
      return h;
    }
    h += '<p class="ank-note" style="margin-top:0;color:#00e676">المسجل اتفضّى · ' + esc(stamp(rec.at)) + "</p>";
    h += '<p class="ank-note">سطور في السجل دلوقتي: ' + rowsNow() + "</p>";
    h += '<p class="ank-note">' + esc(resText(rec.backup, "backup")) + "</p>";
    h += '<p class="ank-note">' + esc(resText(rec.sync, "sync")) + "</p>";
    h += '<div class="ank-bar" style="margin-top:10px"><button type="button" class="ank-btn off" data-ank-reset="go" ' +
      'style="background:#3a1220;border:1.5px solid #ff3d71;color:#ffd0dd">صفّر تاني</button></div>';
    return h;
  }

  function ensureBox() {
    var overlay = document.getElementById("ank-backup");
    if (!overlay) return null;
    var el = document.getElementById("ank-reset-box");
    if (el) return el;
    var wrap = overlay.querySelector(".ank-wrap");
    if (!wrap) return null;
    var head = document.createElement("h3");
    head.className = "ank-h3";
    head.id = "ank-reset-h3";
    head.textContent = "تصفير المسجل";
    var b = document.createElement("div");
    b.className = "ank-tab";
    b.id = "ank-reset-box";
    var anchor = document.getElementById("ank-cloud-box");
    if (anchor && anchor.parentNode === wrap) {
      anchor.insertAdjacentElement("beforebegin", b);
      anchor.insertAdjacentElement("beforebegin", head);
    } else {
      var first = wrap.querySelector(".ank-h3");
      if (first && first.parentNode === wrap) {
        wrap.insertBefore(head, first);
        wrap.insertBefore(b, first);
      } else {
        wrap.appendChild(head);
        wrap.appendChild(b);
      }
    }
    return b;
  }

  function render() {
    var el = ensureBox();
    if (!el) return;
    var html = boxHTML();
    if (el.getAttribute("data-rendered") === html) return;
    el.innerHTML = html;
    el.setAttribute("data-rendered", html);
  }
  function fill() { if (ensureBox()) render(); }

  function onClick(ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-reset"))) t = t.parentNode;
    if (!t || t === document) return;
    if (t.getAttribute("data-ank-reset") !== "go") return;
    ev.preventDefault();
    if (t.getAttribute("data-armed") !== "1") {
      t.setAttribute("data-armed", "1");
      t.textContent = "متأكد؟ كل المبيعات المسجلة هتتمسح";
      return;
    }
    doReset();
  }

  /* ---------- التشغيل ---------- */
  installFilter();
  document.addEventListener("click", onClick, true);
  var obs = null;
  try {
    obs = new MutationObserver(fill);
    obs.observe(document.body, { childList: true, subtree: true });
  } catch (e) {}
  setInterval(fill, 1500);
  fill();

  window.__ankResetApi = {
    run: doReset,
    watermark: readWm,
    rows: rowsNow,
    last: function () { return last; }
  };
})();
