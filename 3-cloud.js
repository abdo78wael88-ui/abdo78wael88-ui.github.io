/* EL ANKBOT - نسخة على النت.
   بترفع نسخة كاملة من بيانات المحل على ريبو خاص في حساب صاحب المحل، بعد كل بيع أو مصروف،
   وترجّعها من أي جهاز تاني. المفتاح بيتحفظ في المتصفح بس، ومش بيدخل جوه ملف النسخة. */
(function () {
  "use strict";
  if (window.__ankCloud) return;
  window.__ankCloud = 1;

  var CFG_KEY = "ank-cloud.v1";           /* مش تحت ankbot: عشان ميدخلش جوه ملف النسخة ولا يتمسح مع الرجوع */
  var DEFAULT_REPO = "abdo78wael88-ui/ankbot-backup";
  var FILE = "backup.json";
  var API = "https://api.github.com";
  var LOG_KEY = "ankbot:ank-log.v2";
  var FX_KEY = "ankbot:ank-monthly.v1";   /* المصاريف الثابتة */
  var SKIP_KEYS = { "ankbot:ank-snapshots.v1": 1, "ankbot:ank-pub-log.v1": 1 };
  var MIN_GAP = 90 * 1000;                /* أقل مسافة بين رفعتين */
  var DEBOUNCE = 8 * 1000;                /* بعد آخر تغيير */
  var DAILY = true;

  var busy = false;
  var timer = null;
  var lastTry = 0;
  var quietUntil = 0;
  var state = { kind: "idle" };
  var preview = null;

  /* ---------- helpers ---------- */
  function nowTs() { return Date.now(); }
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function stamp(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    return d.toLocaleDateString("en-CA") + " · " + two(d.getHours()) + ":" + two(d.getMinutes());
  }
  function dayStamp(ts) {
    var d = new Date(ts);
    return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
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
  var FX_WARN = "النسخة دي مفيهاش المصاريف الثابتة (إيجار وميه وكهربا) لأنها اتعملت قبل ما تتسجل. لو رجّعت النسخة دي، أرقام المصاريف الثابتة اللي كتبتها هتتمسح.";
  function fxAmounts(list) {
    if (!Array.isArray(list)) return false;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      var s = String(it.amt == null ? "" : it.amt).replace(/[^\d.\-]/g, "");
      if (!s) continue;
      var n = Number(s);
      if (isFinite(n) && n !== 0) return true;
    }
    return false;
  }
  function hasFixedCosts(data) {
    var raw = (data || {})[FX_KEY];
    if (raw == null) return false;
    var v = null;
    try { v = JSON.parse(raw); } catch (e) { return false; }
    if (Array.isArray(v)) return fxAmounts(v);
    if (!v || typeof v !== "object" || !v.months || typeof v.months !== "object") return false;
    var keys = Object.keys(v.months);
    for (var k = 0; k < keys.length; k++) {
      if (fxAmounts(v.months[keys[k]])) return true;
    }
    return false;
  }

  function rowsOf(data) {
    try {
      var a = JSON.parse((data || {})[LOG_KEY] || "[]");
      return Array.isArray(a) ? a.length : 0;
    } catch (e) { return 0; }
  }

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
  function repoName(c) { return (c && c.repo) || DEFAULT_REPO; }
  function newDevice() {
    return "d" + nowTs().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- github ---------- */
  function api(path, opts) {
    var c = readCfg();
    if (!c || !c.token) return Promise.reject({ code: "off" });
    var o = opts || {};
    var headers = {
      "Authorization": "Bearer " + c.token,
      "Accept": o.accept || "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (o.body) headers["Content-Type"] = "application/json";
    return fetch(API + path, {
      method: o.method || "GET",
      headers: headers,
      body: o.body ? JSON.stringify(o.body) : undefined,
      cache: "no-store"
    }).then(function (r) {
      return r.text().then(function (t) {
        if (!r.ok) throw { code: "http", status: r.status, text: t };
        if (o.raw) return t;
        try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
      });
    });
  }

  function getRemote(c) {
    var p = "/repos/" + repoName(c) + "/contents/" + FILE;
    return api(p).then(function (j) {
      if (!j) return null;
      var meta = { sha: j.sha, size: j.size, text: null };
      if (j.content && j.encoding === "base64") {
        meta.text = unb64(j.content);
        return meta;
      }
      return api(p, { accept: "application/vnd.github.raw", raw: true }).then(function (t) {
        meta.text = t;
        return meta;
      });
    }, function (e) {
      if (e && e.status === 404) return null;
      throw e;
    });
  }

  function putFile(c, path, text, sha, message) {
    var body = { message: message, content: b64(text) };
    if (sha) body.sha = sha;
    return api("/repos/" + repoName(c) + "/contents/" + path, { method: "PUT", body: body });
  }

  function errText(e) {
    if (!e) return "حصلت مشكلة ومش عارف سببها.";
    if (e.code === "off") return "النسخ على النت مقفول.";
    if (e.status === 401) return "المفتاح مش مقبول. كلمني وأنا أعملك واحد جديد.";
    if (e.status === 403) return "جيتهاب رافض الطلب دلوقتي. هجرب تاني بعدين.";
    if (e.status === 404) return "النسخة على النت مش موجودة. كلمني.";
    if (e.status === 409 || e.status === 422) return "في نسخة بتتحفظ في نفس اللحظة. هجرب تاني.";
    if (e.status) return "جيتهاب رجّع خطأ " + e.status + ". هجرب تاني.";
    return "النت واقف أو جيتهاب مش رادّ. هجرب لوحده.";
  }

  /* ---------- حماية: النسخة المحلية ما تكتبش فوق نسخة أحدث ----------
     المقارنة مش بالوقت (ساعة الجهاز بتتلخبط) ولا بعدد السطور بس:
     بنقارن حالة التايمرات نفسها. أي جهاز بدأ متأخر عندنا وبدري على النت،
     أو وقفة كانت متسجلة على النت ومش موجودة عندنا، معناها إن اللي عندنا أقدم. */
  function timersOfDoc(doc) {
    try {
      var d = (doc && doc.data) || {};
      var v = JSON.parse(d["ankbot:ank-timers.v2"] || "{}");
      return (v && typeof v === "object") ? v : {};
    } catch (e) { return {}; }
  }
  function regressedTimers(localT, remoteT) {
    var out = [];
    Object.keys(remoteT || {}).forEach(function (dev) {
      var r = remoteT[dev], l = (localT || {})[dev];
      if (!r || typeof r !== "object" || !l || typeof l !== "object") return;  /* مش موجود عندنا = مسح مقصود */
      var rs = Number(r.start) || 0, ls = Number(l.start) || 0;
      if (!rs || !ls) return;
      if (ls < rs) { out.push({ dev: dev, kind: "start" }); return; }
      if (ls === rs && r.stop !== undefined && l.stop === undefined) out.push({ dev: dev, kind: "stop" });
    });
    return out;
  }
  function staleReason(localDoc, remoteDoc, c) {
    if (!remoteDoc) return null;
    var reg = regressedTimers(timersOfDoc(localDoc), timersOfDoc(remoteDoc));
    if (reg.length) return { kind: "timers", devs: reg.map(function (x) { return x.dev; }) };
    var lRows = rowsOf((localDoc && localDoc.data) || {}), rRows = rowsOf((remoteDoc && remoteDoc.data) || {});
    if (lRows + 3 < rRows) return { kind: "rows", local: lRows, remote: rRows };
    var lSeq = Number((c && c.seq) || 0), rSeq = Number((remoteDoc && remoteDoc.seq) || 0);
    if (lSeq > 0 && rSeq > lSeq && remoteDoc.device === (c && c.device)) return { kind: "seq", local: lSeq, remote: rSeq };
    return null;
  }

  /* ---------- pushing ---------- */
  function buildText(c) {
    var a = window.__ankBackupApi;
    if (!a) return null;
    var b = a.build();
    if (!b || !b.data || !Object.keys(b.data).length) return null;
    return {
      text: JSON.stringify({
        app: b.app, kind: b.kind, version: b.version,
        exportedAt: b.exportedAt, exportedAtLocal: b.exportedAtLocal,
        counts: b.counts, keys: b.keys,
        device: c.device, deviceAt: nowTs(), seq: Number(c.seq || 0) + 1,
        data: b.data
      }),
      at: nowTs(),
      rows: rowsOf(b.data)
    };
  }

  function pushNow() {
    var c = readCfg();
    if (!c || !c.token) { state = { kind: "off" }; render(); return; }
    if (busy) return;
    if (nowTs() < quietUntil) return;

    var built = buildText(c);
    if (!built) {
      state = { kind: "ok", at: c.lastOkAt || 0, note: "مفيش بيانات لسه تتحفظ على النت." };
      render();
      return;
    }

    busy = true;
    lastTry = nowTs();
    state = { kind: "busy" };
    render();

    getRemote(c).then(function (remote) {
      if (remote && remote.text) {
        var r = null;
        try { r = JSON.parse(remote.text); } catch (e) { r = null; }
        var rRows = r ? rowsOf(r.data) : 0;
        if (r && rRows > 0 && built.rows === 0) {
          busy = false;
          state = { kind: "blank", at: r.exportedAt ? Date.parse(r.exportedAt) : 0, rows: rRows };
          render();
          return;
        }
        if (r && r.device && r.device !== c.device && rRows > built.rows) {
          busy = false;
          state = { kind: "other", at: r.exportedAt ? Date.parse(r.exportedAt) : 0, rows: rRows };
          render();
          return;
        }
        var localDoc = null;
        try { localDoc = JSON.parse(built.text); } catch (e) { localDoc = null; }
        var why = (Number(c.allowStaleUntil || 0) > nowTs()) ? null : staleReason(localDoc, r, c);
        if (why) {
          busy = false;
          state = { kind: "stale", why: why, at: r.exportedAt ? Date.parse(r.exportedAt) : 0, rows: rRows };
          patchCfg(function (x) { x.lastStaleAt = nowTs(); });
          render();
          return;
        }
      }
      var msg = "نسخة تلقائية · " + stamp(built.at);
      return putFile(c, FILE, built.text, remote ? remote.sha : null, msg).then(function () {
        var cc = patchCfg(function (x) { x.lastOkAt = nowTs(); x.lastErr = ""; x.seq = Number(x.seq || 0) + 1; delete x.allowStaleUntil; });
        busy = false;
        state = { kind: "ok", at: cc.lastOkAt };
        render();
        return saveDaily(cc, built.text);
      });
    }).catch(function (e) {
      busy = false;
      patchCfg(function (x) { x.lastErr = errText(e); x.lastTryAt = nowTs(); });
      state = { kind: "err", text: errText(e) };
      render();
    });
  }

  function saveDaily(c, text) {
    if (!DAILY) return;
    var day = dayStamp(nowTs());
    if (c.daily === day) return;
    var path = "days/" + day + ".json";
    api("/repos/" + repoName(c) + "/contents/" + path).then(function (j) {
      if (j) { patchCfg(function (x) { x.daily = day; }); return; }
      return putFile(c, path, text, null, "نسخة يوم " + day).then(function () {
        patchCfg(function (x) { x.daily = day; });
      });
    }).catch(function () { /* النسخة الأساسية اتحفظت، اليومية مش مشكلة */ });
  }

  function schedulePush(delay) {
    var gap = delay;
    if (gap == null) {
      var since = nowTs() - lastTry;
      gap = since >= MIN_GAP ? DEBOUNCE : Math.max(DEBOUNCE, MIN_GAP - since);
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () {
      timer = null;
      pushNow();
    }, gap);
  }

  /* ---------- restore ---------- */
  function restoreFromCloud() {
    var c = readCfg();
    if (!c || !c.token) { state = { kind: "off" }; render(); return; }
    state = { kind: "busy", text: "بجيب النسخة من النت..." };
    render();
    getRemote(c).then(function (remote) {
      if (!remote || !remote.text) {
        state = { kind: "ok", at: c.lastOkAt || 0, note: "مفيش نسخة على النت لسه." };
        render();
        return;
      }
      var p = window.__ankBackupApi.parse(remote.text);
      if (p && p.error) {
        state = { kind: "err", text: p.error };
        render();
        return;
      }
      preview = { data: p.data, counts: p.counts, at: p.exportedAt, size: p.size };
      state = { kind: "preview" };
      render();
    }).catch(function (e) {
      state = { kind: "err", text: errText(e) };
      render();
    });
  }

  function doRestore() {
    if (!preview) return;
    quietUntil = nowTs() + 20000;
    patchCfg(function (x) { x.allowStaleUntil = nowTs() + 10 * 60 * 1000; });
    var ok = window.__ankBackupApi.apply(preview.data);
    if (ok) {
      state = { kind: "ok", at: 0, note: "تم الرجوع للنسخة. الصفحة هتعيد التحميل." };
      render();
      setTimeout(function () { location.reload(); }, 600);
    } else {
      state = { kind: "err", text: "النسخة دي مفيهاش بيانات." };
      render();
    }
  }

  /* ---------- the box inside the backup screen ---------- */
  function card(label, value) {
    return '<div class="ank-stat"><span>' + esc(label) + "</span><b>" + esc(value) + "</b></div>";
  }

  function statusLine() {
    var c = readCfg();
    if (!c || !c.token) return "";
    if (state.kind === "busy") return '<p class="ank-note" style="margin-top:0">بيحفظ على النت...</p>';
    if (state.kind === "err") {
      return '<p class="ank-note" style="margin-top:0;color:#ff3d71">' + esc(state.text) + "</p>";
    }
    if (state.kind === "blank") {
      var bAt = state.at ? " · " + esc(stamp(state.at)) : "";
      return '<p class="ank-note" style="margin-top:0;color:#ffb300">الجهاز ده مفيهوش بيانات، وفي نسخة على النت فيها ' +
        state.rows + " سطر" + bAt + '. مش هكتب فوقها. اضغط «رجّع من النت» لو عايز ترجّعها.</p>';
    }
    if (state.kind === "stale") {
      var w = state.why || {};
      var devTxt = (w.kind === "timers" && w.devs && w.devs.length) ? (" (أجهزة " + w.devs.join(" و ") + ")") : "";
      return '<p class="ank-note" style="margin-top:0;color:#ff3d71">النسخة اللي على جهازك أقدم من اللي على النت' +
        devTxt + '، فمش هرفعها عشان ما أضيعش شغل أحدث. النسخة اللي على النت من ' +
        (state.at ? esc(stamp(state.at)) : "وقت مش معروف") + " · " + state.rows +
        ' سطر. لو عايز ترجع للنسخة اللي على النت اضغط «رجّع من النت»، ولو مش فاهم حاجة كلمني.</p>';
    }
    if (state.kind === "other") {
      return '<p class="ank-note" style="margin-top:0;color:#ffb300">في نسخة أحدث من جهاز تاني على النت (' +
        esc(stamp(state.at)) + " · " + state.rows + ' سطر). مش هكتب فوقها. اضغط «رجّع من النت» لو عايز ترجّعها.</p>';
    }
    var at = (state.kind === "ok" && state.at) ? state.at : c.lastOkAt;
    var h = '<p class="ank-note" style="margin-top:0;color:#00e676">النسخ على النت شغال ✓' +
      (at ? " · آخر نسخة: " + esc(stamp(at)) : "") + "</p>";
    if (c.lastErr && state.kind !== "ok") h += '<p class="ank-note" style="color:#ff3d71">' + esc(c.lastErr) + "</p>";
    if (state.note) h += '<p class="ank-note">' + esc(state.note) + "</p>";
    return h;
  }

  function previewHTML() {
    if (!preview) return "";
    var cur = window.__ankBackupApi.summary();
    var p = preview.counts || {};
    var h = '<div class="ank-tab" style="margin-top:10px">';
    h += '<div class="ank-tl"><span><strong>النسخة اللي على النت من ' + esc(preview.at || "غير معروف") + "</strong>" +
      "<br><small style=\"color:#8fa6c0\">" + Math.max(1, Math.round((preview.size || 0) / 1024)) + " كيلو</small></span></div>";
    h += '<div class="ank-tl"><span>سطور في السجل</span><b>' + (p.log || 0) +
      ' <small style="color:#8fa6c0">(عندك ' + (cur.log || 0) + ")</small></b></div>";
    h += '<div class="ank-tl"><span>مبيعات مسجلة</span><b>' + (p.sales || 0) + " ج</b></div>";
    h += '<div class="ank-tl"><span>مصروفات</span><b>' + (p.expenses || 0) + "</b></div>";
    h += "</div>";
    h += '<div class="ank-warn" style="margin-top:10px">لو رجّعت النسخة دي، كل البيانات اللي عندك دلوقتي هتتبدل باللي في النسخة. هعمل نسخة من الوضع الحالي الأول، فتقدر ترجع فيها.</div>';
    if (!hasFixedCosts(preview.data)) h += '<div class="ank-warn" style="margin-top:10px">' + esc(FX_WARN) + "</div>";
    h += '<div class="ank-bar" style="margin-top:12px">' +
      '<button type="button" class="ank-btn" data-ank-cloud="restore-do">رجّع النسخة دي</button>' +
      '<button type="button" class="ank-btn off" data-ank-cloud="restore-cancel">إلغاء</button></div>';
    return h;
  }

  function boxHTML() {
    var c = readCfg();
    var h = "";
    if (!c || !c.token) {
      h += '<p class="ank-note" style="margin-top:0">لو شغّلتها، الصفحة بترفع نسخة من شغل المحل على النت لوحدها بعد كل بيع، وتقدر ترجّعها من أي جهاز تاني لو الكمبيوتر باظ.</p>';
      h += '<p class="ank-note">الصق الكود اللي جالك على واتساب:</p>';
      h += '<input id="ank-cloud-token" type="text" inputmode="text" autocomplete="off" spellcheck="false" dir="ltr" ' +
        'style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;border:1.5px solid #1e3a5f;background:#0a1420;color:#e6f0ff;font-size:13px" placeholder="github_pat_...">';
      h += '<div class="ank-bar" style="margin-top:10px">' +
        '<button type="button" class="ank-btn" data-ank-cloud="save-token">شغّل النسخ على النت</button></div>';
      if (state.kind === "err") h += '<p class="ank-note" style="color:#ff3d71">' + esc(state.text) + "</p>";
      return h;
    }

    h += statusLine();
    h += '<div class="ank-bar" style="margin-top:8px">' +
      '<button type="button" class="ank-btn off" data-ank-cloud="now">احفظ دلوقتي</button>' +
      '<button type="button" class="ank-btn off" data-ank-cloud="restore">رجّع من النت</button></div>';
    if (state.kind === "preview") h += previewHTML();
    h += '<p class="ank-note" style="margin-top:10px">النسخ بتحصل من الجهاز ده بس. لو فتحت اللوحة على جهاز تاني، استخدم «رجّع من النت» بس ومتشغّلش النسخ عليه.</p>';
    h += '<div class="ank-bar" style="margin-top:6px"><button type="button" class="ank-btn off" data-ank-cloud="off" style="background:#3a1220;border:1.5px solid #ff3d71;color:#ffd0dd">اقفل النسخ على النت</button></div>';
    return h;
  }

  function ensureBox() {
    var overlay = document.getElementById("ank-backup");
    if (!overlay) return null;
    var el = document.getElementById("ank-cloud-box");
    if (el) return el;
    var wrap = overlay.querySelector(".ank-wrap");
    if (!wrap) return null;
    var head = document.createElement("h3");
    head.className = "ank-h3";
    head.id = "ank-cloud-h3";
    head.textContent = "نسخة على النت";
    var box = document.createElement("div");
    box.className = "ank-tab";
    box.id = "ank-cloud-box";
    var anchor = document.getElementById("ank-bk-msg");
    if (anchor && anchor.parentNode === wrap) {
      wrap.insertBefore(head, anchor);
      wrap.insertBefore(box, anchor);
    } else {
      wrap.appendChild(head);
      wrap.appendChild(box);
    }
    return box;
  }

  function box() { return document.getElementById("ank-cloud-box"); }

  function render() {
    var el = box();
    if (!el) return;
    var html = boxHTML();
    if (el.getAttribute("data-rendered") === html) return;
    el.innerHTML = html;
    el.setAttribute("data-rendered", html);
  }

  function fill() {
    var el = ensureBox();
    if (!el) return;
    if (!el.getAttribute("data-rendered")) render();
  }

  /* ---------- actions ---------- */
  function cleanToken(raw) {
    var s = String(raw || "").trim();
    var i = s.indexOf("ank-cloud=");
    if (i >= 0) {
      s = s.slice(i + "ank-cloud=".length).split("&")[0].split("#")[0];
      try { s = decodeURIComponent(s); } catch (e) {}
    }
    var m = s.match(/github_pat_[A-Za-z0-9_]+/);
    if (m) s = m[0];
    return s.trim();
  }

  function enableToken(token) {
    token = cleanToken(token);
    if (!token) return false;
    var c = readCfg() || {};
    c.token = token;
    if (!c.repo) c.repo = DEFAULT_REPO;
    if (!c.device) c.device = newDevice();
    c.enabledAt = c.enabledAt || nowTs();
    writeCfg(c);
    state = { kind: "ok", at: c.lastOkAt || 0, note: "النسخ على النت اتفعّل ✓" };
    render();
    schedulePush(1500);
    return true;
  }

  function onClick(ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-cloud"))) t = t.parentNode;
    if (!t || t === document) return;
    var act = t.getAttribute("data-ank-cloud");
    if (!act) return;

    if (act === "paste") { ev.preventDefault(); state = { kind: "paste" }; render(); return; }
    if (act === "cancel-paste") { ev.preventDefault(); state = { kind: "idle" }; render(); return; }
    if (act === "save-token") {
      ev.preventDefault();
      var inp = document.getElementById("ank-cloud-token");
      var v = inp ? inp.value : "";
      if (!enableToken(v)) {
        state = { kind: "err", text: "الكود فاضي. الصقه الأول." };
        render();
      }
      return;
    }
    if (act === "now") { ev.preventDefault(); pushNow(); return; }
    if (act === "restore") { ev.preventDefault(); restoreFromCloud(); return; }
    if (act === "restore-cancel") { ev.preventDefault(); preview = null; state = { kind: "idle" }; render(); return; }
    if (act === "restore-do") {
      ev.preventDefault();
      if (t.getAttribute("data-armed") !== "1") {
        t.setAttribute("data-armed", "1");
        t.textContent = hasFixedCosts(preview.data) ? "متأكد؟ البيانات الحالية هتتبدل" : "متأكد؟ المصاريف الثابتة هتتمسح";
        return;
      }
      doRestore();
      return;
    }
    if (act === "off") {
      ev.preventDefault();
      if (t.getAttribute("data-armed") !== "1") {
        t.setAttribute("data-armed", "1");
        t.textContent = "متأكد؟ النسخ على النت هيقف";
        return;
      }
      var c = readCfg();
      if (c) { delete c.token; delete c.lastErr; writeCfg(c); }
      state = { kind: "idle" };
      render();
      return;
    }
  }

  /* ---------- the one-tap link ---------- */
  function readHash() {
    var h = String(location.hash || "");
    var i = h.indexOf("ank-cloud=");
    if (i < 0) return false;
    var rest = h.slice(i + "ank-cloud=".length);
    var token = rest.split("&")[0];
    var repo = null;
    var m = rest.match(/[?&]repo=([^&]+)/);
    if (m) repo = decodeURIComponent(m[1]);
    try { token = decodeURIComponent(token); } catch (e) {}
    if (!token) return false;
    var c = readCfg() || {};
    if (repo) c.repo = repo;
    if (!c.device) c.device = newDevice();
    writeCfg(c);
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    enableToken(token);
    return true;
  }

  /* ---------- wiring ---------- */
  function installHook() {
    try {
      var orig = Storage.prototype.setItem;
      if (orig.__ankCloudWrapped) return;
      var wrapped = function (key, val) {
        var r = orig.apply(this, arguments);
        try {
          if (typeof key === "string" && key.indexOf("ankbot:") === 0 && !SKIP_KEYS[key]) schedulePush();
        } catch (e) {}
        return r;
      };
      wrapped.__ankCloudWrapped = 1;
      Storage.prototype.setItem = wrapped;
    } catch (e) {}
  }

  document.addEventListener("click", onClick, true);

  var obs = null;
  try {
    obs = new MutationObserver(fill);
    obs.observe(document.body, { childList: true, subtree: true });
  } catch (e) {}
  setInterval(fill, 1500);

  installHook();
  if (readHash()) { /* اللينك شغّل النسخ */ }
  fill();

  window.__ankCloudGuard = { regressedTimers: regressedTimers, staleReason: staleReason, timersOfDoc: timersOfDoc };
  window.__ankCloudApi = {
    push: pushNow,
    restore: restoreFromCloud,
    config: readCfg,
    enable: enableToken,
    state: function () { return state; }
  };
})();
