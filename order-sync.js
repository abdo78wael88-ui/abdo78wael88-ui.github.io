/* EL ANKBOT - طلبات الزباين الواردة.
   بيقرا طلبات order.html من الطابور، ويعرضها لصاحب المحل، ومش بيضيف حاجة
   للفاتورة غير لما هو يدوس "أضف للفاتورة".

   اللي جاي من بره بيانات ميتة: رقم الجهاز وكميات مشروبات بس.
   السعر بيتحسب من منيو الصفحة دي، وأي فلوس أو أسماء جوه الطلب بتترمي. */
(function () {
  "use strict";
  if (window.__ankOrderSync) return;
  window.__ankOrderSync = 1;

  var CFG = {
    /* الطابور — نفس الاسم اللي في order.html */
    QUEUE: "https://ntfy.envs.net/ankbot-orders-7h3k9m2q4xz8",
    POLL_MS: 15000,   /* كل ١٥ ثانية بدل ٥: سيرفر القناة بيسمح بـ ٦٠ طلب في ٥ دقايق للجهاز الواحد */
    /* والنافذة في الخلفية: نكمل نسأل بس أبطأ، عشان الطلب مايقعدش في الطابور من غير ما يبان */
    POLL_HIDDEN_MS: 60000,
    /* طلب أقدم من كده بيظهر بس مش بيتضاف لوحده */
    FRESH_MS: 20 * 60 * 1000,
    /* طلب أقدم من كده بيترمي خالص (ساعة ونص) */
    DROP_MS: 90 * 60 * 1000,
    KEEP_SEEN: 300
  };

  var PFX = "ankbot:";
  var K_ORDERS = "ank-orders.v2";
  var K_SEEN = "ank-order-seen.v1";
  var K_PEND = "ank-order-pending.v1";

  var pending = [];     // طلبات مستنية قراره
  var seen = {};        // ids اتعمل عليها حاجة
  var busy = false;

  /* ---------------- storage ---------------- */
  function readJSON(k, dflt) {
    try {
      var raw = localStorage.getItem(k);
      if (raw == null) return dflt;
      var v = JSON.parse(raw);
      return v == null ? dflt : v;
    } catch (e) { return dflt; }
  }
  function writeJSON(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
  }

  function loadSeen() {
    var arr = readJSON(PFX + K_SEEN, []);
    seen = {};
    if (Array.isArray(arr)) arr.forEach(function (id) { if (id) seen[id] = 1; });
  }
  function markSeen(id) {
    seen[id] = 1;
    var arr = Object.keys(seen);
    if (arr.length > CFG.KEEP_SEEN) arr = arr.slice(arr.length - CFG.KEEP_SEEN);
    writeJSON(PFX + K_SEEN, arr);
  }
  function savePending() {
    writeJSON(PFX + K_PEND, pending.map(function (o) {
      return { id: o.id, dev: o.dev, items: o.items, ts: o.ts, src: o.src };
    }));
  }
  function loadPending() {
    var arr = readJSON(PFX + K_PEND, []);
    pending = Array.isArray(arr) ? arr.filter(function (o) { return o && o.id && !seen[o.id]; }) : [];
  }

  /* ---------------- المنيو والأسعار من الصفحة نفسها ---------------- */
  var BASE = [
    { name: "قهوه", price: 15 }, { name: "شاي", price: 15 }, { name: "نسكافيه", price: 20 },
    { name: "المانجه", price: 40 }, { name: "فروله", price: 40 }, { name: "جوافه", price: 40 },
    { name: "هوت شوكليت", price: 35 }
  ];
  function menuMap() {
    var map = {}, i;
    var btns = document.querySelectorAll(".ank-drink");
    for (i = 0; i < btns.length; i++) {
      var n = btns[i].querySelector("span"), p = btns[i].querySelector("b");
      if (!n || !p) continue;
      var name = (n.textContent || "").trim();
      var price = Number(String(p.textContent || "").replace(/[^\d.]/g, ""));
      if (name) map[name] = isFinite(price) ? price : 0;
    }
    if (Object.keys(map).length) return map;
    /* نفس حسابات التطبيق لو المنيو مش معروض */
    var ren = readJSON(PFX + "ank-rename.v1", {});
    if (!ren || typeof ren !== "object" || Array.isArray(ren)) ren = {};
    var hid = readJSON(PFX + "ank-hidden.v1", []);
    if (!Array.isArray(hid)) hid = [];
    BASE.forEach(function (d) {
      if (hid.indexOf(d.name) >= 0) return;
      var nm = typeof ren[d.name] === "string" && ren[d.name] ? ren[d.name] : d.name;
      map[nm] = d.price;
    });
    var extra = readJSON(PFX + "ank-extra.v2", []);
    if (Array.isArray(extra)) extra.forEach(function (d) { if (d && d.name) map[d.name] = Number(d.price) || 0; });
    var over = readJSON(PFX + "ank-prices.v2", {});
    if (over && typeof over === "object") Object.keys(over).forEach(function (k) {
      var v = over[k];
      if (v === "" || v == null || !(Number(v) >= 0)) return;
      if (Object.prototype.hasOwnProperty.call(map, k)) map[k] = Number(v);
    });
    return map;
  }

  /* ---------------- تنضيف اللي جاي من بره ---------------- */
  function sanitize(raw, id, src) {
    if (!raw || typeof raw !== "object") return null;
    var dev = Number(raw.d);
    if (!(dev === Math.floor(dev) && dev >= 1 && dev <= 8)) return null;
    var ts = Number(raw.t);
    if (!isFinite(ts) || ts <= 0) return null;
    var now = Date.now();
    if (ts > now + 5 * 60 * 1000) return null;
    if (ts < now - CFG.DROP_MS) return null;
    if (!raw.i || typeof raw.i !== "object" || Array.isArray(raw.i)) return null;

    var menu = menuMap();
    var items = [], names = Object.keys(raw.i), total = 0;
    if (names.length < 1 || names.length > 8) return null;
    for (var k = 0; k < names.length; k++) {
      var name = String(names[k]).trim();
      if (!Object.prototype.hasOwnProperty.call(menu, name)) return null; // مش من المنيو
      var q = Number(raw.i[names[k]]);
      if (!(q === Math.floor(q) && q >= 1 && q <= 20)) return null;
      total += q;
      if (total > 40) return null;
      items.push({ name: name, qty: q, price: menu[name] });
    }
    if (!items.length) return null;
    return { id: id, dev: dev, items: items, ts: ts, src: src || "queue" };
  }

  function orderTotal(o) {
    return o.items.reduce(function (s, it) { return s + it.price * it.qty; }, 0);
  }
  function orderLine(o) {
    return o.items.map(function (it) { return it.name + " × " + it.qty; }).join(" · ");
  }

  /* ---------------- الطابور ---------------- */
  var lastPollAt = 0;
  function poll() {
    if (busy) return;
    var nowMs = Date.now();
    /* في الخلفية بنسأل كل دقيقة بدل ما نقف خالص */
    if (document.hidden && nowMs - lastPollAt < CFG.POLL_HIDDEN_MS) return;
    lastPollAt = nowMs;
    busy = true;
    var since = Math.floor((Date.now() - CFG.DROP_MS) / 1000);
    var url = CFG.QUEUE + "/json?poll=1&since=" + since;
    fetch(url, { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.text(); })
      .then(function (txt) {
        var added = 0;
        String(txt || "").split("\n").forEach(function (line) {
          if (!line.trim()) return;
          var e;
          try { e = JSON.parse(line); } catch (x) { return; }
          if (!e || e.event !== "message" || !e.id) return;
          if (seen[e.id]) return;
          if (pending.some(function (o) { return o.id === e.id; })) return;
          var raw;
          try { raw = JSON.parse(e.message); } catch (x) { return; }
          var o = sanitize(raw, e.id, "queue");
          if (!o) return;
          pending.push(o);
          added++;
        });
        if (added) { savePending(); beep(); }
        render();
      })
      .catch(function () { render(); })
      .then(function () { busy = false; });
  }

  /* ---------------- الإضافة للفاتورة ---------------- */
  function drinkBtn(name) {
    var btns = document.querySelectorAll(".ank-drink");
    for (var i = 0; i < btns.length; i++) {
      var s = btns[i].querySelector("span");
      if (s && (s.textContent || "").trim() === name) return btns[i];
    }
    return null;
  }
  function deviceBtn(dev) {
    var btns = document.querySelectorAll(".ank-dev");
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i].querySelector("b");
      if (b && (b.textContent || "").trim() === String(dev)) return btns[i];
    }
    return null;
  }
  function billOf(dev) {
    var all = readJSON(PFX + K_ORDERS, {});
    var cur = all && all[String(dev)];
    return cur && typeof cur === "object" ? cur : {};
  }
  function writeBill(dev, cur) {
    var all = readJSON(PFX + K_ORDERS, {});
    if (!all || typeof all !== "object") all = {};
    all[String(dev)] = cur;
    writeJSON(PFX + K_ORDERS, all);
  }
  function panelReady(dev) {
    var hs = document.querySelectorAll("h3.ank-h3");
    for (var i = 0; i < hs.length; i++) {
      if ((hs[i].textContent || "").trim() === "مشروبات جهاز " + dev) return true;
    }
    return false;
  }
  /* الكمية اللي باينة في فاتورة الجهاز على الشاشة (0 لو مش موجودة) */
  function billDomQty(name) {
    var rows = document.querySelectorAll(".ank-tl");
    for (var i = 0; i < rows.length; i++) {
      var sp = rows[i].querySelector("span");
      if (!sp) continue;
      var m = /^(.+?)\s*\u00D7\s*(\d+)$/.exec((sp.textContent || "").trim());
      if (m && m[1].trim() === name) return Number(m[2]);
    }
    return 0;
  }
  /* دوسة على المشروب، وبعدين استنى التطبيق يرسمها قبل اللي بعدها.
     (التطبيق بيجمّع الدوسات اللي في نفس اللحظة، فدوسة ورا دوسة أنضمن) */
  function addOne(dev, name, cb) {
    var base = billDomQty(name);
    var b = drinkBtn(name);
    if (!b) return cb(false);
    b.click();
    var tries = 0;
    (function wait() {
      if (billDomQty(name) >= base + 1 && Number(billOf(dev)[name] || 0) >= base + 1) return cb(true);
      if (++tries > 25) return cb(false);
      setTimeout(wait, 40);
    })();
  }

  function addToBill(order, done) {
    var before = billOf(order.dev);
    var want = {};
    Object.keys(before).forEach(function (k) { want[k] = Number(before[k]) || 0; });
    order.items.forEach(function (it) { want[it.name] = (want[it.name] || 0) + it.qty; });

    function fallback() {
      /* مش قادر يدوس على واجهة التطبيق (تاب تاني مثلاً): اكتب الفاتورة وحدّث */
      writeBill(order.dev, want);
      done(true, true);
    }
    function finish() {
      var now = billOf(order.dev), same = true;
      Object.keys(want).forEach(function (k) { if ((Number(now[k]) || 0) !== want[k]) same = false; });
      if (same) return done(true, false);
      fallback();
    }

    var dev = deviceBtn(order.dev);
    if (!dev) return fallback();
    dev.click();

    var tries = 0;
    (function ready() {
      if (!panelReady(order.dev)) {
        if (++tries > 24) return fallback();
        return setTimeout(ready, 50);
      }
      var queue = [];
      order.items.forEach(function (it) { for (var i = 0; i < it.qty; i++) queue.push(it.name); });
      (function next() {
        if (!queue.length) return finish();
        addOne(order.dev, queue.shift(), function (ok) {
          if (!ok) return fallback();
          next();
        });
      })();
    })();
  }

  function apply(order) {
    markSeen(order.id);
    pending = pending.filter(function (o) { return o.id !== order.id; });
    savePending();
    addToBill(order, function (ok, reloaded) {
      if (reloaded) { try { location.reload(); } catch (e) {} return; }
      toast("اتضاف لفاتورة جهاز " + order.dev + ": " + orderLine(order));
      render();
    });
  }
  function ignore(order) {
    markSeen(order.id);
    pending = pending.filter(function (o) { return o.id !== order.id; });
    savePending();
    render();
  }

  /* ---------------- الصوت ---------------- */
  function beep() {
    try {
      if (navigator.vibrate) navigator.vibrate([90, 60, 90]);
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      beep.ctx = beep.ctx || new C();
      var ac = beep.ctx;
      if (ac.state === "suspended") ac.resume();
      var o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = 760;
      g.gain.value = 0.12;
      o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + 0.18);
    } catch (e) {}
  }

  /* ---------------- الواجهة ---------------- */
  var css =
    "#ank-ord-bar{position:fixed;inset-inline:8px;bottom:8px;z-index:99999;direction:rtl;text-align:right;font-family:inherit}" +
    "#ank-ord-bar .ank-oc{background:#07131f;border:1.5px solid #3ab4ff;border-radius:16px;box-shadow:0 0 22px #1e90ffaa,0 6px 24px #000c;padding:12px 14px;margin-top:8px;color:#e8f4ff}" +
    "#ank-ord-bar .ank-ot{font-size:13px;color:#7fd0ff;margin:0 0 2px}" +
    "#ank-ord-bar .ank-od{font-size:17px;font-weight:700;color:#fff;margin:0 0 2px}" +
    "#ank-ord-bar .ank-oi{font-size:14px;color:#cfe6ff;margin:0 0 2px}" +
    "#ank-ord-bar .ank-op{font-size:15px;color:#7fd0ff;margin:0 0 8px}" +
    "#ank-ord-bar .ank-ow{font-size:12px;color:#ffb347;margin:0 0 6px}" +
    "#ank-ord-bar .ank-or{display:flex;gap:8px}" +
    "#ank-ord-bar button{flex:1;min-height:46px;font:inherit;font-size:15px;border-radius:12px;cursor:pointer;border:1.5px solid #3ab4ff}" +
    "#ank-ord-bar button.go{background:#1e90ff;color:#fff;border-color:#1e90ff;font-weight:700}" +
    "#ank-ord-bar button.no{background:#0a1224;color:#9fb6cc;border-color:#24405c}" +
    "#ank-ord-badge{position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:99998;display:none;background:#b3122b;color:#fff;border:1.5px solid #ff5470;border-radius:999px;padding:6px 14px;font:700 14px system-ui,-apple-system,Segoe UI,Arial;box-shadow:0 4px 16px #000a;direction:rtl;text-align:center;white-space:nowrap}" +
    "#ank-ord-toast{position:fixed;inset-inline:8px;bottom:8px;z-index:100000;background:#0f3d24;border:1.5px solid #4fd18b;color:#eafff3;border-radius:14px;padding:12px 14px;font-size:14px;direction:rtl;text-align:right;box-shadow:0 0 20px #000a}";

  var bar = null, toastEl = null, toastT = 0;

  function ensureBar() {
    if (bar && document.body.contains(bar)) return bar;
    var style = document.getElementById("ank-ord-css");
    if (!style) {
      style = document.createElement("style");
      style.id = "ank-ord-css";
      style.textContent = css;
      document.head.appendChild(style);
    }
    bar = document.createElement("div");
    bar.id = "ank-ord-bar";
    document.body.appendChild(bar);
    return bar;
  }

  function toast(text) {
    ensureBar();
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "ank-ord-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.style.display = "block";
    clearTimeout(toastT);
    toastT = setTimeout(function () { toastEl.style.display = "none"; }, 4200);
  }

  function ago(ts) {
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return "دلوقتي";
    return "من " + m + " د";
  }

  /* ---------------- إشارة مستحيل تفوتها: بادج ثابت + عنوان التاب بيرمش ----------------
     البادج بيظهر طول ما فيه طلبات مستنية، سواء اللوحة قدامك أو في الخلفية.
     العنوان بيرمش بعدد الطلبات بس لما التاب مش قدامك، وبيرجع زي ما كان أول ما تتعامل معاهم. */
  var badgeEl = null, baseTitle = "", titleTimer = 0, titleOn = false;

  function ensureBadge() {
    if (badgeEl && badgeEl.parentNode) return badgeEl;
    badgeEl = document.getElementById("ank-ord-badge");
    if (!badgeEl) {
      badgeEl = document.createElement("div");
      badgeEl.id = "ank-ord-badge";
      badgeEl.setAttribute("dir", "rtl");
      document.body.appendChild(badgeEl);
    }
    return badgeEl;
  }
  function paintSignal() {
    try {
      var n = pending.length;
      var b = ensureBadge();
      if (n > 0) {
        b.textContent = "🔔 " + n + (n === 1 ? " طلب جديد" : " طلبات جديدة");
        b.style.display = "block";
      } else {
        b.style.display = "none";
      }
      if (!baseTitle) baseTitle = document.title || "EL ANKBOT";
      if (n > 0 && document.hidden) {
        if (!titleTimer) {
          titleTimer = setInterval(function () {
            titleOn = !titleOn;
            document.title = titleOn ? "(" + pending.length + ") طلب جديد — " + baseTitle : baseTitle;
          }, 1200);
        }
      } else {
        if (titleTimer) { clearInterval(titleTimer); titleTimer = 0; }
        if (titleOn) { document.title = baseTitle; titleOn = false; }
      }
    } catch (e) {}
  }

  function render() {
    var host = ensureBar();
    host.textContent = "";
    paintSignal();
    if (!pending.length) return;

    var list = pending.slice().sort(function (a, b) { return b.ts - a.ts; });
    list.forEach(function (o, idx) {
      if (idx > 1) return;
      var card = document.createElement("div");
      card.className = "ank-oc";

      var t = document.createElement("p");
      t.className = "ank-ot";
      t.textContent = (o.src === "link" ? "طلب من لينك · " : "طلب جديد · ") + ago(o.ts);
      card.appendChild(t);

      var d = document.createElement("p");
      d.className = "ank-od";
      d.textContent = "جهاز PS" + o.dev;
      card.appendChild(d);

      var i = document.createElement("p");
      i.className = "ank-oi";
      i.textContent = orderLine(o);
      card.appendChild(i);

      var p = document.createElement("p");
      p.className = "ank-op";
      p.textContent = orderTotal(o) + " ج";
      card.appendChild(p);

      if (Date.now() - o.ts > CFG.FRESH_MS) {
        var w = document.createElement("p");
        w.className = "ank-ow";
        w.textContent = "الطلب قديم شوية — اتأكد قبل ما تضيفه.";
        card.appendChild(w);
      }

      var row = document.createElement("div");
      row.className = "ank-or";
      var go = document.createElement("button");
      go.type = "button"; go.className = "go";
      go.textContent = "أضف للفاتورة";
      go.addEventListener("click", function () { apply(o); });
      var no = document.createElement("button");
      no.type = "button"; no.className = "no";
      no.textContent = "تجاهل";
      no.addEventListener("click", function () { ignore(o); });
      row.appendChild(go); row.appendChild(no);
      card.appendChild(row);

      host.appendChild(card);
    });

    if (list.length > 2) {
      var more = document.createElement("div");
      more.className = "ank-oc";
      more.style.fontSize = "13px";
      more.style.color = "#7fd0ff";
      more.textContent = "و " + (list.length - 2) + " طلب كمان مستنيين";
      host.appendChild(more);
    }
  }

  /* ---------------- طلب جاي في لينك (#o=...) ---------------- */
  function b64uDec(s) {
    s = String(s).replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return decodeURIComponent(escape(atob(s)));
  }
  function takeLink() {
    var h = String(location.hash || "");
    var m = /[#&]o=([A-Za-z0-9\-_]+)/.exec(h);
    if (!m) return;
    var raw = null;
    try { raw = JSON.parse(b64uDec(m[1])); } catch (e) { raw = null; }
    var id = "link:" + m[1].slice(0, 40);
    if (!seen[id]) {
      var o = sanitize(raw, id, "link");
      if (o) {
        pending.push(o);
        savePending();
        toast("وصل طلب من لينك · جهاز PS" + o.dev);
      }
    }
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
  }

  /* ---------------- تشغيل ---------------- */
  function boot() {
    loadSeen();
    loadPending();
    takeLink();
    render();
    poll();
    setInterval(function () { poll(); }, CFG.POLL_MS);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) poll();
      render();
    });
    window.addEventListener("hashchange", function () { takeLink(); render(); });
  }

  window.__ankOrderSyncApi = {
    poll: poll,
    render: render,
    pending: function () { return pending.slice(); }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
