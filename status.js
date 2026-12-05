/* EL ANKBOT - live device status for the customer page.
   Reads the small status file that the owner page publishes.
   Only device state (free / busy and how long is left) - no money, no names. */
(function () {
  "use strict";
  if (window.__ankLiveStatus) return;
  window.__ankLiveStatus = 1;

  var SRC = "https://gist.githubusercontent.com/abdo78wael88-ui/0f39193d871fdf3fc94c2a1d0d523307/raw/status.json";
  var POLL_MS = 2000; // visible tab
 var HIDDEN_POLL_MS = 30000; // hidden tab
  var STALE_MS = 15 * 60 * 1000;
  var ROWS = [
    { name: "تحت", from: 1, to: 4 },
    { name: "فوق", from: 5, to: 8 }
  ];

  var data = null;      // last good payload
  var offset = 0;       // server clock - phone clock
  var okAt = 0;         // local ms of last good read
  var bad = false;      // last read failed
  var gotOk = false;    // we reached the status file at least once
  var box = null;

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

  function load() {
    var url = SRC + "?cb=" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
    fetch(url, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("http " + r.status);
        window.__ankLastFetch = { url: url, age: r.headers.get("age"), date: r.headers.get("date"), at: Date.now() };
 var d = r.headers.get("date");
        if (d) {
          var srv = Date.parse(d);
          if (isFinite(srv)) offset = srv - Date.now();
        }
        return r.json();
      })
      .then(function (j) {
        if (!j || typeof j !== "object") throw new Error("bad json");
        data = j;
        bad = false;
        gotOk = true;
        okAt = Date.now();
        paint();
      })
      .catch(function () {
        bad = true;
        paint();
      });
  }

  function start() {
    var host = document.querySelector(".ank-head");
    if (!host || !host.parentNode) return false;
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    var sec = build();
    host.parentNode.insertBefore(sec, host.nextSibling);
    paint();
    load();
 (function tick() {
 setTimeout(function () {
 load();
 tick();
 }, document.hidden ? HIDDEN_POLL_MS : POLL_MS);
 })();
    setInterval(function () {
      if (!document.hidden) paint();
    }, 10000);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { paint(); load(); }
    });
    return true;
  }

  var tries = 0;
  (function wait() {
    if (start()) return;
    if (++tries > 60) return;
    setTimeout(wait, 100);
  })();

  window.__ankLiveStatusApi = {
    refresh: load,
    paint: paint,
    state: function () { return data; }
  };
})();
