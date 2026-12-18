/* EL ANKBOT - تنبيهات صاحب المحل.
   تنبيه قبل ما وقت جهاز يخلص، والشاشة تفضل مولعة طول ما في جهاز شغال،
   عشان تنبيه "خلص الوقت" اللي في البرنامج يلحق يرن قبل ما تنسى.
   بيقرا نفس مفاتيح البرنامج (ankbot:) ومش بيغيّر أي بيانات غير إعداداته هو. */
(function () {
  "use strict";
  if (window.__ankAlerts) return;
  window.__ankAlerts = 1;

  var PFX = "ankbot:";
  var K_TIMERS = "ank-timers.v2";
  var K_PHANTOM = "ank-phantom.v1";   /* أجهزة فتحت تايمر لوحدها (من 7-local-guard) */
  var K_CFG = "ank-alerts.v1";
  var K_ST = "ank-alert-state.v1";

  var TICK = 1000;

  var DEF = { warnMin: 1, sound: true, wake: true };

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
    var m = Number(o.warnMin);
    if (!(m === 0 || m === 0.5 || m === 1)) o.warnMin = DEF.warnMin;
    return o;
  }
  /* القيم القديمة (3/5/10 دقايق) بقت 30 ثانية أو دقيقة */
  function migrateCfg() {
    var c = readJSON(K_CFG, {});
    if (!c || typeof c !== "object" || c.warnMin == null) return;
    var m = Number(c.warnMin);
    if (!(m === 0 || m === 0.5 || m === 1)) setCfg({ warnMin: DEF.warnMin });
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
  var ac = null, beepEl = null, beepURL = null;
  var activeNodes = [], soundTimers = [], soundActive = false;

  function clearSoundUI() {
    var b = document.getElementById("ank-al-confirm");
    if (b) b.style.display = soundActive ? "inline-block" : "none";
    var w = slots && slots.warn && slots.warn.el;
    if (w) { var confirm = w.querySelector("[data-sound-confirm]"); if (confirm) confirm.style.display = soundActive ? "inline-block" : "none"; }
  }
  function stopSound() {
    soundActive = false;
    for (var i = 0; i < soundTimers.length; i++) clearTimeout(soundTimers[i]);
    soundTimers = [];
    for (var j = 0; j < activeNodes.length; j++) { try { activeNodes[j].stop(); } catch (e) {} }
    activeNodes = [];
    if (beepEl) { try { beepEl.pause(); beepEl.currentTime = 0; } catch (e) {} }
    clearSoundUI();
  }
  ["pointerdown", "click"].forEach(function (ev) {
    document.addEventListener(ev, function () { if (soundActive) stopSound(); }, true);
  });

  /* على الآيباد الصوت بيروح مع زرار السايلنت، إلا لو الصفحة عرّفت نفسها كصوت تشغيل */
  function playbackSession() {
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
  }

  /* نغمة قصيرة كملف صوت، بتتستخدم لو المتصفح رافض يشغّل الصوت من غير لمسة */
  function makeBeepURL() {
    try {
      var sr = 22050, dur = 0.4, n = Math.round(sr * dur), i, t, s, j, bin = "";
      var buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      function w(o, str) { for (var q = 0; q < str.length; q++) v.setUint8(o + q, str.charCodeAt(q)); }
      w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt ");
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      w(36, "data"); v.setUint32(40, n * 2, true);
      for (i = 0; i < n; i++) {
        t = i / sr;
        s = ((t * 980) % 1 < 0.5 ? 1 : -1) * 0.45 * Math.min(1, (n - i) / (sr * 0.05));
        v.setInt16(44 + i * 2, Math.round(s * 32767), true);
      }
      var bytes = new Uint8Array(buf);
      for (j = 0; j < bytes.length; j++) bin += String.fromCharCode(bytes[j]);
      return "data:audio/wav;base64," + btoa(bin);
    } catch (e) { return null; }
  }
  function primeBeep() {
    if (beepEl) return;
    beepURL = beepURL || makeBeepURL();
    if (!beepURL) return;
    try {
      beepEl = new Audio(beepURL);
      beepEl.preload = "auto";
      beepEl.volume = 0.9;
    } catch (e) { beepEl = null; }
  }
  function beepFallback() {
    primeBeep();
    if (!beepEl) return;
    try { beepEl.currentTime = 0; var pr = beepEl.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
  }

  function unlock() {
    playbackSession();
    primeBeep();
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
      g.gain.value = gain == null ? 0.3 : gain;
      o.connect(g); g.connect(ac.destination);
      var t0 = ac.currentTime + (at || 0);
      o.onended = function () { var i = activeNodes.indexOf(o); if (i >= 0) activeNodes.splice(i, 1); };
      activeNodes.push(o);
      o.start(t0); o.stop(t0 + dur);
    } catch (e) {}
  }
  function audioReady() {
    if (!ac) return false;
    if (ac.state === "suspended") { try { ac.resume(); } catch (e) {} }
    return ac.state === "running";
  }
  function alarm(kind) {
    if (!cfg().sound) return;
    stopSound();
    soundActive = true;
    clearSoundUI();
    playbackSession();
    unlock();
    var ready = audioReady();
    if (!ready) beepFallback();
    if (kind === "warn") {
      /* التنبيه بيتكرر ٣ مرات عشان يسمعه وهو بعيد عن التابلت */
      [0, 0.35, 0.7, 1.4, 1.75, 2.1].forEach(function (t) { tone(980, 0.2, t); });
      [2.8, 3.15, 3.5, 4.2, 4.55, 4.9].forEach(function (t) { tone(980, 0.2, t); });
      [5.6, 5.95, 6.3, 7.0, 7.35, 7.7].forEach(function (t) { tone(980, 0.2, t); });
      if (!ready) { soundTimers.push(setTimeout(beepFallback, 800)); soundTimers.push(setTimeout(beepFallback, 1600)); }
      try { if (navigator.vibrate) navigator.vibrate([200, 120, 200, 120, 200]); } catch (e) {}
    } else {
      [0, 0.5, 1.6, 2.1].forEach(function (t) { tone(620, 0.35, t, 0.3); });
      if (!ready) soundTimers.push(setTimeout(beepFallback, 800));
      try { if (navigator.vibrate) navigator.vibrate([500, 200, 500]); } catch (e) {}
    }
    clearSoundUI();
    soundTimers.push(setTimeout(stopSound, kind === "warn" ? 8200 : 2500));
  }

  /* ---------------- شريط فوق ----------------
     تنبيه وقت الجهاز، وله مكانه عشان ما يغطّاش على تنبيه "خلص الوقت" اللي في البرنامج. */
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
        if (a.soundConfirm) { b.setAttribute("data-sound-confirm", "1"); b.style.display = soundActive ? "inline-block" : "none"; }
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

  /* جهاز فتح تايمر لوحده (مش زبون): مفيش صفارة قبل الوقت ولا إعلان إنه شغال */
  function phantomSet() {
    try {
      var v = readJSON(K_PHANTOM, {});
      return (v && typeof v === "object" && !Array.isArray(v)) ? v : {};
    } catch (e) { return {}; }
  }
  function isPhantom(ph, n) {
    var t = readJSON(K_TIMERS, {}), e = t[String(n)], r = ph && ph[String(n)];
    return !!(r && e && Number(r.start) === Number(e.start));
  }

  function fmtLeft(ms) {
    if (ms < 60000) {
      var sec = Math.max(0, Math.round(ms / 1000));
      return sec <= 1 ? "ثانية" : sec + " ثانية";
    }
    var m = Math.round(ms / 60000);
    if (m <= 0) return "دقيقة";
    if (m < 60) return m + " د";
    var h = Math.floor(m / 60), r = m % 60;
    return h + " س" + (r ? " " + r + " د" : "");
  }

  function checkWarn(now) {
    var c = cfg(), mins = Number(c.warnMin) || 0;
    if (mins <= 0) { hideBanner("warn"); return; }
    var run = runningMap(), ph = phantomSet(), s = st(), hit = [], changed = false, n, key;
    for (n in run) {
      if (!Object.prototype.hasOwnProperty.call(run, n)) continue;
      if (isPhantom(ph, n)) continue;                 /* مفتوح لوحده: مفيش صوت */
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
      actions: [{ label: "تمام، الصوت وصل", soundConfirm: true, run: function () { stopSound(); hideBanner("warn"); } }],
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
    var c = cfg(), run = runningMap(), now = Date.now(), ph = phantomSet();
    var devs = Object.keys(run).map(function (n) {
      return "PS" + n + " (" + fmtLeft(run[n] - now) + (isPhantom(ph, n) ? " · مفتوح لوحده" : "") + ")";
    }).join(" · ");
    var h = '<div class="ank-wrap" style="max-width:560px;margin:0 auto;padding:18px 14px 44px;box-sizing:border-box">';
    h += '<h2 class="ank-h">التنبيهات</h2>';
    h += '<p class="ank-note" style="margin-top:0">تنبيه قبل ما وقت الجهاز يخلص، والشاشة تفضل مولعة.</p>';
    h += '<p class="ank-note" id="ank-al-live">' + (devs ? "شغال دلوقتي: " + devs : "مفيش أجهزة شغالة دلوقتي.") + "</p>";

    h += '<section class="ank-sec">';
    h += '<h3 class="ank-h3">فكّرني قبل ما الوقت يخلص</h3>';
    h += '<div class="ank-chips">';
    h += chip("مقفول", Number(c.warnMin) === 0, "warn", "0");
    h += chip("30 ثانية", Number(c.warnMin) === 0.5, "warn", "0.5");
    h += chip("دقيقة", Number(c.warnMin) === 1, "warn", "1");
    h += "</div>";

    h += '<h3 class="ank-h3">الشاشة تفضل مولعة</h3>';
    h += '<div class="ank-chips">';
    h += chip("شغال", !!c.wake, "wake", "1");
    h += chip("مقفول", !c.wake, "wake", "0");
    h += "</div>";
    h += '<p class="ank-note">عشان التنبيه يلحق يرن والشاشة مقفولة.</p>';

    h += '<div class="ank-bar" style="margin-top:14px">';
    h += '<button type="button" class="ank-btn off" data-a="test">جرّب الصوت</button>';
    h += '<button type="button" class="ank-btn off" id="ank-al-confirm" data-a="confirm-sound" style="display:none">تمام، سمعت الصوت</button>';
    h += "</div>";
    h += '<p class="ank-note" id="ank-al-snd">اضغط «تمام» أو أي مكان عشان الصوت يقف.</p>';
    h += "</section>";

    h += '<section class="ank-sec">';
    h += '<h3 class="ank-h3">أكواد QR</h3>';
    h += '<a class="ank-btn" href="/qr.html" target="_blank" rel="noopener">اطبع الأكواد</a>';
    h += "</section>";

    h += '<div class="ank-bar" style="margin-top:24px"><button type="button" class="ank-btn off" data-a="close">رجوع</button></div>';
    h += '<p class="ank-note">لازم الصفحة تفضل مفتوحة عشان التنبيه يرن.</p>';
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
    var run = runningMap(), now = Date.now(), ph = phantomSet();
    var devs = Object.keys(run).map(function (n) {
      return "PS" + n + " (" + fmtLeft(run[n] - now) + (isPhantom(ph, n) ? " · مفتوح لوحده" : "") + ")";
    }).join(" · ");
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
    if (act === "confirm-sound") { ev.preventDefault(); stopSound(); return; }
    if (act === "warn") { ev.preventDefault(); setCfg({ warnMin: Number(v) }); rerender(); return; }
    if (act === "wake") { ev.preventDefault(); setCfg({ wake: v === "1" }); checkWake(); rerender(); return; }
    if (act === "test") {
      ev.preventDefault();
      setCfg({ sound: true });
      unlock();
      alarm("warn");
      var sn = document.getElementById("ank-al-snd");
      if (sn) sn.textContent = "لو مسمعتش حاجة: ارفع صوت الجهاز، وشيل السايلنت. اضغط «تمام» أو أي مكان عشان الصوت يقف.";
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
    try { migrateCfg(); } catch (e) {}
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

  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.__ankAlertsApi = {
    cfg: cfg, setCfg: setCfg, running: runningMap, checkWarn: checkWarn,
    open: openPanel, close: closePanel, state: st, hide: hideBanner
  };
})();
