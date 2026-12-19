/* EL ANKBOT - الرفع من بعيد.
   بياخد صورة من حالة اللوحة (الأجهزة، التايمرات، الأسعار، آخر ٣٠ عملية) ويرفعها
   في ملف واحد snapshot.json جوه مستودع خاص على حساب صاحب المحل على جيت هب.

   قواعد ثابتة:
   1) اتجاه واحد: رفع بس. مفيش قراءة من المستودع، ومفيش أي حاجة بترجع للوحة،
      ومفيش تنزيل ولا استرجاع ولا دمج. اللي في المستودع بيتقرا من بره بس.
   2) الكود (token) بيتحفظ في المتصفح بس (localStorage) — مش في الصفحة ولا في
      المستودع ولا في النسخ الاحتياطية. ومابيتعرضش على الشاشة بعد ما يتحفظ.
   3) مابيغيّرش أي حاجة في اللوحة: مابيلمسش تايمر ولا حساب ولا صوت ولا سجل.
      بيقرا اللي اللوحة كاتباه وخلاص.
   4) الرفع بيحصل لما الحالة تتغير (بحد أدنى دقيقة بين كل رفع ورفع)، وكل ١٥ دقيقة
      حتى لو مفيش تغيير (عشان تعرف إن اللوحة لسه شغالة). والفشل صامت: مفيش
      تحذيرات على الشاشة، الحالة بتظهر جوه شاشة «الرفع من بعيد» بس. */
