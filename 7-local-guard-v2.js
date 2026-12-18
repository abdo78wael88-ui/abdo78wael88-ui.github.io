/* EL ANKBOT - حارس الجهاز.
   وظيفته تلات حاجات:
   1) المزامنة بين الأجهزة والنسخ على النت اتشالوا خلاص: بيمسح مفتاح النسخ من المتصفح،
      ولو صفحة قديمة لسه محمّلة المزامنة أو النسخ بيمنعهم يشتغلوا ويشيل صناديقهم من الشاشة.
   2) لو اللوحة مفتوحة في أكتر من نافذة على نفس الجهاز، بيحذّره: نافذة قديمة ممكن
      تكتب حالة أجهزة قديمة فوق الحالة الجديدة.
   3) بيسيب كل حاجة تانية زي ما هي: البيانات على الجهاز ده بس، والنسخ على النت شغال. */
(function () {
  "use strict";
  try { window.__ankSync = 1; } catch (e) {}          /* أي نسخة قديمة من 4-sync تخرج فورًا */
  try { window.__ankCloud = 1; } catch (e) {}         /* وأي نسخة قديمة من 3-cloud كمان */

  var CFG = "ank-cloud.v1";              /* كان فيه مفتاح النسخ على النت: بيتشال خلاص */
  var LIVE = "ank-panel-live.v1";

  /* ---------- 1) شيل المزامنة ---------- */
  function stripSync() {
    try {
      if (localStorage.getItem(CFG) !== null) localStorage.removeItem(CFG);
    } catch (e) {}
  }
  function removeSyncBox() {
    try {
      var ids = ["ank-sync-box", "ank-sync-h3", "ank-cloud-box", "ank-cloud-h3", "ank-cloud-token"];
      for (var i = 0; i < ids.length; i++) {
        var el = document.getElementById(ids[i]);
        if (el && el.parentNode) el.parentNode.removeChild(el);
      }
    } catch (e) {}
  }
  stripSync();
  removeSyncBox();
  setInterval(function () { stripSync(); removeSyncBox(); }, 4000);

  /* ---------- 2) أكتر من نافذة مفتوحة ---------- */
  var myId = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  var bar = null;
  function readLive() {
    try { return JSON.parse(localStorage.getItem(LIVE) || "null"); } catch (e) { return null; }
  }
  function beat() {
    try {
      var cur = readLive();
      var now = Date.now();
      if (cur && cur.id && cur.id !== myId && now - Number(cur.ts || 0) < 14000) {
        /* نافذة تانية لسه عايشة: ماناخدش المفتاح منها */
        show("اللوحة مفتوحة في نافذة تانية على الجهاز ده. اقفل الزيادة، لأن النافذة القديمة ممكن تكتب أجهزة بحالتها القديمة.");
        return;
      }
      localStorage.setItem(LIVE, JSON.stringify({ id: myId, ts: now }));
      hide();
    } catch (e) {}
  }
  function show(text) {
    try {
      if (!bar) {
        bar = document.createElement("div");
        bar.id = "ank-one-window";
        bar.setAttribute("dir", "rtl");
        bar.style.cssText = "position:fixed;top:0;right:0;left:0;z-index:99999;background:#7a1020;color:#fff;" +
          "font:14px/1.6 system-ui,-apple-system,Segoe UI,Arial;padding:10px 14px;text-align:center;" +
          "box-shadow:0 2px 10px rgba(0,0,0,.4)";
        document.body.appendChild(bar);
      }
      if (bar.textContent !== text) bar.textContent = "⚠️ " + text;
    } catch (e) {}
  }
  function hide() {
    try { if (bar && bar.parentNode) { bar.parentNode.removeChild(bar); bar = null; } } catch (e) {}
  }
  window.addEventListener("pagehide", function () {
    try { var c = readLive(); if (c && c.id === myId) localStorage.removeItem(LIVE); } catch (e) {}
  });
  beat();
  setInterval(beat, 5000);
  setInterval(removeSyncBox, 1500);
})();


