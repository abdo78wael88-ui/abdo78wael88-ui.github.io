/* EL ANKBOT - تنبيهات صاحب المحل.
   حاجتين:
   1) تنبيه قبل ما وقت جهاز يخلص، والشاشة تفضل مولعة طول ما في جهاز شغال،
      عشان تنبيه "خلص الوقت" اللي في البرنامج يلحق يرن قبل ما تنسى.
   2) تذكير لو الوردية لسه مفتوحة بعد آخر اليوم.
   بيقرا نفس مفاتيح البرنامج (ankbot:) ومش بيغيّر أي بيانات غير إعداداته هو. */
(function () {
  "use strict";
  if (window.__ankAlerts) return;
  window.__ankAlerts = 1;

  var PFX = "ankbot:";
  var K_TIMERS = "ank-timers.v2";
  var K_SHIFT = "ank-shift.v1";
  var K_CFG = "ank-alerts.v1";
  var K_ST = "ank-alert-state.v1";

  var TICK = 1000;
  var SHIFT_EVERY = 20 * 60 * 1000;      /* كل قد إيه يفكّرك تاني لو الوردية لسه مفتوحة */
  var OLD_SHIFT = 26 * 3600 * 1000;      /* وردية عدّت 26 ساعة = منسية */

  var DEF = { warnMin: 5, shiftHour: 1, sound: true, wake: true };

  /* ---------------- تخزين ---------------- */
  function readJSON(k, d) {
    try {
      var r = localStorage.getItem(PFX + k);
      if (r == null) return d;
      var v = JSON.parse(r);
      return v == null ? d : v;
    } catch (e) { return d; }
  }
  function writeJSON(k, v) {
    try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch (e) {}
  }
  function cfg() {
    var c = readJSON(K_CFG, {}), o = {}, k;
    for (k in DEF) o[k] = (c && c[k] != null) ? c[k] : DEF[k];
    return o;
  }
  function setCfg(patch) {
    var c = cfg(), k;
    for (k in patch) c[k] = patch[k];
    writeJSON(K_CFG, c);
  }
  function st() {
    var s = readJSON(K_ST, {});
    if (!s || typeof s !== "object") s = {};
    if (!s.warned || typeof s.warned !== "object") s.warned = {};
    return s;
  }
  function setSt(s) { writeJSON(K_ST, s); }

  /* ---------------- الصوت ---------------- */
  var ac = null;
  function unlock() {
    try {
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      ac = ac || new C();
      if (ac.state === "suspended") ac.resume();
    } catch (e) {}
  }
  ["pointerdown", "touchstart", "keydown"].forEach(function (ev) {
    document.addEventListener(ev, unlock, true);
  });
  function tone(freq, dur, at, gain) {
    if (!ac) return;
    try {
      var o = ac.createOscillator(), g = ac.createGain();
      o.type = "square";
      o.frequency.value = freq;
      g.gain.value = gain == null ? 0.22 : gain;
      o.connect(g); g.connect(ac.destination);
      var t0 = ac.currentTime + (at || 0);
      o.start(t0); o.stop(t0 + dur);
    } catch (e) {}
  }
  function alarm(kind) {
    if (!cfg().sound) return;
    unlock();
    if (kind === "warn") {
      [0, 0.35, 0.7, 1.4, 1.75, 2.1].forEach(function (t) { tone(980, 0.2, t); });
      try { if (navigator.vibrate) navigator.vibrate([200, 120, 200, 120, 200]); } catch (e) {}
    } else {
      [0, 0.5, 1.6, 2.1].forEach(function (t) { tone(620, 0.35, t, 0.25); });
      try { if (navigator.vibrate) navigator.vibrate([500, 200, 500]); } catch (e) {}
    }
  }

  /* ---------------- شرايط فوق وتحت ----------------
     فوق: تنبيه وقت الجهاز. تحت: تذكير الوردية.
     كل واحد ليه مكانه عشان ما يغطّوش على تنبيه "خلص الوقت" اللي في البرنامج. */
  var slots = {};
  var panelOpen = false;
  var deferredWarn = null;      /* تنبيه الوقت اللي جه واللوحة مفتوحة — بيظهر لما تقفل */

  function hideBanner(slot) {
    var b = slots[slot];
    if (b && b.el && b.el.parentNode) b.el.parentNode.removeChild(b.el);
    if (b) { b.el = null; clearTimeout(b.t); b.t = 0; }
  }

  function showBanner(slot, o) {
    if (panelOpen) {
      if (slot === "warn") deferredWarn = o;
      return;
    }
    hideBanner(slot);
    var box = document.createElement("div");
    box.id = "ank-al-banner-" + slot;
    box.setAttribute("role", "alert");
    box.setAttribute("dir", "rtl");
    var pos = slot === "warn"
      ? "top:0;left:0;right:0;border-bottom:3px solid #ffd400;box-shadow:0 8px 28px rgba(0,0,0,.6)"
      : "bottom:80px;left:8px;right:8px;border:2px solid #ffd400;border-radius:16px;box-shadow:0 8px 28px rgba(0,0,0,.7)";
    box.style.cssText = "position:fixed;" + pos + ";z-index:99997;background:" +
      (o.color || "#7a3d00") + ";color:#fff;padding:12px 14px 14px;text-align:center;font-family:inherit";

    var t = document.createElement("div");
    t.style.cssText = "font-size:19px;font-weight:900;letter-spacing:.5px";
    t.textContent = o.title;
    box.appendChild(t);

    (o.lines || []).forEach(function (s) {
      var d = document.createElement("div");
      d.style.cssText = "font-size:15px;margin-top:6px;opacity:.95";
      d.textContent = s;
      box.appendChild(d);
    });

    if (o.actions && o.actions.length) {
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;margin-top:10px;justify-content:center;flex-wrap:wrap";
      o.actions.forEach(function (a) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = a.label;
        b.style.cssText = "min-height:44px;padding:0 14px;font:inherit;font-size:15px;border-radius:10px;" +
          "cursor:pointer;border:1.5px solid #ffd400;" +
          (a.primary ? "background:#ffd400;color:#231a00;font-weight:700" : "background:#2a1c00;color:#ffe9a8");
        b.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          if (a.run) a.run();
        });
        row.appendChild(b);
      });
      box.appendChild(row);
    }

    document.body.appendChild(box);
    slots[slot] = { el: box, t: 0, ends: o.ends || null, opts: o };
    if (o.ms) {
      slots[slot].t = setTimeout(function () { hideBanner(slot); }, o.ms);
    }
  }

  /* ---------------- الأجهزة الشغالة ---------------- */
  function runningMap() {
    var t = readJSON(K_TIMERS, {}), now = Date.now(), m = {}, n, e, end;
    if (!t || typeof t !== "object") return m;
    for (n = 1; n <= 8; n++) {
      e = t[String(n)];
      if (!e || !e.cd) continue;
      end = Number(e.cd.end);
      if (!isFinite(end) || end <= now) continue;
      m[n] = end;
    }
    return m;
  }

  function fmtLeft(ms) {
    var m = Math.round(ms / 60000);
    if (m <= 0) return "أقل من دقيقة";
    if (m < 60) return m + " د";
    var h = Math.floor(m / 60), r = m % 60;
    return h + " س" + (r ? " " + r + " د" : "");
  }

  function checkWarn(now) {
    var c = cfg(), mins = Number(c.warnMin) || 0;
    if (mins <= 0) { hideBanner("warn"); return; }
    var run = runningMap(), s = st(), hit = [], changed = false, n, key;
    for (n in run) {
      if (!Object.prototype.hasOwnProperty.call(run, n)) continue;
      if (run[n] - now > mins * 60000) continue;
      key = n + "@" + run[n];
      if (s.warned[key]) continue;
      s.warned[key] = 1;
      changed = true;
      hit.push({ dev: Number(n), end: run[n] });
    }
    if (Object.keys(s.warned).length > 200) { s.warned = {}; changed = true; }
    if (changed) setSt(s);
    if (!hit.length) return;

    hit.sort(function (a, b) { return a.dev - b.dev; });
    var names = hit.map(function (h) { return "PS" + h.dev; }).join(" · ");
    alarm("warn");
    showBanner("warn", {
      title: "فاضل " + fmtLeft(hit[0].end - now),
      lines: [
        names + (hit.length > 1 ? " وقتهم هيخلص" : " وقته هيخلص"),
        "لو الزبون هيكمل، زوّد الوقت من الأجهزة."
      ],
      color: "#7a3d00",
      actions: [{ label: "تمام", run: function () { hideBanner("warn"); } }],
      ends: hit.map(function (h) { return h.end; }),
      ms: 120000
    });
  }

  /* الشرريط بيتشال لوحده أول ما وقت الجهاز يخلص (البرنامج بيطلع تنبيهه هو) */
  function tidyWarn(now) {
    var b = slots.warn;
    if (!b || !b.el || !b.ends || !b.ends.length) return;
    for (var i = 0; i < b.ends.length; i++) if (b.ends[i] > now) return;
    hideBanner("warn");
  }

  /* ---------------- الوردية ---------------- */
  function shiftStart() {
    var s = readJSON(K_SHIFT, null);
    if (!s || typeof s !== "object") return 0;
    var v = Number(s.start);
    return isFinite(v) && v > 0 ? v : 0;
  }
  function todayAt(hour) {
    var d = new Date();
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  }
  function fmtClock(ts) {
    var d = new Date(ts), h = d.getHours(), m = d.getMinutes(), h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return h12 + ":" + ("0" + m).slice(-2) + " " + (h < 12 ? "ص" : "م");
  }
  function openShiftTab() {
    var btns = document.querySelectorAll("#root button"), i, t;
    for (i = 0; i < btns.length; i++) {
      t = (btns[i].textContent || "").trim();
      if (t === "قفل الوردية") {
        try { btns[i].click(); } catch (e) {}
        return true;
      }
    }
    return false;
  }

  function shiftDue(now) {
    var c = cfg(), hour = Number(c.shiftHour);
    if (!(hour >= 0)) return null;
    var start = shiftStart();
    if (!start) return null;
    var boundary = todayAt(hour);
    if (now >= boundary && start < boundary) return { start: start, why: "day" };
    if (now - start > OLD_SHIFT) return { start: start, why: "old" };
    return null;
  }

  function checkShift(now) {
    var due = shiftDue(now);
    if (!due) { hideBanner("shift"); return; }
    var s = st();
    if (now < (Number(s.snoozeUntil) || 0)) return;
    if (now - (Number(s.lastShiftAt) || 0) < SHIFT_EVERY) return;
    s.lastShiftAt = now;
    setSt(s);

    alarm("shift");
    var hrs = Math.round((now - due.start) / 3600000);
    showBanner("shift", {
      title: "الوردية لسه مفتوحة",
      lines: [
        "فاتحة من " + fmtClock(due.start) + " · حوالي " + hrs + " ساعة",
        "اقفلها وانت لسه فاكر، عشان حساب اليوم يطلع صح."
      ],
      color: "#7d1b2f",
      actions: [
        {
          label: "قفل الوردية", primary: true,
          run: function () {
            hideBanner("shift");
            openShiftTab();
          }
        },
        {
          label: "بعد نص ساعة",
          run: function () {
            var s2 = st();
            s2.snoozeUntil = Date.now() + 30 * 60000;
            setSt(s2);
            hideBanner("shift");
          }
        },
        { label: "تمام", run: function () { hideBanner("shift"); } }
      ]
    });
  }

  /* ---------------- الوقت الفاضل على كارت كل جهاز ---------------- */
  function paintCards() {
    var run = runningMap(), now = Date.now();
    var btns = document.querySelectorAll("#root button"), i, b, sp, num, n, end, badge;
    for (i = 0; i < btns.length; i++) {
      b = btns[i];
      sp = b.querySelector("span");
      num = b.querySelector("b");
      if (!sp || !num) continue;
      if ((sp.textContent || "").trim() !== "PS") continue;
      n = (num.textContent || "").trim();
      badge = b.querySelector(".ank-rem");
      end = run[n];
      if (!end) {
        if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
        continue;
      }
      if (!badge) {
        badge = document.createElement("i");
        badge.className = "ank-rem";
        badge.style.cssText = "display:block;font-style:normal;font-size:12px;color:#7fd0ff;margin-top:2px";
        b.appendChild(badge);
      }
      badge.textContent = "باقي " + fmtLeft(end - now);
    }
  }

  /* ---------------- الشاشة تفضل مولعة ---------------- */
  var wl = null, wantWake = false;
  function releaseWake() {
    wantWake = false;
    if (wl) { try { wl.release(); } catch (e) {} wl = null; }
  }
  function acquireWake() {
    if (!wantWake || wl || !navigator.wakeLock) return;
    try {
      navigator.wakeLock.request("screen").then(function (s) {
        wl = s;
        if (s.addEventListener) s.addEventListener("release", function () { wl = null; });
      }).catch(function () {});
    } catch (e) {}
  }
  function checkWake() {
    var c = cfg(), any = Object.keys(runningMap()).length > 0;
    if (c.wake && any) { wantWake = true; acquireWake(); }
    else releaseWake();
  }
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) acquireWake();
  });

  /* ---------------- لوحة التنبيهات ---------------- */
  var OVERLAY = "ank-alerts";

  function chip(label, on, act, val) {
    return '<button type="button" class="ank-chip' + (on ? " on" : "") + '" data-a="' + act + '" data-v="' + val + '">' + label + "</button>";
  }

  function panelHTML() {
    var c = cfg(), run = runningMap(), now = Date.now();
    var devs = Object.keys(run).map(function (n) {
      return "PS" + n + " (" + fmtLeft(run[n] - now) + ")";
    }).join(" · ");
    var start = shiftStart();
    var shiftLine = start
      ? "الوردية الحالية فاتحة من " + fmtClock(start) + " · حوالي " + Math.round((now - start) / 3600000) + " ساعة"
      : "مفيش وردية مفتوحة.";

    var h = '<div class="ank-wrap" style="max-width:560px;margin:0 auto;padding:18px 14px 44px;box-sizing:border-box">';
    h += '<h2 class="ank-h">التنبيهات</h2>';
    h += '<p class="ank-note" id="ank-al-live">' + (devs ? "الأجهزة الشغالة دلوقتي: " + devs : "مفيش أجهزة شغالة دلوقتي.") + "</p>";

    h += '<section class="ank-sec">';
    h += '<h2 class="ank-h">وقت الجهاز</h2>';
    h += '<p class="ank-note">لما الوقت يخلص، البرنامج بيرن ويفضل مكتوب "خلص الوقت" لحد ما تدوس "تمام، شفت". وهنا كمان تنبيه قبلها بدقايق، والشاشة تفضل مولعة طول ما في جهاز شغال عشان التنبيه يلحق يرن.</p>';
    h += '<div class="ank-lab">فكّرني قبل ما الوقت يخلص بـ</div>';
    h += '<div class="ank-chips">';
    h += chip("مقفول", Number(c.warnMin) === 0, "warn", "0");
    h += chip("3 دقايق", Number(c.warnMin) === 3, "warn", "3");
    h += chip("5 دقايق", Number(c.warnMin) === 5, "warn", "5");
    h += chip("10 دقايق", Number(c.warnMin) === 10, "warn", "10");
    h += "</div>";
    h += '<div class="ank-lab">الشاشة تفضل مولعة</div>';
    h += '<div class="ank-chips">';
    h += chip("شغال", !!c.wake, "wake", "1");
    h += chip("مقفول", !c.wake, "wake", "0");
    h += "</div>";
    h += '<div class="ank-bar" style="margin-top:12px">';
    h += '<button type="button" class="ank-btn off" data-a="test">جرّب الصوت</button>';
    h += "</div>";
    h += "</section>";

    h += '<section class="ank-sec">';
    h += '<h2 class="ank-h">قفل الوردية</h2>';
    h += '<p class="ank-note">' + shiftLine + "</p>";
    h += '<div class="ank-lab">فكّرني أقفل الوردية الساعة</div>';
    h += '<div class="ank-chips">';
    h += chip("مقفول", Number(c.shiftHour) < 0, "shift", "-1");
    h += chip("12 ص", Number(c.shiftHour) === 0, "shift", "0");
    h += chip("1 ص", Number(c.shiftHour) === 1, "shift", "1");
    h += chip("2 ص", Number(c.shiftHour) === 2, "shift", "2");
    h += chip("3 ص", Number(c.shiftHour) === 3, "shift", "3");
    h += "</div>";
    h += '<p class="ank-note">لو الوردية لسه مفتوحة بعد الساعة دي، هيفضل فاكرك كل شوية لحد ما تقفلها.</p>';
    h += "</section>";

    h += '<section class="ank-sec">';
    h += '<h2 class="ank-h">كود QR لكل جهاز</h2>';
    h += '<p class="ank-note">كل جهاز له كود مطبوع. الزبون يمسحه بكاميرا الموبايل، تفتح صفحة الطلب على رقم الجهاز ده على طول، والطلب يوصلك هنا.</p>';
    h += '<a class="ank-btn" href="/qr.html" target="_blank" rel="noopener">افتح صفحة الأكواد للطباعة</a>';
    h += "</section>";

    h += '<div class="ank-bar" style="margin-top:24px"><button type="button" class="ank-btn off" data-a="close">رجوع</button></div>';
    h += '<p class="ank-note">التنبيهات دي بتشتغل والصفحة مفتوحة على الموبايل.</p>';
    h += "</div>";
    return h;
  }

  function rerender() {
    var el = document.getElementById(OVERLAY);
    if (!el) return;
    var sc = el.scrollTop;
    el.innerHTML = panelHTML();
    el.scrollTop = sc;
  }

  function openPanel() {
    var el = document.getElementById(OVERLAY);
    if (el) { rerender(); return; }
    el = document.createElement("div");
    el.id = OVERLAY;
    el.setAttribute("dir", "rtl");
    el.setAttribute("lang", "ar");
    el.style.cssText = "position:fixed;inset:0;top:0;left:0;right:0;bottom:0;z-index:100002;background:#04070f;overflow-y:auto;-webkit-overflow-scrolling:touch";
    el.innerHTML = panelHTML();
    el.addEventListener("click", onClick);
    document.body.appendChild(el);
    panelOpen = true;
    if (slots.warn && slots.warn.el) deferredWarn = slots.warn.opts || null;
    hideBanner("warn");
    hideBanner("shift");
    startPanelLive();
    try { window.scrollTo(0, 0); } catch (e) {}
    el.scrollTop = 0;
  }
  function closePanel() {
    var el = document.getElementById(OVERLAY);
    if (el && el.parentNode) el.parentNode.removeChild(el);
    panelOpen = false;
    stopPanelLive();
    var d = deferredWarn;
    deferredWarn = null;
    if (d && d.ends && d.ends.length) {
      var now = Date.now(), alive = false;
      for (var i = 0; i < d.ends.length; i++) if (d.ends[i] > now) alive = true;
      if (alive) showBanner("warn", d);
    }
  }

  /* سطر الحالة جوه اللوحة بيتحدّث لوحده */
  var liveT = 0;
  function panelLive() {
    var el = document.getElementById("ank-al-live");
    if (!el) return;
    var run = runningMap(), now = Date.now();
    var devs = Object.keys(run).map(function (n) { return "PS" + n + " (" + fmtLeft(run[n] - now) + ")"; }).join(" · ");
    el.textContent = devs ? "الأجهزة الشغالة دلوقتي: " + devs : "مفيش أجهزة شغالة دلوقتي.";
  }
  function startPanelLive() {
    if (liveT) return;
    liveT = setInterval(function () { try { panelLive(); } catch (e) {} }, 2000);
  }
  function stopPanelLive() {
    if (liveT) { clearInterval(liveT); liveT = 0; }
  }

  function onClick(ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-a"))) t = t.parentNode;
    if (!t || t === document) return;
    var act = t.getAttribute("data-a"), v = t.getAttribute("data-v");
    if (act === "close") { ev.preventDefault(); closePanel(); return; }
    if (act === "warn") { ev.preventDefault(); setCfg({ warnMin: Number(v) }); rerender(); return; }
    if (act === "wake") { ev.preventDefault(); setCfg({ wake: v === "1" }); checkWake(); rerender(); return; }
    if (act === "shift") { ev.preventDefault(); setCfg({ shiftHour: Number(v) }); rerender(); return; }
    if (act === "test") {
      ev.preventDefault();
      setCfg({ sound: true });
      unlock();
      alarm("warn");
      return;
    }
  }

  /* ---------------- زرار في تاب البار بتاع البرنامج ---------------- */
  function injectButton() {
    var bars = document.querySelectorAll("#root div.ank-bar");
    if (!bars.length) return;
    var bar = bars[0];
    if (!bar || bar.querySelector("[data-ank-alerts-open]")) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ank-tbtn";
    b.setAttribute("data-ank-alerts-open", "1");
    b.setAttribute("aria-label", "التنبيهات");
    b.textContent = "التنبيهات";
    bar.appendChild(b);
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-alerts-open"))) t = t.parentNode;
    if (!t || t === document) return;
    ev.preventDefault();
    ev.stopPropagation();
    openPanel();
  }, true);

  var injT = null;
  function schedule() {
    if (injT) return;
    injT = setTimeout(function () {
      injT = null;
      try { injectButton(); } catch (e) {}
    }, 250);
  }

  /* ---------------- التشغيل ---------------- */
  function boot() {
    try {
      var obs = new MutationObserver(schedule);
      obs.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
    setInterval(schedule, 2000);
    schedule();

    setInterval(function () {
      var now = Date.now();
      try { checkWarn(now); } catch (e) {}
      try { tidyWarn(now); } catch (e) {}
      try { checkWake(); } catch (e) {}
      try { paintCards(); } catch (e) {}
    }, TICK);

    setTimeout(function () { try { checkShift(Date.now()); } catch (e) {} }, 4000);
    setInterval(function () { try { checkShift(Date.now()); } catch (e) {} }, 20000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.__ankAlertsApi = {
    cfg: cfg, setCfg: setCfg, running: runningMap, checkWarn: checkWarn, checkShift: checkShift,
    open: openPanel, close: closePanel, state: st, hide: hideBanner
  };
})();