(function () {
  "use strict";
  if (window.__ankRemote) return;
  window.__ankRemote = 1;

  var PFX = "ankbot:";
  var K_TIMERS = PFX + "ank-timers.v2";
  var K_WATCH = PFX + "ank-watch.v1";
  var K_RATES = PFX + "ank-rates.v2";
  var K_ROUND = PFX + "ank-round.v2";
  var K_PRICES = PFX + "ank-prices.v2";
  var K_EXTRA = PFX + "ank-extra.v2";

  /* الكود بيتحفظ هنا. مقصود إنه مش تحت ankbot: عشان مايدخلش في النسخ الاحتياطية
     اللي بتتجمع من كل مفاتيح ankbot: */
  var K_CFG = "ankremote.v1";

  var API = "https://api.github.com";
  var REPO = "abdo78wael88-ui/ankbot-watch";
  var FILE = "snapshot.json";
  var BUILD = "watch-1";

  var MIN_GAP = 60 * 1000;          /* أقل مسافة بين رفع ورفع */
  var HEARTBEAT = 15 * 60 * 1000;   /* رفع دوري حتى لو مفيش تغيير */
  var RETRY = 2 * 60 * 1000;        /* إعادة محاولة بعد فشل */
  var MAX_B64 = 700 * 1024;         /* جيت هب بيرفض الملف فوق ١ ميجا */
  var TICK = 5000;
  var OPS_MAX = 30;

  var DEF_RATE = { down: { single: 20, double: 30 }, up: { single: 40, double: 50 } };
  var LAB_MODE = { single: "فردي", double: "زوجي" };
  var LAB_FLOOR = { down: "تحت", up: "فوق" };
  var LAB_OP = {
    start: "بدأ", stop: "وقف", end: "خلص الوقت", bill: "فاتورة",
    move: "نقل", del: "اتشال", warn: "تحذير", restore: "استرجاع نسخة", init: "بداية المراقبة"
  };
  var ERR_LABEL = {
    "": "", code: "الكود مش مقبول", repo: "المستودع مش موجود أو الكود مش عليه صلاحية",
    net: "مفيش نت", denied: "جيت هب رفض الرفع مؤقتًا", big: "البيانات كبيرة على الرفع",
    conflict: "الملف اتغيّر من بره", http: "خطأ من جيت هب"
  };

  var busy = false;
  var overlayEl = null;
  var editing = false;     /* شاشة إدخال كود جديد */
  var lastFP = "";

  /* ---------- قراءة ---------- */
  function readJSON(k, d) {
    try {
      var raw = localStorage.getItem(k);
      if (raw == null) return d;
      var v = JSON.parse(raw);
      return v == null ? d : v;
    } catch (e) { return d; }
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function okNum(v) { return v !== undefined && v !== null && v !== "" && isFinite(Number(v)) && Number(v) >= 0; }
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function stamp(ts) {
    var d = new Date(Number(ts));
    if (!isFinite(d.getTime())) return "";
    return two(d.getDate()) + "/" + two(d.getMonth() + 1) + " " + two(d.getHours()) + ":" + two(d.getMinutes());
  }
  function stampSec(ts) {
    var d = new Date(Number(ts));
    if (!isFinite(d.getTime())) return "";
    return two(d.getDate()) + "/" + two(d.getMonth() + 1) + " " + two(d.getHours()) + ":" +
      two(d.getMinutes()) + ":" + two(d.getSeconds());
  }
  function iso(ts) {
    try { return new Date(Number(ts)).toISOString(); } catch (e) { return null; }
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  /* ---------- الإعدادات ---------- */
  function readCfg() {
    var c = readJSON(K_CFG, null), made = false;
    if (!c || typeof c !== "object" || Array.isArray(c)) { c = {}; made = true; }
    if (c.on !== 0 && c.on !== 1) { c.on = 0; made = true; }
    if (typeof c.tok !== "string") { c.tok = ""; made = true; }
    if (typeof c.repo !== "string" || !c.repo) { c.repo = REPO; made = true; }
    if (typeof c.file !== "string" || !c.file) { c.file = FILE; made = true; }
    if (typeof c.sha !== "string") { c.sha = ""; made = true; }
    if (typeof c.id !== "string" || !c.id) {
      c.id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      made = true;
    }
    if (typeof c.okAt !== "number") { c.okAt = 0; made = true; }
    if (typeof c.tryAt !== "number") { c.tryAt = 0; made = true; }
    if (typeof c.err !== "string") { c.err = ""; made = true; }
    if (typeof c.errAt !== "number") { c.errAt = 0; made = true; }
    if (made) saveCfg(c);
    return c;
  }
  function saveCfg(c) {
    try { localStorage.setItem(K_CFG, JSON.stringify(c)); } catch (e) {}
  }
  function mark(c, err) {
    c.err = err || "http";
    c.errAt = Date.now();
    c.tryAt = Date.now();
    saveCfg(c);
    paint();
  }

  /* ---------- الصورة ---------- */
  function floorOf(dev) { return num(dev) <= 4 ? "down" : "up"; }
  function ratesOf() {
    var r = readJSON(K_RATES, {}), out = { down: {}, up: {} };
    ["down", "up"].forEach(function (fl) {
      ["single", "double"].forEach(function (mo) {
        var v = r && r[fl + mo];
        out[fl][mo] = okNum(v) ? Number(v) : DEF_RATE[fl][mo];
      });
    });
    return out;
  }
  function pricesOf() {
    var pr = readJSON(K_PRICES, {}), ex = readJSON(K_EXTRA, []), out = [];
    if (pr && typeof pr === "object") {
      Object.keys(pr).forEach(function (n) {
        if (okNum(pr[n])) out.push({ name: n, price: Number(pr[n]) });
      });
    }
    if (Array.isArray(ex)) {
      ex.forEach(function (d) {
        if (d && d.name && okNum(d.price) && !out.some(function (o) { return o.name === d.name; })) {
          out.push({ name: String(d.name), price: Number(d.price) });
        }
      });
    }
    return out;
  }
  function snapshot(trim) {
    var now = Date.now();
    var timers = readJSON(K_TIMERS, {});
    if (!timers || typeof timers !== "object" || Array.isArray(timers)) timers = {};
    var rates = ratesOf();
    var watch = readJSON(K_WATCH, null);
    var ops = (watch && Array.isArray(watch.ops)) ? watch.ops : [];

    var devices = [], running = 0, stopped = 0;
    for (var d = 1; d <= 8; d++) {
      var e = timers[String(d)];
      var o = { n: d, state: "empty" };
      if (e && typeof e === "object" && num(e.start) > 0) {
        var stop = (e.stop === undefined || e.stop === null) ? null : num(e.stop);
        var cdEnd = (e.cd && e.cd.end) ? num(e.cd.end) : 0;
        var run = stop === null && !(cdEnd && cdEnd <= now + 2000);
        var fl = e.floor || floorOf(d);
        var mo = e.mode || "single";
        o.state = run ? "running" : "stopped";
        o.startedMs = num(e.start);
        o.startedAt = stamp(num(e.start));
        o.stoppedMs = stop;
        o.stoppedAt = stop ? stamp(stop) : null;
        o.mode = mo;
        o.modeLabel = LAB_MODE[mo] || mo;
        o.floor = fl;
        o.floorLabel = LAB_FLOOR[fl] || fl;
        o.rate = (rates[fl] && rates[fl][mo]) || 0;
        if (run) {
          running++;
          o.minutesSoFar = Math.floor((now - num(e.start)) / 60000);
          if (cdEnd) o.minutesLeft = Math.max(0, Math.round((cdEnd - now) / 60000));
        } else { stopped++; }
      }
      devices.push(o);
    }

    var opsOut = ops.slice(trim ? -5 : -OPS_MAX).map(function (op) {
      if (!op || typeof op !== "object") return null;
      var out = {
        at: stampSec(op.t),
        ts: num(op.t),
        kind: String(op.k || ""),
        label: LAB_OP[op.k] || String(op.k || ""),
        device: op.d ? String(op.d) : null
      };
      if (op.v !== undefined && op.v !== null && op.v !== "") out.value = op.v;
      return out;
    }).filter(Boolean);

    var snap = {
      schema: 1,
      build: BUILD,
      app: "EL ANKBOT - panel snapshot",
      at: iso(now),
      atLocal: stampSec(now),
      ms: now,
      tz: (function () {
        try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; }
      })(),
      utcOffsetMin: -new Date().getTimezoneOffset(),
      running: running,
      stopped: stopped,
      empty: 8 - running - stopped,
      rates: rates,
      round: readJSON(K_ROUND, "minute"),
      prices: pricesOf(),
      devices: devices,
      opsCount: ops.length,
      ops: opsOut
    };
    if (!trim) {
      snap.page = {
        lastModified: (function () { try { return document.lastModified; } catch (e) { return ""; } })(),
        guard: !!window.__ankWatch,
        reset: !!window.__ankReset,
        ua: (function () { try { return String(navigator.userAgent).slice(0, 180); } catch (e) { return ""; } })()
      };
      snap.watchState = {
        on: readCfg().on,
        file: readCfg().file,
        build: BUILD
      };
    }
    return snap;
  }

  /* ---------- الرفع ---------- */
  function b64(str) {
    var bytes, bin = "", i, CH = 0x8000;
    try { bytes = new TextEncoder().encode(str); } catch (e) {
      return btoa(unescape(encodeURIComponent(str)));
    }
    for (i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(bin);
  }

  function upload(force) {
    var c = readCfg();
    if (busy || !c.on || !c.tok) return;
    var now = Date.now();
    if (!force && now - c.tryAt < MIN_GAP) return;
    var content = b64(JSON.stringify(snapshot(false)));
    if (content.length > MAX_B64) content = b64(JSON.stringify(snapshot(true)));
    if (content.length > MAX_B64) { mark(c, "big"); return; }
    send(c, content, 0);
  }

  function send(c, content, depth) {
    busy = true;
    c.tryAt = Date.now();
    saveCfg(c);
    paint();
    var body = { message: "snapshot " + stampSec(Date.now()), content: content };
    if (c.sha) body.sha = c.sha;
    fetch(API + "/repos/" + c.repo + "/contents/" + c.file, {
      method: "PUT",
      cache: "no-store",
      headers: {
        "Authorization": "Bearer " + c.tok,
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (t) { return { status: res.status, text: t }; });
    }).then(function (r) {
      if (r.status === 200 || r.status === 201) {
        var sha = "";
        try { sha = String(JSON.parse(r.text).content.sha || ""); } catch (e) {}
        if (sha) c.sha = sha;
        c.okAt = Date.now();
        c.err = "";
        c.errAt = 0;
        busy = false;
        saveCfg(c);
        paint();
        return;
      }
      /* 409/422 معناها إن نسخة الملف اللي معانا بقت قديمة (اتعدّل من بره أو
         الصفحة اتقفلت في نص الرفع). بنحلّها من غير أي قراءة: نبدأ ملف خاص
         بالجهاز ده، وأول كتابة فيه بتنجح لأن الملف مش موجود. */
      if ((r.status === 409 || r.status === 422) && depth === 0) {
        c.sha = "";
        if (c.file === FILE) c.file = "snapshot-" + c.id + ".json";
        busy = false;
        saveCfg(c);
        send(c, content, 1);
        return;
      }
      busy = false;
      var e = "http";
      if (r.status === 401) e = "code";
      else if (r.status === 404) e = "repo";
      else if (r.status === 403) e = "denied";
      else if (r.status === 409 || r.status === 422) e = "conflict";
      mark(c, e);
    }).catch(function () {
      busy = false;
      mark(c, "net");
    });
  }

  /* ---------- متى نرفع ---------- */
  function fingerprint() {
    var timers = readJSON(K_TIMERS, {}), parts = [];
    if (timers && typeof timers === "object") {
      Object.keys(timers).sort().forEach(function (d) {
        var e = timers[d] || {};
        parts.push(d + ":" + num(e.start) + ":" + (e.stop === undefined || e.stop === null ? "" : num(e.stop)) +
          ":" + ((e.cd && e.cd.end) ? num(e.cd.end) : 0) + ":" + (e.mode || "") + ":" +
          (e.floor || "") + ":" + ((e.segs && e.segs.length) || 0));
      });
    }
    var w = readJSON(K_WATCH, null);
    var ops = (w && Array.isArray(w.ops)) ? w.ops : [];
    var last = ops.length ? ops[ops.length - 1] : null;
    parts.push("ops:" + ops.length + ":" + (last ? num(last.t) + ":" + last.k + ":" + last.d : ""));
    parts.push("r:" + JSON.stringify(readJSON(K_RATES, {})) + ":" + String(readJSON(K_ROUND, "minute")));
    parts.push("p:" + JSON.stringify(readJSON(K_PRICES, {})) + ":" + JSON.stringify(readJSON(K_EXTRA, [])));
    return parts.join("|");
  }

  function tick() {
    var c = readCfg();
    paintButton(c);
    if (!c.on || !c.tok) return;
    var now = Date.now(), f = fingerprint();
    if (f !== lastFP) {
      if (now - c.tryAt >= MIN_GAP) { lastFP = f; upload(true); }
      return;
    }
    if (c.err && now - c.tryAt >= RETRY) { upload(true); return; }
    if (now - c.okAt >= HEARTBEAT) upload(true);
  }

  /* ---------- الزرار ---------- */
  function buttonText() {
    var c = readCfg();
    if (!c.tok) return "الرفع من بعيد";
    return c.on ? "الرفع من بعيد · شغال" : "الرفع من بعيد · مقفول";
  }
  function paintButton(c) {
    try {
      var b = document.querySelector("[data-ank-remote-open]");
      if (!b) return;
      var t = buttonText();
      if (b.textContent !== t) b.textContent = t;
    } catch (e) {}
  }
  function injectButton() {
    var bars = document.querySelectorAll("#root div.ank-bar");
    if (!bars.length) return;
    var bar = bars[0];
    if (!bar) return;
    var b = bar.querySelector("[data-ank-remote-open]");
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.className = "ank-tbtn";
      b.setAttribute("data-ank-remote-open", "1");
      b.setAttribute("aria-label", "الرفع من بعيد");
      var anchor = bar.querySelector("[data-ank-watch-open]") || bar.querySelector("[data-ank-backup-open]");
      if (anchor && anchor.parentNode === bar) bar.insertBefore(b, anchor.nextSibling);
      else bar.appendChild(b);
    }
    var t = buttonText();
    if (b.textContent !== t) b.textContent = t;
  }

  /* ---------- الشاشة ---------- */
  function statusLine(c) {
    if (!c.tok) return { text: "لسه محتاج الكود", color: "#ffd166" };
    if (!c.on) return { text: "مقفول", color: "#8fa6c0" };
    if (busy) return { text: "بيترفع…", color: "#9fdcff" };
    if (c.err) return { text: "شغال، آخر محاولة فشلت", color: "#ff8fa8" };
    if (!c.okAt) return { text: "شغال، مستني أول رفع", color: "#9fdcff" };
    return { text: "شغال ✓", color: "#4cd97b" };
  }

  function renderOverlay() {
    if (!overlayEl) return;
    var c = readCfg();
    var st = statusLine(c);
    var h = '<div class="ank-wrap">';
    h += '<div class="ank-bar"><button type="button" class="ank-btn off" data-ank-remote-close="1">رجوع</button></div>';
    h += '<div class="ank-head" style="padding:0 0 4px"><div class="ank-logo">EL ANKBOT</div>' +
      '<div class="ank-sub">متابعة اللوحة من بعيد</div></div>';

    h += '<div class="ank-tab" style="margin-top:12px">';
    h += '<div class="ank-tl"><span>الحالة</span><span style="flex:1;text-align:left;color:' + st.color +
      ';font-weight:700">' + esc(st.text) + '</span></div>';
    h += '<div class="ank-tl"><span>آخر رفع ناجح</span><span style="flex:1;text-align:left;color:#cfe0f5">' +
      (c.okAt ? esc(stamp(c.okAt)) : "لسه محصلش") + '</span></div>';
    if (c.err) {
      h += '<div class="ank-tl"><span>آخر خطأ</span><span style="flex:1;text-align:left;color:#ff8fa8">' +
        esc((ERR_LABEL[c.err] || c.err) + (c.errAt ? " · " + stamp(c.errAt) : "")) + '</span></div>';
    }
    h += '<div class="ank-tl" style="border-bottom:0"><span>بيرفع في</span><span style="flex:1;text-align:left;color:#9fdcff;font-size:13px">' +
      esc(c.repo + " · " + c.file) + '</span></div>';
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">';
    h += '<button type="button" class="ank-btn" data-ank-remote-now="1"' + (c.tok ? "" : " disabled") + '>ارفع دلوقتي</button>';
    if (c.tok) {
      h += c.on
        ? '<button type="button" class="ank-btn off" data-ank-remote-off="1">وقّف الرفع</button>'
        : '<button type="button" class="ank-btn off" data-ank-remote-on="1">شغّل الرفع</button>';
    }
    h += '</div></div>';

    /* الكود */
    h += '<div class="ank-tab" style="margin-top:12px">';
    if (c.tok && !editing) {
      h += '<div class="ank-tl" style="border-bottom:0"><span>الكود</span>' +
        '<span style="flex:1;text-align:left;color:#cfe0f5;letter-spacing:2px">••••••••••</span></div>';
      h += '<div style="margin-top:10px"><button type="button" class="ank-btn off" data-ank-remote-change="1">غيّر الكود</button></div>';
    } else {
      h += '<div style="font-size:14px;color:#cfe0f5;line-height:1.6">الكود من جيت هب (مرة واحدة على جهاز المحل):</div>';
      h += '<input id="ank-remote-tok" type="password" dir="ltr" autocomplete="off" spellcheck="false" ' +
        'style="width:100%;box-sizing:border-box;min-height:44px;margin-top:8px;padding:6px 10px;border-radius:10px;' +
        'border:1.5px solid #3ab4ff;background:#fff;color:#111;font:inherit;font-size:15px;text-align:left" placeholder="github_pat_...">';
      h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">' +
        '<button type="button" class="ank-btn" data-ank-remote-save="1">حفظ</button>' +
        (c.tok ? '<button type="button" class="ank-btn off" data-ank-remote-cancel="1">إلغاء</button>' : '') +
        '</div>';
    }
    h += '</div>';

    h += '<p class="ank-note" style="margin-top:14px">الرفع اتجاه واحد: اللوحة بتبعت صورة من حالتها (الأجهزة ' +
      'والتايمرات والأسعار وآخر ٣٠ عملية) في مستودع خاص على حسابك انت. مفيش حاجة بترجع من المستودع للوحة، ' +
      'ومفيش أي تغيير في التايمرات أو الحساب أو الصوت.</p>';
    h += '<p class="ank-note">الكود بيتحفظ في المتصفح ده بس، ومش بيظهر تاني بعد الحفظ، ومش بيدخل في النسخ الاحتياطية.</p>';
    h += '</div>';
    overlayEl.innerHTML = h;
  }

  function paint() {
    try {
      if (overlayEl) renderOverlay();
      paintButton(readCfg());
    } catch (e) {}
  }
  function openOverlay() {
    if (overlayEl) return;
    overlayEl = document.createElement("div");
    overlayEl.id = "ank-remote";
    overlayEl.setAttribute("dir", "rtl");
    overlayEl.setAttribute("lang", "ar");
    overlayEl.style.cssText = "position:fixed;inset:0;top:0;left:0;right:0;bottom:0;z-index:9998;" +
      "background:#04070f;overflow-y:auto;-webkit-overflow-scrolling:touch";
    overlayEl.addEventListener("click", onClick);
    document.body.appendChild(overlayEl);
    renderOverlay();
    window.scrollTo(0, 0);
  }
  function closeOverlay() {
    if (overlayEl && overlayEl.parentNode) overlayEl.parentNode.removeChild(overlayEl);
    overlayEl = null;
    editing = false;
  }

  function onClick(ev) {
    var t = ev.target, act = null;
    while (t && t !== document) {
      if (t.getAttribute) {
        if (t.getAttribute("data-ank-remote-close") !== null) act = "close";
        else if (t.getAttribute("data-ank-remote-now") !== null) act = "now";
        else if (t.getAttribute("data-ank-remote-on") !== null) act = "on";
        else if (t.getAttribute("data-ank-remote-off") !== null) act = "off";
        else if (t.getAttribute("data-ank-remote-save") !== null) act = "save";
        else if (t.getAttribute("data-ank-remote-change") !== null) act = "change";
        else if (t.getAttribute("data-ank-remote-cancel") !== null) act = "cancel";
        if (act) break;
      }
      t = t.parentNode;
    }
    if (!act) return;
    ev.preventDefault();
    ev.stopPropagation();
    var c = readCfg();
    if (act === "close") { closeOverlay(); return; }
    if (act === "now") { upload(true); renderOverlay(); return; }
    if (act === "on") { c.on = 1; c.err = ""; saveCfg(c); lastFP = ""; upload(true); renderOverlay(); return; }
    if (act === "off") { c.on = 0; saveCfg(c); renderOverlay(); return; }
    if (act === "change") { editing = true; renderOverlay(); return; }
    if (act === "cancel") { editing = false; renderOverlay(); return; }
    if (act === "save") {
      var el = document.getElementById("ank-remote-tok");
      var v = el && el.value ? String(el.value) : "";
      v = v.replace(/^\s+|\s+$/g, "").replace(/^Bearer\s+/i, "");
      if (v.length < 20) {
        if (el) { el.value = ""; el.setAttribute("placeholder", "الكود مش مكتمل — الصقه كله"); }
        return;
      }
      c.tok = v;
      c.sha = "";
      c.err = "";
      c.okAt = 0;
      c.on = 1;
      saveCfg(c);
      if (el) el.value = "";
      editing = false;
      lastFP = "";
      upload(true);
      renderOverlay();
      return;
    }
  }

  /* ---------- تشغيل ---------- */
  function boot() {
    injectButton();
    setInterval(function () { try { injectButton(); } catch (e) {} }, 1500);
    try {
      new MutationObserver(function () { try { injectButton(); } catch (e) {} })
        .observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
    document.addEventListener("click", function (ev) {
      var t = ev.target;
      while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-remote-open"))) t = t.parentNode;
      if (!t || t === document) return;
      ev.preventDefault();
      ev.stopPropagation();
      openOverlay();
    }, true);
    tick();
    setInterval(function () { try { tick(); } catch (e) {} }, TICK);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