/* EL ANKBOT - مراقب التايمرات.
   بيقرا بيانات اللوحة اللي على الجهاز (ankbot:ank-timers.v2 و ankbot:ank-log.v2)
   وبيشتغل جانبيًا: مابيغيّرش أي بيانات ولا أي حساب فواتير، بيسجّل وبيحذّر بس.

   1) شريط أحمر تحت اسم EL ANKBOT بيظهر لو حصل تغيير غير طبيعي:
      - جهاز كان شغال واختفى من غير فاتورة.
      - وقت بداية جهاز رجع لورا (نسخة قديمة كتبت فوق الأحدث).
      - جهاز رجع شغال بعد ما كان واقف، أو ظهر بتايمر قديم.
      - جهاز اتوقف ومجتش فاتورته خلال ١٠ دقايق.
      الإيقاف بضغطة صاحب المحل وانتهاء الوقت الطبيعي مش بيطلّعوا تحذير.

   2) زرار «آخر العمليات» جنب «نسخة احتياطية» بيفتح سجل آخر ٣٠ عملية
      (بدأ / وقف / خلص الوقت / فاتورة / نقل / اتحذف / تحذير).

   السجل والعلامة محفوظين في ankbot:ank-watch.v1 مع باقي بيانات اللوحة،
   فبيفضلوا بعد إعادة فتح الصفحة وبيدخلوا في النسخة الاحتياطية. */
