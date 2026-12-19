/* EL ANKBOT - live device status for the customer page.
   Reads the small status messages that the owner page publishes on the
   shop's open channel (the same ntfy topic the order cards use).
   Only device state (free / busy and how long is left) - no money, no names.

   Anyone who knows the topic can post to it, so what arrives is treated as
   data, never as truth: the shape is checked strictly (device 1-8, busy flag,
   countdown only), a message is only taken when the channel's own server
   timestamp is newer than the last one we took, and a payload stamped far in
   the future or far in the past is thrown away so nobody can pin the page. */
(function () {
  "use strict";
  if (window.__ankLiveStatus) return;
  window.__ankLiveStatus = 1;

  var TOPIC = "https://ntfy.envs.net/ankbot-orders-7h3k9m2q4xz8"; /* نفس قناة الطلبات */
  var STALE_MS = 15 * 60 * 1000;
  var K_MARK = "ankbot:ank-status-mark.v1";
  var BACKOFF = [2000, 5000, 10000, 20000, 30000];
  var ROWS = [
    { name: "تحت", from: 1, to: 4 },
    { name: "فوق", from: 5, to: 8 }
  ];

  var data = null;      // last good payload
  var offset = 0;       // server clock - phone clock
  var okAt = 0;         // local ms of last good read
  var bad = false;      // last read failed
  var gotOk = false;    // we reached the channel at least once
  var box = null;
  var mark = 0;         // server time (ms) of the last message we took
  var es = null, tries = 0, retryTimer = 0;

  var css =
    ".ankst-sec{margin-top:28px}" +
    ".ankst-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:0 0 12px}" +
    ".ankst-h{font-family:inherit;font-size:22px;margin:0;color:#fff;text-shadow:0 0 10px #1e90ff}" +
    ".ankst-fresh{font-size:13px;color:#7fd0ff}" +
    ".ankst-fresh.warn{color:#ffb347}" +
    ".ankst-row{margin-top:10px}" +
    ".ankst-floor{font-size:13px;color:#7fd0ff;margin-bottom:6px}" +
    ".ankst-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}" +
    ".ankst-cell{border:1.5px solid #24405c;border-radius:12px;padding:9px 11px;background:rgba(10,22,38,.75)}" +
    ".ankst-cell.free{border-color:#2f7d4f}" +
    ".ankst-cell.busy{border-color:#7d2f2f}" +
    ".ankst-dev{font-size:15px;font-weight:700;color:#fff;direction:ltr;text-align:right}" +
    ".ankst-st{font-size:13px;margin-top:3px;color:#9fb6cc}" +
    ".ankst-cell.free .ankst-st{color:#4fd18b}" +
    ".ankst-cell.busy .ankst-st{color:#ff8a8a}" +
    ".ankst-note{font-size:12px;color:#7b90a5;margin-top:10px;line-height:1.6}";

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  function now() { return Date.now() + offset; }

  function fmtLeft(ms) {
    var m = Math.round(ms / 60000);
    if (m <= 0) return "أقل من دقيقة";
    if (m < 60) return m + " د";
    var h = Math.floor(m / 60), r = m % 60;
    return h + " س" + (r ? " " + r + " د" : "");
  }

  function fmtTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }

  function deviceState(n) {
    if (!data || !data.t) return { unknown: true };
    var rec = data.d && data.d[String(n)];
    if (!rec || !rec.b) return { busy: false };
    if (rec.u && rec.u <= now()) return { busy: false };
    return { busy: true, left: rec.u ? rec.u - now() : 0 };
  }

  function build() {
    var sec = el("section", "ankst-sec");
    var head = el("div", "ankst-head");
    head.appendChild(el("h2", "ankst-h", "الأجهزة دلوقتي"));
    var fresh = el("span", "ankst-fresh");
    head.appendChild(fresh);
    sec.appendChild(head);

    var grid = {};
    ROWS.forEach(function (row) {
      var wrap = el("div", "ankst-row");
      wrap.appendChild(el("div", "ankst-floor", row.name));
      var g = el("div", "ankst-grid");
      grid[row.name] = {};
      for (var n = row.from; n <= row.to; n++) {
        var cell = el("div", "ankst-cell");
        cell.appendChild(el("div", "ankst-dev", "PS" + n));
        var st = el("div", "ankst-st", "—");
        cell.appendChild(st);
        g.appendChild(cell);
        grid[row.name][n] = { cell: cell, st: st };
      }
      wrap.appendChild(g);
      sec.appendChild(wrap);
    });

    var note = el("p", "ankst-note", "الحالة بتتحدث لوحدها من المحل. الحجز أو الطلب بيتأكد من صاحب المحل.");
    sec.appendChild(note);

    box = { sec: sec, fresh: fresh, grid: grid };
    return sec;
  }

  function paint() {
    if (!box) return;
    var has = !!(data && data.t);
    var age = has ? now() - data.t : Infinity;

    if (!has) {
      box.fresh.className = "ankst-fresh warn";
      box.fresh.textContent = bad ? "مش قادر أجيب الحالة دلوقتي" : (gotOk ? "الحالة مش متاحة دلوقتي" : "بيتظبط...");
    } else {
      var stale = age > STALE_MS;
      box.fresh.className = "ankst-fresh" + (stale ? " warn" : "");
      box.fresh.textContent = (stale ? "آخر تحديث " : "محدّث ") + fmtTime(data.t);
    }

    ROWS.forEach(function (row) {
      for (var n = row.from; n <= row.to; n++) {
        var c = box.grid[row.name][n];
        var s = deviceState(n);
        if (s.unknown) {
          c.cell.className = "ankst-cell";
          c.st.textContent = "—";
          continue;
        }
        c.cell.className = "ankst-cell " + (s.busy ? "busy" : "free");
        if (s.busy) {
          c.st.textContent = s.left ? "مشغول · فاضل " + fmtLeft(s.left) : "مشغول";
        } else {
          c.st.textContent = "فاضي";
        }
      }
    });
  }

  /* ---------------- the channel ---------------- */
  function readMark() {
    try { return Number(localStorage.getItem(K_MARK)) || 0; } catch (e) { return 0; }
  }
  function saveMark(v) {
    try { localStorage.setItem(K_MARK, String(v)); } catch (e) {}
  }

  /* بياخد رسالة من القناة ويرجّع الحالة لو شكلها سليم، وإلا null */
  function parseStatus(e) {
    if (!e || e.event !== "message" || typeof e.message !== "string") return null;
    var raw;
    try { raw = JSON.parse(e.message); } catch (x) { return null; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.v !== 1) return null;

    var t = Number(raw.t);
    if (!isFinite(t) || t <= 0) return null;

    var at = Number(e.time) * 1000;           // وقت سيرفر القناة، مش وقت اللي كتب
    if (!isFinite(at) || at <= 0) return null;
    if (t > at + 10 * 60 * 1000) return null; // متبعت بمستقبل بعيد
    if (t < at - 12 * 60 * 60 * 1000) return null;

    var d = raw.d;
    if (!d || typeof d !== "object" || Array.isArray(d)) return null;

    var out = {}, keys = Object.keys(d), i, k, rec, u;
    if (keys.length > 8) return null;
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      if (!/^[1-8]$/.test(k)) return null;
      rec = d[k];
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
      u = Number(rec.u);
      if (!isFinite(u) || u < 0) return null;
      if (u > at + 12 * 60 * 60 * 1000) return null;
      if (rec.b) out[k] = { b: 1, u: u > 0 ? u : 0 };
    }
    return { v: 1, t: t, d: out, at: at };
  }

  function accept(e) {
    var s = parseStatus(e);
    if (!s) return false;
    if (s.at < mark) return false;            // أقدم من اللي عندنا - مش بنقبله
    mark = s.at;
    saveMark(mark);
    data = { v: 1, t: s.t, d: s.d };
    offset = s.at - Date.now();
    bad = false;
    gotOk = true;
    okAt = Date.now();
    paint();
    return true;
  }

  function connect() {
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
    if (es) { try { es.close(); } catch (e) {} es = null; }
    if (typeof EventSource === "undefined") { bad = true; paint(); return; }

    var since = mark ? String(Math.floor(mark / 1000) - 60) : "12h";
    var src;
    try { src = new EventSource(TOPIC + "/sse?since=" + since); } catch (e) {
      bad = true; paint(); schedule();
      return;
    }
    es = src;

    src.onopen = function () {
      tries = 0;
      gotOk = true;
      bad = false;
      paint();
    };
    src.onmessage = function (ev) {
      var e;
      try { e = JSON.parse(ev.data); } catch (x) { return; }
      if (!e || e.event !== "message") return;
      accept(e);
    };
    src.onerror = function () {
      try { src.close(); } catch (e) {}
      if (es === src) es = null;
      bad = true;
      paint();
      schedule();
    };
  }

  function schedule() {
    if (retryTimer) return;
    var d = BACKOFF[Math.min(tries, BACKOFF.length - 1)];
    tries++;
    retryTimer = setTimeout(function () {
      retryTimer = 0;
      connect();
    }, d);
  }

  function start() {
    var host = document.querySelector(".ank-head");
    if (!host || !host.parentNode) return false;
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    var sec = build();
    host.parentNode.insertBefore(sec, host.nextSibling);
    mark = readMark();
    paint();
    connect();
    /* كل 30 ثانية: لو الوصلة قفلت من غير ما حد يقول، نفتحها تاني */
    setInterval(function () {
      if (!es || es.readyState === 2) { tries = 0; connect(); }
    }, 30000);
    setInterval(function () {
      if (!document.hidden) paint();
    }, 10000);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) return;
      paint();
      if (!es || es.readyState === 2) { tries = 0; connect(); }
    });
    return true;
  }

  var waitTries = 0;
  (function wait() {
    if (start()) return;
    if (++waitTries > 60) return;
    setTimeout(wait, 100);
  })();

  window.__ankLiveStatusApi = {
    refresh: connect,
    paint: paint,
    state: function () { return data; },
    mark: function () { return mark; }
  };
})();
