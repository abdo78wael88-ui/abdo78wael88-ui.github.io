/* EL ANKBOT - تقرير الشهر. بيجمع سجل المبيعات والمصروفات اللي البرنامج حافظهم في أي شهر تختاره.
   بيقرا الأرقام زي ما هي من غير ما يغيّر أي بيانات. */
(function () {
  "use strict";
  if (window.__ankMonthReport) return;
  window.__ankMonthReport = 1;

  var PFX = "ankbot:";
  var K_LOG = "ank-log.v2";
  var K_EXP = "ank-exp.v1";

  var MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
  var DAYS = ["الأحد", "الاتنين", "التلاتا", "الأربعا", "الخميس", "الجمعة", "السبت"];

  function readJSON(k, dflt) {
    try {
      var raw = localStorage.getItem(PFX + k);
      if (raw == null) return dflt;
      var v = JSON.parse(raw);
      return v == null ? dflt : v;
    } catch (e) { return dflt; }
  }
  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function money(v) {
    var n = Math.round(num(v) * 100) / 100;
    return n + " ج";
  }
  function fmtDur(ms) {
    var m = Math.round(num(ms) / 60000);
    if (m <= 0) return "0 د";
    var h = Math.floor(m / 60), r = m % 60;
    if (!h) return r + " د";
    return h + " س" + (r ? " " + r + " د" : "");
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function dkey(ts) {
    var d = new Date(num(ts));
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function mkeyOf(ts) { return dkey(ts).slice(0, 7); }
  function mlabel(key) {
    var p = String(key).split("-");
    var mi = Number(p[1]) - 1;
    if (!(mi >= 0 && mi < 12)) return String(key);
    return MONTHS[mi] + " " + p[0];
  }
  function dlabel(key) {
    var p = String(key).split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    if (isNaN(d.getTime())) return String(key);
    return DAYS[d.getDay()] + " " + Number(p[2]) + "/" + Number(p[1]);
  }
  function shiftMonth(key, step) {
    var p = String(key).split("-");
    var y = Number(p[0]), m = Number(p[1]) - 1;
    if (!isFinite(y) || !isFinite(m)) return key;
    var d = new Date(y, m + step, 1);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }

  /* ---------- السجل والمصروفات زي ما البرنامج حافظهم ---------- */
  function salesLog() {
    var a = readJSON(K_LOG, []);
    if (!Array.isArray(a)) return [];
    return a.filter(function (e) { return e && e.at != null && dkey(e.at); });
  }
  function expenseLog() {
    var a = readJSON(K_EXP, []);
    if (!Array.isArray(a)) return [];
    return a.filter(function (e) { return e && e.at != null && dkey(e.at); });
  }

  function monthKeys() {
    var seen = {}, keys = [];
    function add(k) { if (k && !seen[k]) { seen[k] = 1; keys.push(k); } }
    salesLog().forEach(function (e) { add(mkeyOf(e.at)); });
    expenseLog().forEach(function (e) { add(mkeyOf(e.at)); });
    add(mkeyOf(Date.now()));
    keys.sort();
    keys.reverse();
    return keys;
  }

  function defaultKey() {
    var keys = monthKeys();
    var cur = mkeyOf(Date.now());
    for (var i = 0; i < keys.length; i++) if (keys[i] === cur) return cur;
    return keys.length ? keys[0] : cur;
  }

  /* ---------- حساب الشهر ---------- */
  function buildMonth(key) {
    var st = {
      key: key, count: 0, revenue: 0, play: 0, drinks: 0, discount: 0,
      expenses: 0, profit: 0, avg: 0, sessions: 0, longest: 0,
      dev: {}, drk: {}, days: {}, best: null, worst: null, topDev: null, topDrink: null
    };

    salesLog().forEach(function (e) {
      if (mkeyOf(e.at) !== key) return;
      var t = num(e.time), tot = num(e.total), disc = num(e.discount);
      var drinkAmt = tot - t + disc;
      st.revenue += tot;
      st.play += t;
      st.drinks += drinkAmt;
      st.discount += disc;
      st.sessions += 1;
      if (num(e.ms) > st.longest) st.longest = num(e.ms);

      var n = num(e.dev);
      var a = st.dev[n] || (st.dev[n] = { dev: n, ms: 0, sessions: 0, total: 0 });
      a.ms += num(e.ms);
      a.sessions += 1;
      a.total += tot;

      var dl = e.drinkList || {};
      Object.keys(dl).forEach(function (name) {
        var q = num(dl[name]);
        if (q <= 0) return;
        var d = st.drk[name] || (st.drk[name] = { name: name, qty: 0, money: 0 });
        d.qty += q;
      });

      var k = dkey(e.at);
      var day = st.days[k] || (st.days[k] = { key: k, count: 0, revenue: 0, expenses: 0, play: 0, drinks: 0 });
      day.count += 1;
      day.revenue += tot;
      day.play += t;
      day.drinks += drinkAmt;
    });

    expenseLog().forEach(function (e) {
      if (mkeyOf(e.at) !== key) return;
      var amt = num(e.amt);
      st.expenses += amt;
      var k = dkey(e.at);
      var day = st.days[k] || (st.days[k] = { key: k, count: 0, revenue: 0, expenses: 0, play: 0, drinks: 0 });
      day.expenses += amt;
    });

    var days = Object.keys(st.days).map(function (k) { return st.days[k]; });
    days.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
    st.dayList = days;
    st.count = days.length;
    st.profit = st.revenue - st.expenses;
    st.avg = st.count ? st.revenue / st.count : 0;

    if (days.length) {
      var sorted = days.slice().sort(function (a, b) { return b.revenue - a.revenue || (a.key < b.key ? -1 : 1); });
      st.best = sorted[0];
      st.worst = days.length > 1 ? sorted[sorted.length - 1] : null;
    }

    var devs = Object.keys(st.dev).map(function (k) { return st.dev[k]; });
    if (devs.length) {
      devs.sort(function (a, b) { return b.ms - a.ms || b.sessions - a.sessions || a.dev - b.dev; });
      st.topDev = devs[0];
      if (!(st.topDev.ms > 0) && !(st.topDev.sessions > 0)) st.topDev = null;
    }

    var drks = Object.keys(st.drk).map(function (k) { return st.drk[k]; });
    if (drks.length) {
      drks.sort(function (a, b) { return b.qty - a.qty || b.money - a.money || (a.name < b.name ? -1 : 1); });
      st.topDrink = drks[0];
      if (!(st.topDrink.qty > 0)) st.topDrink = null;
    }

    return st;
  }

  /* ---------- الشكل ---------- */
  function stat(label, value, cls) {
    return '<div class="ank-stat"><span>' + esc(label) + "</span><b" + (cls ? ' class="' + cls + '"' : "") + ">" + esc(value) + "</b></div>";
  }
  function stat2(label, main, sub, cls) {
    return '<div class="ank-stat"><span>' + esc(label) + "</span><b" + (cls ? ' class="' + cls + '"' : "") + ">" + esc(main) +
      (sub ? "<small>" + esc(sub) + "</small>" : "") + "</b></div>";
  }
  function line(label, value, cls) {
    return '<div class="ank-tl"><span>' + esc(label) + "</span><b" + (cls ? ' class="' + cls + '"' : "") + ">" + esc(value) + "</b></div>";
  }

  function pickerHTML(key) {
    var keys = monthKeys();
    if (keys.indexOf(key) < 0) keys.push(key);
    var opts = "";
    keys.forEach(function (k) {
      opts += '<option value="' + esc(k) + '"' + (k === key ? " selected" : "") + ">" + esc(mlabel(k)) + "</option>";
    });
    var h = '<div class="ank-bar" style="align-items:center;justify-content:center">' +
      '<button type="button" class="ank-tbtn" data-ank-mon="prev">السابق</button>' +
      '<b class="ank-monlab">' + esc(mlabel(key)) + "</b>" +
      '<button type="button" class="ank-tbtn" data-ank-mon="next">التالي</button>' +
      "</div>";
    h += '<div class="ank-field ank-monpick"><span>شهر تاني</span><select data-ank-mon="pick">' + opts + "</select></div>";
    return h;
  }

  function html(key) {
    var m = buildMonth(key);
    var h = '<div class="ank-wrap">';
    h += '<div class="ank-bar"><button type="button" class="ank-btn off" data-ank-mon="close">رجوع</button></div>';
    h += '<div class="ank-head" style="padding:0 0 4px"><div class="ank-logo">EL ANKBOT</div>' +
      '<div class="ank-sub">تقرير الشهر</div></div>';
    h += pickerHTML(key);

    if (!m.count) {
      h += '<div class="ank-warn">مفيش حركة في ' + esc(mlabel(key)) + ". أول ما تسجل بيع أو مصروف، هتلاقي حسابه هنا.</div>";
      var other = monthKeys().filter(function (k) { return k !== key; });
      if (other.length) {
        h += '<p class="ank-note">أقرب شهر فيه حركة: ' + esc(mlabel(other[0])) + "</p>";
        h += '<div class="ank-bar"><button type="button" class="ank-btn" data-ank-mon="jump" data-key="' +
          esc(other[0]) + '">افتح ' + esc(mlabel(other[0])) + "</button></div>";
      }
      return h + "</div>";
    }

    h += '<h3 class="ank-h3">المبيعات</h3><div class="ank-cards">';
    h += stat("إجمالي المبيعات", money(m.revenue));
    h += stat("مبيعات الوقت", money(m.play));
    h += stat("مبيعات المشروبات", money(m.drinks));
    h += stat("الخصومات", money(m.discount));
    h += "</div>";

    h += '<h3 class="ank-h3">الحساب</h3><div class="ank-cards">';
    h += stat("المصروفات", money(m.expenses));
    h += stat("الربح", money(m.profit), m.profit < 0 ? "ank-bad" : "ank-ok");
    h += stat("عدد الأيام", String(m.count));
    h += stat("متوسط اليوم", money(Math.round(m.avg)));
    h += "</div>";

    h += '<h3 class="ank-h3">أحسن وأضعف</h3><div class="ank-cards">';
    if (m.best) h += stat2("أحسن يوم", money(m.best.revenue), dlabel(m.best.key));
    else h += stat2("أحسن يوم", "—", "");
    if (m.worst) h += stat2("أضعف يوم", money(m.worst.revenue), dlabel(m.worst.key));
    else h += stat2("أضعف يوم", "—", "مفيش غير يوم واحد");
    h += stat2("أكتر جهاز", m.topDev ? "جهاز " + m.topDev.dev : "—",
      m.topDev ? fmtDur(m.topDev.ms) + " · " + m.topDev.sessions + " جلسة" : "");
    h += stat2("أكتر مشروب", m.topDrink ? m.topDrink.name + " × " + m.topDrink.qty : "—", "");
    h += "</div>";

    h += '<h3 class="ank-h3">أيام الشهر</h3>';
    h += '<div class="ank-scroll"><table class="ank-table"><thead><tr>' +
      "<th>اليوم</th><th>جلسات</th><th>المبيعات</th><th>المصروفات</th><th>الربح</th>" +
      "</tr></thead><tbody>";
    m.dayList.forEach(function (d) {
      h += "<tr><td>" + esc(dlabel(d.key)) + "</td><td>" + d.count + "</td><td>" + money(d.revenue) +
        "</td><td>" + money(d.expenses) + "</td><td>" + money(d.revenue - d.expenses) + "</td></tr>";
    });
    h += '</tbody><tfoot><tr><td>الإجمالي</td><td>' + m.sessions + "</td><td>" + money(m.revenue) +
      "</td><td>" + money(m.expenses) + "</td><td>" + money(m.profit) + "</td></tr></tfoot></table></div>";

    h += '<h3 class="ank-h3">تفاصيل</h3><div class="ank-tab">';
    h += line("جلسات في الشهر", String(m.sessions));
    h += line("أطول جلسة في الشهر", m.longest ? fmtDur(m.longest) : "—");
    if (m.topDev) h += line("جهاز " + m.topDev.dev + " · جلسات", String(m.topDev.sessions));
    h += "</div>";

    h += '<p class="ank-note">الربح = المبيعات − المصروفات. كل الأرقام من سجل المبيعات والمصروفات المحفوظ على الجهاز، والشهر بيتحسب من تاريخ الفاتورة.</p>';
    return h + "</div>";
  }

  /* ---------- الشاشة ---------- */
  var state = { key: null };

  /* يخلي آخر التقرير ظاهر فوق شريط الطلبات اللي تحت */
  function fitBottom(el) {
    try {
      var bar = document.querySelector(".ank-ord-bar");
      var h = bar ? bar.getBoundingClientRect().height : 0;
      el.style.paddingBottom = (h > 0 ? Math.round(h) + 14 : 0) + "px";
    } catch (e) {}
  }

  function root() { return document.getElementById("ank-month"); }

  function render() {
    var el = root();
    if (!el) return;
    if (!state.key) state.key = defaultKey();
    el.innerHTML = html(state.key);
    fitBottom(el);
    el.scrollTop = 0;
  }

  function openMonth(key) {
    var old = root();
    if (old && old.parentNode) old.parentNode.removeChild(old);
    state.key = key || defaultKey();
    var el = document.createElement("div");
    el.id = "ank-month";
    el.setAttribute("dir", "rtl");
    el.setAttribute("lang", "ar");
    el.innerHTML = html(state.key);
    el.addEventListener("click", onClick, true);
    el.addEventListener("change", onChange);
    document.body.appendChild(el);
    fitBottom(el);
    window.scrollTo(0, 0);
    el.scrollTop = 0;
  }

  function closeMonth() {
    var el = root();
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function target(ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-mon"))) t = t.parentNode;
    return t && t !== document ? t : null;
  }

  function onClick(ev) {
    var t = target(ev);
    if (!t) return;
    var act = t.getAttribute("data-ank-mon");
    if (!act || act === "pick") return;
    ev.preventDefault();
    ev.stopPropagation();
    if (act === "close") { closeMonth(); return; }
    if (act === "prev") { state.key = shiftMonth(state.key, -1); render(); return; }
    if (act === "next") { state.key = shiftMonth(state.key, 1); render(); return; }
    if (act === "jump") {
      var k = t.getAttribute("data-key");
      if (k) { state.key = k; render(); }
    }
  }

  function onChange(ev) {
    var t = ev.target;
    if (!t || !t.getAttribute || t.getAttribute("data-ank-mon") !== "pick") return;
    if (t.value) { state.key = t.value; render(); }
  }

  /* ---------- زرار في تاب البار بتاع البرنامج ---------- */
  function injectButton() {
    var bars = document.querySelectorAll("#root div.ank-bar");
    if (!bars.length) return;
    var bar = bars[0];
    if (!bar || bar.querySelector("[data-ank-month-open]")) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "ank-tbtn";
    b.setAttribute("data-ank-month-open", "1");
    b.setAttribute("aria-label", "تقرير الشهر");
    b.textContent = "تقرير الشهر";
    bar.appendChild(b);
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-ank-month-open"))) t = t.parentNode;
    if (!t || t === document) return;
    ev.preventDefault();
    ev.stopPropagation();
    openMonth(null);
  }, true);

  var timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      try { injectButton(); } catch (e) {}
      try { var mo = root(); if (mo) fitBottom(mo); } catch (e) {}
    }, 250);
  }
  try {
    var obs = new MutationObserver(schedule);
    obs.observe(document.body, { childList: true, subtree: true });
  } catch (e) {}
  setInterval(schedule, 2000);
  schedule();

  /* للفحص بس */
  window.__ankMonthApi = {
    months: monthKeys,
    build: buildMonth,
    open: openMonth,
    close: closeMonth,
    html: html
  };
})();