(function () {
  "use strict";
  if (window.__ankWatch) return;
  window.__ankWatch = 1;

  var PFX = "ankbot:";
  var K_TIMERS = PFX + "ank-timers.v2";
  var K_LOG = PFX + "ank-log.v2";
  var K_WATCH = PFX + "ank-watch.v1";

  var MAX_OPS = 30;
  var TICK = 1000;
  var BACK_TOL = 5000;                 /* فرق ثواني مسموح قبل ما نقول الوقت رجع لورا */
  var STOP_GRACE = 10 * 60 * 1000;     /* مهلة الفاتورة بعد الإيقاف */
  var OLD_START = 2 * 60 * 1000;       /* تايمر ظهر وبدأه أقدم من كده = قديم */
  var BULK_WINDOW = 700;               /* كتابة كذا مفتاح مرة واحدة = استرجاع نسخة */
  var BULK_KEYS = 4;

  var S = null;
  var barEl = null;
  var overlayEl = null;
  var writes = [];                     /* لمراقبة الكتابة الجماعية (استرجاع نسخة) */

  /* ---------- قراءة ---------- */
  function readJSON(k, d) {
    try {
      var raw = localStorage.getItem(k);
      if (raw == null) return d;
      var v = JSON.parse(raw);
      return v == null ? d : v;
    } catch (e) { return d; }
  }
  function readTimers() {
    var v = readJSON(K_TIMERS, {});
    return (v && typeof v === "object" && !Array.isArray(v)) ? v : {};
  }
  function readBills() {
    var v = readJSON(K_LOG, []);
    return Array.isArray(v) ? v : [];
  }
  function loadState() {
    var v = readJSON(K_WATCH, null);
    if (!v || typeof v !== "object") return null;
    if (!v.seen || typeof v.seen !== "object") v.seen = {};
    if (!Array.isArray(v.ops)) v.ops = [];
    if (!v.pend || typeof v.pend !== "object") v.pend = {};
    if (typeof v.billAt !== "number") v.billAt = 0;
    if (typeof v.dismissed !== "number") v.dismissed = 0;
    return v;
  }
  function save() {
    try { localStorage.setItem(K_WATCH, JSON.stringify(S)); } catch (e) {}
  }

  /* ---------- أدوات ---------- */
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function hhmm(ts) {
    if (!ts) return "";
    var d = new Date(Number(ts));
    return two(d.getHours()) + ":" + two(d.getMinutes());
  }
  function dayHhmm(ts) {
    var d = new Date(Number(ts)), n = new Date();
    var same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
    return (same ? "" : two(d.getDate()) + "/" + two(d.getMonth() + 1) + " ") + hhmm(ts);
  }
  function devName(d) { return "جهاز " + d; }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  function snapOf(entry) {
    if (!entry || typeof entry !== "object") return null;
    return {
      start: num(entry.start),
      stop: entry.stop === undefined || entry.stop === null ? null : num(entry.stop),
      cdEnd: entry.cd ? num(entry.cd.end) : 0
    };
  }
  function isRunning(s, now) {
    if (!s) return false;
    if (s.stop !== null) return false;
    if (s.cdEnd && s.cdEnd <= now + 2000) return false;   /* العدّاد خلص: مش شغال */
    return s.start > 0;
  }

  /* ---------- السجل ---------- */
  function addOp(kind, dev, val) {
    var op = { t: Date.now(), k: kind, d: String(dev || "") };
    if (val !== undefined && val !== null) op.v = val;
    S.ops.push(op);
    if (S.ops.length > MAX_OPS) S.ops = S.ops.slice(S.ops.length - MAX_OPS);
    if (overlayEl) renderOverlay();
  }

  /* ---------- التحذير ---------- */
  function warn(text, dev) {
    var t = Date.now();
    S.warn = S.warn || { t: 0, items: [] };
    S.warn.t = t;
    S.warn.items.push({ t: t, d: String(dev || ""), text: text });
    if (S.warn.items.length > 6) S.warn.items = S.warn.items.slice(-6);
    addOp("warn", dev, text);
    paintBar();
  }
  function activeWarnings() {
    if (!S.warn || !Array.isArray(S.warn.items)) return [];
    return S.warn.items.filter(function (w) { return w.t > (S.dismissed || 0); });
  }

  /* ---------- الشريط الأحمر ---------- */
  function paintBar() {
    var items = activeWarnings();
    var host = document.querySelector("header.ank-head") || document.querySelector(".ank-wrap") || document.body;
    if (!items.length) {
      if (barEl && barEl.parentNode) barEl.parentNode.removeChild(barEl);
      barEl = null;
      return;
    }
    if (!barEl) {
      barEl = document.createElement("div");
      barEl.id = "ank-watch-bar";
      barEl.setAttribute("dir", "rtl");
      barEl.style.cssText = "margin:10px 0 0;background:#b3122b;border:1.5px solid #ff5470;border-radius:12px;" +
        "padding:10px 12px;color:#fff;font:600 14px/1.7 system-ui,-apple-system,Segoe UI,Arial;" +
        "box-shadow:0 6px 20px rgba(179,18,43,.35);display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap";
    }
    if (barEl.parentNode !== host) host.appendChild(barEl);

    var shown = items.slice(-3);
    var txt = shown.map(function (w) {
      return "• " + w.text + (w.t ? " (" + hhmm(w.t) + ")" : "");
    }).join("\n");
    if (items.length > shown.length) txt += "\n• و" + (items.length - shown.length) + " كمان في آخر العمليات";
    barEl.innerHTML = "";
    var span = document.createElement("span");
    span.style.cssText = "flex:1 1 260px;white-space:pre-line";
    span.textContent = "⚠️ تغيير غير طبيعي في التايمرات\n" + txt;
    barEl.appendChild(span);

    var b1 = document.createElement("button");
    b1.type = "button";
    b1.textContent = "شوف آخر العمليات";
    b1.style.cssText = "background:#fff;color:#8c0d20;border:0;border-radius:9px;padding:6px 10px;font:700 13px system-ui;cursor:pointer";
    b1.onclick = function () { openOverlay(); };
    barEl.appendChild(b1);

    var b2 = document.createElement("button");
    b2.type = "button";
    b2.textContent = "تمام";
    b2.style.cssText = "background:rgba(0,0,0,.25);color:#fff;border:1px solid rgba(255,255,255,.5);border-radius:9px;padding:6px 10px;font:700 13px system-ui;cursor:pointer";
    b2.onclick = function () {
      S.dismissed = Date.now();
      save();
      paintBar();
    };
    barEl.appendChild(b2);
  }

  /* ---------- زرار آخر العمليات ---------- */
  function injectButton() {
    var bars = document.querySelectorAll("#root div.ank-bar");
    if (!bars.length) return;
    var bar = bars[0];
    if (!bar || bar.querySelector("[data-ank-watch-open]")) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ank-tbtn";
    b.setAttribute("data-ank-watch-open", "1");
    b.setAttribute("aria-label", "آخر العمليات");
    b.textContent = "آخر العمليات";
    var anchor = bar.querySelector("[data-ank-backup-open]");
    if (anchor && anchor.parentNode === bar) bar.insertBefore(b, anchor.nextSibling);
    else bar.appendChild(b);
  }

  /* ---------- شاشة السجل ---------- */
  var LABEL = {
    start: "بدأ", stop: "وقف", end: "خلص الوقت", bill: "فاتورة",
    move: "نقل", del: "اتشال", warn: "تحذير", restore: "استرجاع نسخة", init: "بداية المراقبة"
  };
  function opLine(op) {
    var lab = LABEL[op.k] || op.k;
    if (op.k === "warn") return { time: dayHhmm(op.t), text: op.v || lab, warn: true };
    var extra = "";
    if (op.k === "bill") extra = " · " + num(op.v) + " ج";
    return { time: dayHhmm(op.t), text: lab + (op.d ? " · " + devName(op.d) : "") + extra, warn: false };
  }
  function renderOverlay() {
    if (!overlayEl) return;
    var list = S.ops.slice().reverse();
    var h = '<div class="ank-wrap">';
    h += '<div class="ank-bar"><button type="button" class="ank-btn off" data-ank-watch-close="1">رجوع</button></div>';
    h += '<div class="ank-head" style="padding:0 0 4px"><div class="ank-logo">EL ANKBOT</div>' +
      '<div class="ank-sub">آخر العمليات على التايمرات</div></div>';
    h += '<p class="ank-note" style="margin:0 0 10px">آخر ' + MAX_OPS + ' عملية (بدأ / وقف / فاتورة / نقل). ' +
      'السجل محفوظ مع بيانات اللوحة وبيفضل بعد ما تقفل الصفحة.</p>';
    h += '<div class="ank-tab" style="margin-top:12px"><div id="ank-watch-list">';
    if (!list.length) {
      h += '<p class="ank-note">مفيش عمليات مسجلة لسه.</p>';
    } else {
      list.forEach(function (op) {
        var l = opLine(op);
        h += '<div class="ank-tl"' + (l.warn ? ' style="border-color:#ff3d71"' : "") + '>' +
          '<span><strong>' + esc(l.time) + '</strong></span>' +
          '<span style="flex:1;text-align:right;color:' + (l.warn ? "#ff8fa8" : "#cfe0f5") + '">' + esc(l.text) + '</span></div>';
      });
    }
    h += '</div></div>';
    h += '<p class="ank-note" style="margin-top:14px">التحذير الأحمر بيظهر لو جهاز شغال اختفى، أو وقت بداية رجع لورا، أو جهاز اتوقف من غير فاتورة.</p>';
    h += '</div>';
    overlayEl.innerHTML = h;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function openOverlay() {
    if (overlayEl) return;
    overlayEl = document.createElement("div");
    overlayEl.id = "ank-watch";
    overlayEl.setAttribute("dir", "rtl");
    overlayEl.setAttribute("lang", "ar");
    overlayEl.style.cssText = "position:fixed;inset:0;top:0;left:0;right:0;bottom:0;z-index:9997;" +
      "background:#04070f;overflow-y:auto;-webkit-overflow-scrolling:touch";
    overlayEl.addEventListener("click", function (ev) {
      var t = ev.target;
      while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-watch-close"))) t = t.parentNode;
      if (t && t !== document) { ev.preventDefault(); closeOverlay(); }
    });
    document.body.appendChild(overlayEl);
    renderOverlay();
    window.scrollTo(0, 0);
  }
  function closeOverlay() {
    if (overlayEl && overlayEl.parentNode) overlayEl.parentNode.removeChild(overlayEl);
    overlayEl = null;
  }

  /* ---------- رصد الكتابة الجماعية ---------- */
  try {
    var origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      try {
        if (typeof k === "string" && k.indexOf(PFX) === 0) writes.push({ k: k, t: Date.now() });
      } catch (e) {}
      return origSet.call(this, k, v);
    };
  } catch (e) {}

  function bulkWrite() {
    var now = Date.now(), keys = {};
    writes = writes.filter(function (w) { return now - w.t < BULK_WINDOW; });
    writes.forEach(function (w) { keys[w.k] = 1; });
    return Object.keys(keys).length >= BULK_KEYS;
  }

  /* ---------- المقارنة ---------- */
  function billFor(dev, sinceTs) {
    var b = readBills(), hit = null;
    for (var i = 0; i < b.length; i++) {
      var e = b[i];
      if (!e || String(e.dev) !== String(dev)) continue;
      var at = num(e.at);
      if (at >= sinceTs && (!hit || at > num(hit.at))) hit = e;
    }
    return hit;
  }

  function step() {
    if (!S) return;
    var now = Date.now();
    var timers = readTimers();
    var bills = readBills();

    /* فواتير جديدة */
    var maxAt = S.billAt || 0, fresh = [];
    bills.forEach(function (e) {
      var at = num(e && e.at);
      if (at > maxAt) fresh.push(e);
    });
    fresh.sort(function (a, b) { return num(a.at) - num(b.at); });
    fresh.forEach(function (e) {
      S.billAt = Math.max(S.billAt || 0, num(e.at));
      var d = String(e.dev);
      addOp("bill", d, num(e.total));
      delete S.pend[d];
    });

    var bulk = bulkWrite();
    var prev = S.seen || {};
    var cur = {};
    Object.keys(timers).forEach(function (d) { cur[d] = snapOf(timers[d]); });

    if (bulk) {
      /* استرجاع نسخة أو كتابة جماعية: نعيد الأساس من غير تحذير */
      S.seen = cur;
      S.pend = {};
      addOp("restore", "", "");
      save();
      paintBar();
      return;
    }

    var devs = {};
    Object.keys(prev).forEach(function (d) { devs[d] = 1; });
    Object.keys(cur).forEach(function (d) { devs[d] = 1; });

    Object.keys(devs).forEach(function (d) {
      var p = prev[d], c = cur[d];

      /* جهاز اختفى */
      if (p && !c) {
        var movedTo = null;
        Object.keys(cur).forEach(function (d2) {
          if (d2 === d) return;
          var c2 = cur[d2], p2 = prev[d2];
          if (c2 && !p2 && p.start && c2.start === p.start) movedTo = d2;
        });
        if (movedTo) {
          addOp("move", d, "إلى " + movedTo);
        } else if (billFor(d, p.start)) {
          /* اتحاسب: طبيعي */
        } else if (isRunning(p, now)) {
          warn(devName(d) + " كان شغال من " + hhmm(p.start) + " واختفى من غير فاتورة", d);
        } else {
          addOp("del", d, "من غير فاتورة");
        }
        return;
      }

      /* جهاز موجود قبل وبعد */
      if (p && c) {
        if (c.start && p.start && c.start < p.start - BACK_TOL) {
          warn(devName(d) + " وقته رجع لورا: كان بدأ " + hhmm(p.start) + "، بقى بدأ " + hhmm(c.start), d);
          return;
        }
        if (p.stop !== null && c.stop === null && c.start === p.start) {
          warn(devName(d) + " رجع شغال بعد ما كان واقف من " + hhmm(p.stop), d);
          return;
        }
        if (p.stop === null && c.stop !== null) {
          var natural = p.cdEnd && Math.abs(c.stop - p.cdEnd) < 6000;
          if (natural) addOp("end", d, "");
          else {
            addOp("stop", d, "");
            S.pend[d] = { start: p.start, at: now };
          }
          return;
        }
        return;
      }

      /* جهاز جديد */
      if (!p && c) {
        var fromMove = false;
        Object.keys(prev).forEach(function (d0) {
          var p0 = prev[d0];
          if (!cur[d0] && p0 && p0.start && p0.start === c.start) fromMove = true;
        });
        if (fromMove) { addOp("move", d, "من جهاز تاني"); return; }
        if (c.start && c.start < now - OLD_START) {
          warn(devName(d) + " ظهر بتايمر قديم بدأ " + hhmm(c.start) + " (مش من دلوقتي)", d);
          return;
        }
        addOp("start", d, "");
      }
    });

    /* أجهزة اتوقفت ومجتش فاتورتها */
    Object.keys(S.pend || {}).forEach(function (d) {
      var p = S.pend[d];
      if (!p) return;
      if (billFor(d, p.start)) { delete S.pend[d]; return; }
      if (!cur[d]) { delete S.pend[d]; return; }
      if (now - p.at > STOP_GRACE) {
        warn(devName(d) + " اتوقف الساعة " + hhmm(p.at) + " ومجتش فاتورته لحد دلوقتي", d);
        delete S.pend[d];
      }
    });

    S.seen = cur;
    save();
    paintBar();
  }

  /* ---------- التشغيل ---------- */
  function boot() {
    S = loadState();
    if (!S) {
      /* أول تشغيل: ناخد الأساس من الحالة الحالية من غير أي تحذير */
      S = { v: 1, seen: {}, ops: [], pend: {}, billAt: 0, dismissed: 0 };
      var timers = readTimers();
      Object.keys(timers).forEach(function (d) { S.seen[d] = snapOf(timers[d]); });
      var b = readBills();
      b.forEach(function (e) { S.billAt = Math.max(S.billAt || 0, num(e && e.at)); });
      addOp("init", "", "");
      save();
    }
    paintBar();
    injectButton();
    setInterval(step, TICK);

    /* الشريط والزرار بيتمسحوا لو React أعاد رسم الهيدر/الصف */
    setInterval(function () {
      try { injectButton(); } catch (e) {}
      if (activeWarnings().length && (!barEl || !barEl.parentNode)) paintBar();
    }, 1500);
    try {
      var obs = new MutationObserver(function () {
        try { injectButton(); } catch (e) {}
      });
      obs.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}

    window.addEventListener("storage", function (ev) {
      if (ev && (ev.key === K_TIMERS || ev.key === K_LOG || ev.key === null)) {
        try { step(); } catch (e) {}
      }
    });
    document.addEventListener("click", function (ev) {
      var t = ev.target;
      while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-watch-open"))) t = t.parentNode;
      if (!t || t === document) return;
      ev.preventDefault();
      ev.stopPropagation();
      openOverlay();
    }, true);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
