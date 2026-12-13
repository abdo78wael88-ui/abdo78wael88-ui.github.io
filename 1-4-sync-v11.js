/* EL ANKBOT - مزامنة بين الأجهزة.
   بتخلي الكمبيوتر والموبايل يشوفوا نفس بيانات المحل.
   الطريقة: ملف واحد في نفس الريبو الخاص (state.json) بيتقرا ويتدمج مع اللي على الجهاز.
   الدمج بيمشي على تلات نسخ: آخر نسخة متزامنة، اللي على الجهاز، واللي على النت.
   سطور البيع والمصروفات بتتجمع (مفيش سطر بيضيع)، والإعدادات اللي اتغيرت في جهاز واحد بتتكسب،
   ولو اتغيرت في الاتنين في نفس الوقت بتاخد الأحدث.
   المفتاح هو نفسه مفتاح النسخ الاحتياطي وبيتحفظ في المتصفح بس، ومش بيدخل جوه أي ملف. */
(function () {
  "use strict";
  if (window.__ankSync) return;
  window.__ankSync = 1;

  var CFG_KEY = "ank-cloud.v1";
  var FILE = "state.json";
  var API = "https://api.github.com";
  var PFX = "ankbot:";
  /* مفاتيح خاصة بالجهاز ده بس: مش بتتنقل ولا بتتدمج */
  var SKIP = {
    "ankbot:ank-snapshots.v1": 1,
    "ankbot:ank-pub-log.v1": 1,
    "ankbot:ank-status-mark.v1": 1,
    "ankbot:ank-order-seen.v1": 1,
    "ankbot:ank-order-pending.v1": 1
  };
  var POLL_VISIBLE = 1000;
  var POLL_HIDDEN = 45000;

  /* ---------- حماية التايمرات ----------
     جهاز شغّال على الجهاز ده عمره ما يتوقف ولا يتشال بسبب نسخة أقدم جاية من النت. */
  var K_TIMERS = "ankbot:ank-timers.v2";
  function protectTimers(merged, localVals) {
    var l = localVals && localVals[K_TIMERS];
    if (!l || typeof l !== "object" || Array.isArray(l)) return;
    var m = merged[K_TIMERS];
    if (!m || typeof m !== "object" || Array.isArray(m)) { merged[K_TIMERS] = l; return; }
    Object.keys(l).forEach(function (d) {
      var lt = l[d];
      if (!lt || typeof lt !== "object") return;
      if (lt.stop !== undefined) return;                 /* مش شغّال هنا: سيبه للدمج العادي */
      var mt = m[d];
      if (!mt || typeof mt !== "object") { m[d] = lt; return; }         /* اتشال من النت */
      if (mt.stop !== undefined) {
        /* وقفة جاية من جهاز تاني: بنقبلها بس لو حصلت بعد بداية الجلسة اللي شغالة هنا */
        if (Number(mt.stop) > Number(lt.start)) { m[d] = mt; return; }
        m[d] = lt; return;
      }
      /* الاتنين شغالين: اللي عندنا هو الصح، عشان الوقت ميتاكلش */
      m[d] = lt;
    });
  }

  var DEBOUNCE = 4000; function fixTimers(vals) { var m = vals && vals["ankbot:ank-timers.v2"]; if (!m || typeof m !== "object") return; Object.keys(m).forEach(function (d) { var t = m[d]; if (t && typeof t === "object" && t.stop != null && t.cd) { delete t.cd; } }); }

  var IDLE_MS = 4000, lastAct = nowTs(), rateLeft = -1, blockedUntil = 0, keyBad = false; function markAct() { lastAct = nowTs(); } ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"].forEach(function (ev) { document.addEventListener(ev, markAct, true); }); function editableEl(el) { if (!el) return false; var tg = (el.tagName || "").toUpperCase(); return tg === "INPUT" || tg === "TEXTAREA" || tg === "SELECT" || !!el.isContentEditable; } function hasOpenField() { if (editableEl(document.activeElement)) return true; var els = document.querySelectorAll("input,textarea,select"), i, e; for (i = 0; i < els.length; i++) { e = els[i]; if (!e.getClientRects().length) continue; if ((e.tagName || "").toUpperCase() === "SELECT") return true; if (e.isContentEditable) return true; if (String(e.value == null ? "" : e.value).trim()) return true; } return false; } function autoApply() { if (!pending || busy || applying || document.hidden) return; if (nowTs() - lastAct < IDLE_MS) return; if (hasOpenField()) return; applyPending(); } setInterval(autoApply, 1000);   var busy = false;
  var applying = false;
  var pending = null;      /* الحالة اللي مستنية تتطبق على الصفحة */
  var state = { kind: "idle" };
  var timer = null;
  var poll = null;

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
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function canon(v) {
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
    var ks = Object.keys(v).sort();
    return "{" + ks.map(function (k) { return JSON.stringify(k) + ":" + canon(v[k]); }).join(",") + "}";
  }
  function eq(a, b) { return canon(a) === canon(b); }

  /* ---------- config ---------- */
  function readCfg() {
    try {
      var v = JSON.parse(localStorage.getItem(CFG_KEY) || "null");
      return v && typeof v === "object" ? v : null;
    } catch (e) { return null; }
  }
  function writeCfg(c) {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); return true; }
    catch (e) { return false; }
  }
  function patchCfg(fn) {
    var c = readCfg() || {};
    fn(c);
    writeCfg(c);
    return c;
  }
  function syncCfg(c) {
    c = c || readCfg();
    if (!c) return null;
    if (!c.sync) c.sync = {};
    return c.sync;
  }
  function isOn() {
    var c = readCfg();
    return !!(c && c.token && c.sync && c.sync.on);
  }

  /* ---------- reading the app's data ---------- */
  function readRaw() {
    var out = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PFX) === 0 && !SKIP[k]) out[k] = localStorage.getItem(k);
      }
    } catch (e) {}
    return out;
  }
  function parseVal(raw) {
    try { return JSON.parse(raw); } catch (e) { return raw; }
  }
  function decode(raw) {
    var out = {};
    Object.keys(raw || {}).forEach(function (k) { out[k] = parseVal(raw[k]); });
    return out;
  }
  function encode(vals) { fixTimers(vals);
    var out = {};
    Object.keys(vals || {}).forEach(function (k) {
      if (vals[k] === undefined) return;
      out[k] = JSON.stringify(vals[k]);
    });
    return out;
  }
  function rowsOf(vals) {
    var a = vals["ankbot:ank-log.v2"];
    return Array.isArray(a) ? a.length : 0;
  }

  /* ---------- the three-way merge ---------- */
  function bag(list) {
    var m = {};
    (Array.isArray(list) ? list : []).forEach(function (it) {
      var f = canon(it);
      if (!m[f]) m[f] = { n: 0, item: it };
      m[f].n++;
    });
    return m;
  }
  /* سطور: تجميع بلا فقدان، والحذف بيتحسب لو الجهاز التاني ما لمسهوش */
  function mergeArr(a, l, r) {
    var A = bag(a), L = bag(l), R = bag(r);
    if (a === undefined || a === null) {
      /* مفيش أصل معروف (أول مزامنة على الجهاز): السطور اللي موجودة في الاتنين بتتحسب أصل */
      A = {};
      Object.keys(L).forEach(function (f) {
        if (R[f]) A[f] = { n: Math.min(L[f].n, R[f].n), item: L[f].item };
      });
    }
    var order = [];
    Object.keys(L).forEach(function (f) { order.push(f); });
    Object.keys(R).forEach(function (f) { if (!L[f]) order.push(f); });
    Object.keys(A).forEach(function (f) { if (!L[f] && !R[f]) order.push(f); });
    var out = [];
    order.forEach(function (f) {
      var na = A[f] ? A[f].n : 0, nl = L[f] ? L[f].n : 0, nr = R[f] ? R[f].n : 0;
      var n;
      if (na > 0 && (nl < na || nr < na)) n = Math.min(nl, nr);
      else n = Math.max(nl, nr);
      if (n < 0) n = 0;
      var item = (L[f] && L[f].item) || (R[f] && R[f].item) || (A[f] && A[f].item);
      for (var i = 0; i < n; i++) out.push(clone(item));
    });
    var allAt = out.length > 0;
    for (var j = 0; j < out.length; j++) {
      var it = out[j];
      if (!isObj(it) || typeof it.at !== "number") { allAt = false; break; }
    }
    if (allAt) out.sort(function (x, y) { return x.at - y.at; });
    return out;
  }
  function mergeObj(a, l, r, preferLocal) {
    a = isObj(a) ? a : {};
    l = isObj(l) ? l : {};
    r = isObj(r) ? r : {};
    var keys = {}, out = {};
    [a, l, r].forEach(function (o) {
      Object.keys(o).forEach(function (k) { keys[k] = 1; });
    });
    Object.keys(keys).forEach(function (k) {
      var v = mergeVal(a[k], l[k], r[k], preferLocal);
      if (v !== undefined) out[k] = v;
    });
    return out;
  }
  function mergeVal(a, l, r, preferLocal) {
    if (eq(l, r)) return clone(l);
    if (eq(a, l)) return clone(r);
    if (eq(a, r)) return clone(l);
    if (Array.isArray(l) && Array.isArray(r)) return mergeArr(a, l, r);
    if (isObj(l) && isObj(r)) return mergeObj(a, l, r, preferLocal);
    return clone(preferLocal ? l : r);
  }

  function mergeAll(baseVals, localVals, remoteVals, localAt, remoteAt) {
    var keys = {};
    [baseVals, localVals, remoteVals].forEach(function (o) {
      Object.keys(o).forEach(function (k) { keys[k] = 1; });
    });
    var vals = {}, at = {};
    Object.keys(keys).forEach(function (k) {
      var preferLocal = (Number((localAt || {})[k]) || 0) >= (Number((remoteAt || {})[k]) || 0);
      var v = mergeVal(baseVals[k], localVals[k], remoteVals[k], preferLocal);
      if (v !== undefined) vals[k] = v;
      at[k] = Math.max(Number((localAt || {})[k]) || 0, Number((remoteAt || {})[k]) || 0);
    });
    return { vals: vals, at: at };
  }

  /* ---------- github ---------- */
  function repoName(c) { return (c && c.repo) || "abdo78wael88-ui/ankbot-backup"; }
  function api(c, path, opts) {
    opts = opts || {};
    var init = {
      method: opts.method || "GET",
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + c.token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      }
    };
    if (opts.etag) init.headers["If-None-Match"] = opts.etag; if (opts.body) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    return fetch(API + path, init).then(function (r) {
      var rlh = r.headers.get("X-RateLimit-Remaining"); if (rlh !== null && rlh !== "") { var rl = Number(rlh); if (!isNaN(rl)) { rateLeft = rl; if (rl === 0) { var rs0 = Number(r.headers.get("X-RateLimit-Reset")); blockedUntil = nowTs() + (isNaN(rs0) || rs0 <= 0 ? 60000 : Math.max(5000, rs0 * 1000 - nowTs())); } } } if (r.status === 304) return { notModified: true, etag: r.headers.get("ETag") || "" }; return r.text().then(function (t) {
        if (r.status === 404) {
          var e = new Error("not found");
          e.status = 404;
          throw e;
        }
        if (!r.ok) {
          var e2 = new Error("http " + r.status); var remH = r.headers.get("X-RateLimit-Remaining"), remN = (remH === null || remH === "") ? null : Number(remH); e2.keyBad = (r.status === 401 || (r.status === 403 && remN !== null && remN > 0)); if (e2.keyBad) { markKeyBad(300000); } else if (r.status === 403 || r.status === 429) { e2.retryAfter = (function () { var ra = r.headers.get("Retry-After"), raMs = NaN; if (ra) { var raNum = Number(ra); if (!isNaN(raNum)) raMs = raNum * 1000; else { var raDate = Date.parse(ra); if (!isNaN(raDate)) raMs = raDate - nowTs(); } } if (isNaN(raMs) || raMs <= 0) { var rs = Number(r.headers.get("X-RateLimit-Reset")); if (!isNaN(rs) && rs > 0) raMs = Math.max(5000, rs * 1000 - nowTs()); } if (isNaN(raMs) || raMs <= 0) raMs = 45000; return Math.min(Math.max(raMs, 5000), 3600000); })(); if (e2.retryAfter) blockedUntil = nowTs() + e2.retryAfter; }
          e2.status = r.status;
          throw e2;
        }
        var j = t ? JSON.parse(t) : null; if (j && typeof j === "object") { j.etag = r.headers.get("ETag") || ""; } return j;
      });
    });
  }
  function getRemote(c, etag) {
    return api(c, "/repos/" + repoName(c) + "/contents/" + FILE, { etag: etag }).then(function (j) { if (j && j.notModified) return { notModified: true, etag: j.etag || etag || "" };
      var txt = unb64(j.content || "");
      var doc = null;
      try { doc = JSON.parse(txt); } catch (e) { doc = null; }
      if (!doc || typeof doc !== "object" || !doc.data) return null;
      return { sha: j.sha, rev: Number(doc.rev) || 0, at: doc.at || 0, device: doc.device || "", atMap: doc.atMap || {}, data: doc.data, etag: j.etag || etag || "" };
    }, function (e) {
      if (e && e.status === 404) return null;
      throw e;
    });
  }
  function putRemote(c, doc, sha) {
    var body = { message: "مزامنة · " + stamp(nowTs()), content: b64(JSON.stringify(doc)) };
    if (sha) body.sha = sha;
    return api(c, "/repos/" + repoName(c) + "/contents/" + FILE, { method: "PUT", body: body });
  }

  /* ---------- applying a merged state locally ---------- */
  function applyLocally(mergedRaw) {
    var bapi = window.__ankBackupApi;
    try { if (bapi && bapi.snapshotNow) bapi.snapshotNow(); } catch (e) {}
    applying = true;
    try {
      var local = readRaw();
      Object.keys(mergedRaw).forEach(function (k) {
        if (local[k] !== mergedRaw[k]) {
          try { localStorage.setItem(k, mergedRaw[k]); } catch (e) {}
        }
      });
      Object.keys(local).forEach(function (k) {
        if (!(k in mergedRaw)) {
          try { localStorage.removeItem(k); } catch (e) {}
        }
      });
    } finally {
      applying = false;
    }
  }

  function clearBlock() { var c0 = readCfg(); if (!blockedUntil && !(c0 && c0.sync && (c0.sync.retryAt || c0.sync.keyBad))) return; blockedUntil = 0; keyBad = false; patchCfg(function (x) { if (x.sync) { delete x.sync.retryAt; delete x.sync.lastErr; delete x.sync.keyBad; } }); } function markKeyBad(wait) { keyBad = true; blockedUntil = nowTs() + wait; patchCfg(function (x) { if (!x.sync) x.sync = {}; x.sync.retryAt = blockedUntil; x.sync.keyBad = 1; }); state = { kind: "badkey", until: blockedUntil }; render(); } /* ---------- one sync cycle ---------- */
  function cycle() {
    var c = readCfg();
    if (!c || !c.token) { state = { kind: "nokey" }; render(); return; }
    var sc = syncCfg(c);
    if (!sc || !sc.on) { state = { kind: "off" }; render(); return; }
    var until = blockedUntil || Number(sc.retryAt) || 0; if (nowTs() < until) { state = (keyBad || sc.keyBad) ? { kind: "badkey", until: until } : { kind: "wait", until: until }; render(); return; } if (busy || applying) return;
    if (pending) { render(); return; }   /* مستنيين ما يتطبقش فوق شغل قديم */

    busy = true;
    var localRaw = readRaw();
    var localVals = decode(localRaw);
    var localAt = sc.at || {};
    var baseRaw = sc.base || {};
    var baseVals = decode(baseRaw);

    var etag = eq(localRaw, baseRaw) ? sc.etag : ""; getRemote(c, etag).then(function (remote) {
      if (remote && remote.notModified) { busy = false; clearBlock(); patchCfg(function (x) { if (!x.sync) x.sync = {}; x.sync.lastPull = nowTs(); if (remote.etag) x.sync.etag = remote.etag; }); state = { kind: "on", at: nowTs() }; render(); return; } var remoteRaw = (remote && remote.data) || {};
      var remoteVals = decode(remoteRaw);
      var remoteAt = (remote && remote.atMap) || {};

      var mm = mergeAll(baseVals, localVals, remoteVals, localAt, remoteAt);
      protectTimers(mm.vals, localVals);
      var mergedVals = mm.vals;
      var mergedAt = mm.at;

      var mergedRaw = encode(mergedVals);
      var rev = (remote && remote.rev) || 0;
      var needPush = !eq(mergedRaw, remoteRaw) && Object.keys(mergedRaw).length > 0;
      var needApply = !eq(mergedRaw, localRaw);

      var after = function (newRev) {
        clearBlock(); var willWait = needApply && !document.hidden;
        patchCfg(function (x) {
          if (!x.sync) x.sync = {};
          /* لو التطبيق مستني ضغطة، الأساس بيفضل زي ما هو لحد ما يتطبق فعلاً */
          if (!willWait) x.sync.base = mergedRaw;
          x.sync.at = mergedAt;
          x.sync.rev = newRev;
          x.sync.lastPull = nowTs();
          if (!x.sync.onAt) x.sync.onAt = nowTs(); if (remote && remote.etag) x.sync.etag = remote.etag;
        });
        if (needApply) {
          if (document.hidden) {
            applyLocally(mergedRaw);
            busy = false;
            state = { kind: "on", at: nowTs() };
            render();
            try { location.reload(); } catch (e) {}
            return;
          }
          pending = { remote: remoteRaw, atMap: remoteAt, rev: rev };
          busy = false;
          state = { kind: "pending", at: nowTs(), rows: rowsOf(mergedVals) };
          render();
          return;
        }
        busy = false;
        state = { kind: "on", at: nowTs() };
        render();
      };

      if (!needPush) { after(rev); return; }
      var doc = {
        app: "ankbot-sync",
        v: 1,
        rev: rev + 1,
        at: nowTs(),
        device: c.device || "",
        atMap: mergedAt,
        data: mergedRaw
      };
      putRemote(c, doc, remote ? remote.sha : null).then(function () {
        after(rev + 1);
      }, function (e) {
        if (e && (e.status === 409 || e.status === 422)) { busy = false; return; }
        busy = false;
        if (!keyBad) state = { kind: "err", text: errText(e) };
        patchCfg(function (x) { if (!x.sync) x.sync = {}; x.sync.lastErr = errText(e); });
        render();
      });
    }).catch(function (e) {
      busy = false;
      if (!keyBad) state = { kind: "err", text: errText(e) };
      patchCfg(function (x) { if (!x.sync) x.sync = {}; x.sync.lastErr = errText(e); });
      render();
    });
  }

  function errText(e) {
    if (!e) return "حصلت مشكلة ومش عارف سببها.";
    if (e.status === 401) return "المفتاح مش مقبول. كلمني وأنا أعملك واحد جديد.";
    if (e.status === 403) return "جيتهاب رافض الطلب دلوقتي. هجرب تاني بعدين.";     if (e.status === 429) return "جيتهاب بيوقف الطلبات دلوقتي (حد الاستخدام). هجرب تاني لوحده.";
    if (e.status === 404) return "مش لاقي ملف المزامنة. كلمني.";
    if (e.status) return "جيتهاب رجّع خطأ " + e.status + ". هجرب تاني.";
    return "النت واقف أو جيتهاب مش رادّ. هجرب لوحده.";
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; cycle(); }, DEBOUNCE);
  }

  var lastCycle = 0;
  function loop() {
    if (poll) clearInterval(poll);
    poll = setInterval(function () {
      var gap = document.hidden ? POLL_HIDDEN : (rateLeft >= 0 && rateLeft < 1200 ? 5000 : POLL_VISIBLE);
      if (nowTs() - lastCycle < gap) return;
      lastCycle = nowTs();
      cycle();
    }, POLL_VISIBLE);
  }

  /* ---------- the box ---------- */
  function boxHTML() {
    var c = readCfg();
    var sc = c ? (c.sync || {}) : {};
    var h = "";
    if (!c || !c.token) {
      h += '<p class="ank-note" style="margin-top:0">المزامنة بتستخدم نفس كود النسخ الاحتياطي. شغّل «نسخة على النت» الأول من فوق.</p>';
      return h;
    }
    if (!sc.on) {
      h += '<p class="ank-note" style="margin-top:0">لو اللوحة عندك على الكمبيوتر والموبايل، شغّل المزامنة على الاتنين، وهتشوف نفس البيانات فيهم. اللي تسجله في أي جهاز بيوصل للتاني لوحده.</p>';
      h += '<div class="ank-bar" style="margin-top:10px"><button type="button" class="ank-btn" data-ank-sync="on">شغّل المزامنة</button></div>';
      if (state.kind === "err") h += '<p class="ank-note" style="color:#ff3d71">' + esc(state.text) + "</p>";
      return h;
    }
    if (state.kind === "pending") {
      h += '<p class="ank-note" style="margin-top:0;color:#ffb300">في بيانات جديدة من الجهاز التاني. اضغط «حدّث الصفحة» عشان تظهر.</p>';
      h += '<div class="ank-bar" style="margin-top:8px"><button type="button" class="ank-btn" data-ank-sync="apply">حدّث الصفحة</button></div>';
      return h;
    }
    if (state.kind === "wait" || state.kind === "badkey" || state.kind === "err") {
      if (state.kind === "badkey") { h += '<p class="ank-note" style="margin-top:0;color:#ff3d71">المفتاح مش مقبول، فالمزامنة واقفة. ابعتلي وأنا أعملك مفتاح جديد، وبعد ما تحطه اضغط «شغّل المزامنة» تاني.</p>'; } else if (state.kind === "wait") { var left = Math.max(1, Math.round(((state.until || 0) - nowTs()) / 1000)); h += '<p class="ank-note" style="margin-top:0;color:#ffb300">جيتهاب رفض الطلبات دلوقتي، فالمزامنة واقفة مؤقتًا. هترجع لوحدها بعد حوالي ' + left + ' ثانية، والبيانات اللي عندك زي ما هي.</p>'; } else h += '<p class="ank-note" style="margin-top:0;color:#ff3d71">' + esc(state.text) + "</p>";
    } else {
      h += '<p class="ank-note" style="margin-top:0;color:#00e676">المزامنة شغالة ✓' +
        (sc.lastPull ? " · آخر تحديث: " + esc(stamp(sc.lastPull)) : "") + "</p>";
    }
    h += '<p class="ank-note">اللي بتسجله هنا بيتبعت للجهاز التاني أول ما يكون على النت. لو الجهازين اتغيروا في نفس الوقت، سطور البيع والمصروفات بتتجمع كلها، والإعدادات بتاخد الأحدث.</p>';
    h += '<div class="ank-bar" style="margin-top:6px"><button type="button" class="ank-btn off" data-ank-sync="off" style="background:#3a1220;border:1.5px solid #ff3d71;color:#ffd0dd">اقفل المزامنة</button></div>';
    return h;
  }

  function ensureBox() {
    var overlay = document.getElementById("ank-backup");
    if (!overlay) return null;
    var el = document.getElementById("ank-sync-box");
    if (el) return el;
    var wrap = overlay.querySelector(".ank-wrap");
    if (!wrap) return null;
    var head = document.createElement("h3");
    head.className = "ank-h3";
    head.id = "ank-sync-h3";
    head.textContent = "مزامنة بين الأجهزة";
    var b = document.createElement("div");
    b.className = "ank-tab";
    b.id = "ank-sync-box";
    var cloud = document.getElementById("ank-cloud-box");
    if (cloud && cloud.parentNode === wrap) {
      cloud.insertAdjacentElement("afterend", b);
      cloud.insertAdjacentElement("afterend", head);
    } else {
      var anchor = document.getElementById("ank-bk-msg");
      if (anchor && anchor.parentNode === wrap) {
        wrap.insertBefore(head, anchor);
        wrap.insertBefore(b, anchor);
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

  function fill() {
    if (!ensureBox()) return;
    render();
  }

  /* ---------- actions ---------- */
  function turnOn() {
    var c = readCfg();
    if (!c || !c.token) { state = { kind: "nokey" }; render(); return false; }
    patchCfg(function (x) {
      if (!x.sync) x.sync = {};
      x.sync.on = 1; delete x.sync.retryAt; delete x.sync.keyBad; blockedUntil = 0; keyBad = false;
      x.sync.onAt = nowTs();
      if (!x.sync.base) x.sync.base = {};
      if (!x.sync.at) x.sync.at = {};
    });
    state = { kind: "on", at: nowTs() };
    render();
    setTimeout(cycle, 500);
    return true;
  }
  function turnOff() {
    patchCfg(function (x) {
      if (!x.sync) x.sync = {};
      x.sync.on = 0;
    });
    pending = null;
    state = { kind: "off" };
    render();
  }
  function applyPending() {
    if (!pending) return;
    var p = pending;
    pending = null;
    var c = readCfg() || {};
    var sc = (c.sync || {});
    var baseVals = decode(sc.base || {});
    var localVals = decode(readRaw());
    var remoteVals = decode(p.remote || {});
    var mm = mergeAll(baseVals, localVals, remoteVals, sc.at || {}, p.atMap || {});
    protectTimers(mm.vals, localVals);
    var mergedRaw = encode(mm.vals);
    applyLocally(mergedRaw);
    patchCfg(function (x) {
      if (!x.sync) x.sync = {};
      x.sync.base = mergedRaw;
      x.sync.at = mm.at;
      x.sync.rev = p.rev || x.sync.rev || 0;
      x.sync.lastPull = nowTs();
    });
    try { location.reload(); } catch (e) {}
  }

  function onClick(ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-sync"))) t = t.parentNode;
    if (!t || t === document) return;
    var act = t.getAttribute("data-ank-sync");
    if (!act) return;
    if (act === "on") { ev.preventDefault(); turnOn(); return; }
    if (act === "apply") { ev.preventDefault(); applyPending(); return; }
    if (act === "off") {
      ev.preventDefault();
      if (t.getAttribute("data-armed") !== "1") {
        t.setAttribute("data-armed", "1");
        t.textContent = "متأكد؟ المزامنة هتقف على الجهاز ده";
        return;
      }
      turnOff();
      return;
    }
  }

  /* ---------- wiring ---------- */
  function installHook() {
    try {
      var orig = Storage.prototype.setItem;
      if (orig.__ankSyncWrapped) return;
      var wrapped = function (key, val) {
        var r = orig.apply(this, arguments);
        try {
          if (!applying && typeof key === "string" && key.indexOf(PFX) === 0 && !SKIP[key]) {
            patchCfg(function (x) {
              if (!x.sync) x.sync = {};
              if (!x.sync.at) x.sync.at = {};
              x.sync.at[key] = nowTs();
            });
            if (isOn()) schedule();
          }
        } catch (e) {}
        return r;
      };
      wrapped.__ankSyncWrapped = 1;
      Storage.prototype.setItem = wrapped;
    } catch (e) {}
  }

  document.addEventListener("click", onClick, true);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (pending) applyPending();
      else if (isOn()) cycle();
    } else {
      loop();
      if (isOn()) cycle();
    }
  });

  var obs = null;
  try {
    obs = new MutationObserver(fill);
    obs.observe(document.body, { childList: true, subtree: true });
  } catch (e) {}
  setInterval(fill, 1500);

  installHook();
  loop();
  setTimeout(function () { if (isOn()) cycle(); }, 3000);
  fill();

  window.__ankSyncApi = {
    on: turnOn,
    off: turnOff,
    cycle: cycle,
    apply: applyPending,
    state: function () { return state; },
    pending: function () { return !!pending; },
    config: readCfg
  };
})();
