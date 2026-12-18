/* EL ANKBOT - حارس الجهاز.
   وظيفته تلات حاجات:
   1) المزامنة بين الأجهزة اتشالت خلاص: بيمسح إعداداتها من المتصفح، ولو صفحة قديمة
      لسه محمّلة المزامنة بيمنعها تشتغل (window.__ankSync) ويشيل صندوقها من الشاشة.
   2) لو اللوحة مفتوحة في أكتر من نافذة على نفس الجهاز، بيحذّره: نافذة قديمة ممكن
      تكتب حالة أجهزة قديمة فوق الحالة الجديدة.
   3) بيسيب كل حاجة تانية زي ما هي: البيانات على الجهاز ده بس، والنسخ على النت شغال. */
(function () {
  "use strict";
  try { window.__ankSync = 1; } catch (e) {}          /* أي نسخة قديمة من 4-sync تخرج فورًا */

  var CFG = "ank-cloud.v1";
  var LIVE = "ank-panel-live.v1";

  /* ---------- 1) شيل المزامنة ---------- */
  function stripSync() {
    try {
      var c = JSON.parse(localStorage.getItem(CFG) || "null");
      if (c && typeof c === "object" && c.sync) {
        delete c.sync;
        localStorage.setItem(CFG, JSON.stringify(c));
      }
    } catch (e) {}
  }
  function removeSyncBox() {
    try {
      var ids = ["ank-sync-box", "ank-sync-h3"];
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
