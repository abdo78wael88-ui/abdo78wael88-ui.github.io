/* EL ANKBOT - تقرير الشهر والمصاريف الثابتة.
   تقرير الشهر بيجمع سجل المبيعات ومصروفات الدرج اللي البرنامج حافظهم في أي شهر تختاره،
   وبيخصم منهم المصاريف الثابتة (إيجار، ميه، كهربا، وأي حاجة تانية) عشان يطلع صافي الربح.
   المصاريف الثابتة بتتكتب لكل شهر لوحده (إيجار، ميه، كهربا، وأي حاجة تانية)،
   وبتتخصم من الشهر بتاعها بس. لو غيّرت أرقام شهر، الشهور التانية مش بتتأثر.
   بيقرا الأرقام زي ما هي من غير ما يغيّر أي بيانات. */
(function () {
  "use strict";
  if (window.__ankMonthReport) return;
  window.__ankMonthReport = 1;

  var PFX = "ankbot:";
  var K_LOG = "ank-log.v2";
  var K_EXP = "ank-exp.v1";
  var K_MON = "ank-monthly.v1"; /* الشكل: { v: 2, months: { "YYYY-MM": [مصاريف الشهر] } } */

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
  function amtNum(x) {
    var s = String(x == null ? "" : x).replace(/[^\d.\-]/g, "");
    var n = Number(s);
    return isFinite(n) ? n : 0;
  }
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

  /* ---------- المصاريف الثابتة ---------- */
  var SEED = [
    { id: "fx-rent", name: "إيجار" },
    { id: "fx-water", name: "ميه" },
    { id: "fx-elec", name: "كهربا" }
  ];
  function newId() { return "fx" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function seedItems() {
    return SEED.map(function (s) { return { id: s.id, name: s.name, amt: "" }; });
  }
  function cleanItem(it) {
    return {
      id: it && it.id ? String(it.id) : newId(),
      name: it && it.name != null ? String(it.name) : "",
      amt: it && it.amt != null ? String(it.amt) : ""
    };
  }
  function cleanList(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.filter(function (it) { return it && typeof it === "object"; }).map(cleanItem);
  }
  function saveStore(st) {
    try { localStorage.setItem(PFX + K_MON, JSON.stringify(st)); } catch (e) {}
  }
  function monthKeysAll() {
    var seen = {}, keys = [];
    function add(k) { if (k && !seen[k]) { seen[k] = 1; keys.push(k); } }
    salesLog().forEach(function (e) { add(mkeyOf(e.at)); });
    expenseLog().forEach(function (e) { add(mkeyOf(e.at)); });
    add(mkeyOf(Date.now()));
    keys.sort();
    return keys;
  }
  /* بقرا مصاريف الشهور. لو لقيت الشكل القديم (لستة واحدة بتتطبق على كل شهر)
     بننسخها على كل شهر موجود مرة واحدة، عشان أرقام الشهور القديمة تفضل زي ما كانت. */
  function store() {
    var raw = null;
    try { raw = localStorage.getItem(PFX + K_MON); } catch (e) {}
    var v = null;
    if (raw != null) { try { v = JSON.parse(raw); } catch (e) { v = null; } }
    if (Array.isArray(v)) {
      var legacy = cleanList(v);
      var st = { v: 2, months: {} };
      monthKeysAll().forEach(function (k) { st.months[k] = legacy.map(cleanItem); });
      saveStore(st);
      return st;
    }
    if (v && typeof v === "object" && v.months && typeof v.months === "object") {
      var out = { v: 2, months: {} };
      Object.keys(v.months).forEach(function (k) { out.months[k] = cleanList(v.months[k]); });
      return out;
    }
    return { v: 2, months: {} };
  }
  /* أول مرة لشهر جديد: إيجار وميه وكهربا فاضيين. لو هو مسحهم، مش بنرجّعهم. */
  function monthlyItems(key) {
    var k = String(key || mkeyOf(Date.now()));
    var st = store();
    if (Object.prototype.hasOwnProperty.call(st.months, k)) return st.months[k];
    return seedItems();
  }
  /* هل الشهر ده اتكتبت له مصاريف فعلًا؟ (مش بس أسماء فاضية) */
  function monthTyped(key) {
    return Object.prototype.hasOwnProperty.call(store().months, String(key || mkeyOf(Date.now())));
  }
  function saveMonthly(key, items) {
    var k = String(key || mkeyOf(Date.now()));
    var st = store();
    st.months[k] = cleanList(items);
    saveStore(st);
  }
  function monthlyTotal(items) {
    var t = 0;
    (items || []).forEach(function (it) { t += amtNum(it.amt); });
    return t;
  }
  function monthlyNamed(items) {
    return (items || []).filter(function (it) {
      return String(it.name || "").trim() !== "" || amtNum(it.amt) !== 0;
    });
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
      drawer: 0, expenses: 0, fixed: 0, totalExp: 0, profit: 0,
      avg: 0, sessions: 0, longest: 0,
      fixedItems: [], dev: {}, drk: {}, days: {}, best: null, worst: null, topDev: null, topDrink: null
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
      st.drawer += amt;
      var k = dkey(e.at);
      var day = st.days[k] || (st.days[k] = { key: k, count: 0, revenue: 0, expenses: 0, play: 0, drinks: 0 });
      day.expenses += amt;
    });

    /* المصاريف الثابتة بتتكتب لكل شهر لوحده */
    var items = monthlyItems(key);
    st.fixedItems = monthlyNamed(items);
    st.fixedTyped = monthTyped(key);
    st.fixed = monthlyTotal(items);
    st.expenses = st.drawer;
    st.totalExp = st.drawer + st.fixed;
    st.profit = st.revenue - st.totalExp;

    var days = Object.keys(st.days).map(function (k) { return st.days[k]; });
    days.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
    st.dayList = days;
    st.count = days.length;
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

  function prevFixedHint(key) {
    var pk = shiftMonth(key, -1);
    var items = monthlyNamed(monthlyItems(pk));
    if (!items.length) return "";
    var parts = items.map(function (it) { return (it.name || "بدون اسم") + " " + money(amtNum(it.amt)); });
    return '<p class="ank-note">أرقام ' + esc(mlabel(pk)) + ": " + esc(parts.join(" · ")) + "</p>";
  }
  function fixedBlock(m) {
    var h = '<h3 class="ank-h3">المصاريف الثابتة · ' + esc(mlabel(m.key)) + '</h3>';
    if (!m.fixedTyped) {
      h += '<div class="ank-warn">لسه مكتبتش مصاريف ' + esc(mlabel(m.key)) + '. اكتب الإيجار والميه والكهربا، وصافي الربح هيتحسب بعدهم.</div>';
    } else {
      h += '<div class="ank-tab">';
      if (!m.fixedItems.length) {
        h += '<div class="ank-tl"><span>مفيش مصاريف ثابتة متسجلة</span><b>0 ج</b></div>';
      } else {
        m.fixedItems.forEach(function (it) {
          h += line(it.name || "بدون اسم", money(amtNum(it.amt)));
        });
        h += line("إجمالي المصاريف الثابتة في الشهر", money(m.fixed), "ank-ok");
      }
      h += "</div>";
    }
    h += '<div class="ank-bar"><button type="button" class="ank-btn" data-ank-mon="fixed">اكتب مصاريف ' + esc(mlabel(m.key)) + '</button></div>';
    h += prevFixedHint(m.key);
    h += '<p class="ank-note">المصاريف دي بتتكتب لكل شهر لوحده، وبتتخصم من الشهر بتاعها بس. لو غيّرت أرقام شهر، الشهور التانية مش بتتأثر.</p>';
    return h;
  }

  function html(key) {
    var m = buildMonth(key);
    var h = '<div class="ank-wrap">';
    h += '<div class="ank-bar"><button type="button" class="ank-btn off" data-ank-mon="close">رجوع</button></div>';
    h += '<div class="ank-head" style="padding:0 0 4px"><div class="ank-logo">EL ANKBOT</div>' +
      '<div class="ank-sub">تقرير الشهر</div></div>';
    h += pickerHTML(key);

    if (!m.count && !m.fixed) {
      h += '<div class="ank-warn">مفيش حركة في ' + esc(mlabel(key)) + ". أول ما تسجل بيع أو مصروف، هتلاقي حسابه هنا.</div>";
      var other = monthKeys().filter(function (k) { return k !== key; });
      if (other.length) {
        h += '<p class="ank-note">أقرب شهر فيه حركة: ' + esc(mlabel(other[0])) + "</p>";
        h += '<div class="ank-bar"><button type="button" class="ank-btn" data-ank-mon="jump" data-key="' +
          esc(other[0]) + '">افتح ' + esc(mlabel(other[0])) + "</button></div>";
      }
      h += fixedBlock(m);
      return h + "</div>";
    }

    if (!m.count) {
      h += '<div class="ank-warn">مفيش بيع مسجل في ' + esc(mlabel(key)) + "، بس فيه مصاريف ثابتة بتتحسب على الشهر.</div>";
    }

    h += '<h3 class="ank-h3">المبيعات</h3><div class="ank-cards">';
    h += stat("إجمالي المبيعات", money(m.revenue));
    h += stat("مبيعات الوقت", money(m.play));
    h += stat("مبيعات المشروبات", money(m.drinks));
    h += stat("الخصومات", money(m.discount));
    h += "</div>";

    h += '<h3 class="ank-h3">الحساب</h3><div class="ank-cards">';
    h += stat("المبيعات", money(m.revenue));
    h += stat("مصروفات الدرج", money(m.drawer));
    h += stat("المصاريف الثابتة", money(m.fixed));
    h += stat("إجمالي المصروف", money(m.totalExp));
    h += stat("صافي الربح", money(m.profit), m.profit < 0 ? "ank-bad" : "ank-ok");
    h += stat("عدد الأيام", String(m.count));
    h += stat("متوسط اليوم", money(Math.round(m.avg)));
    h += "</div>";
    if (!m.fixedTyped) {
      h += '<p class="ank-note">مصاريف الشهر الثابتة لسه مش مكتوبة، فصافي الربح فوق مش ناقص منه إيجار ولا ميه ولا كهربا.</p>';
    }

    if (m.count) {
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
        "<th>اليوم</th><th>جلسات</th><th>المبيعات</th><th>مصروف الدرج</th><th>صافي اليوم</th>" +
        "</tr></thead><tbody>";
      m.dayList.forEach(function (d) {
        h += "<tr><td>" + esc(dlabel(d.key)) + "</td><td>" + d.count + "</td><td>" + money(d.revenue) +
          "</td><td>" + money(d.expenses) + "</td><td>" + money(d.revenue - d.expenses) + "</td></tr>";
      });
      h += '</tbody><tfoot><tr><td>الإجمالي</td><td>' + m.sessions + "</td><td>" + money(m.revenue) +
        "</td><td>" + money(m.drawer) + "</td><td>" + money(m.revenue - m.drawer) + "</td></tr></tfoot></table></div>";
      h += '<p class="ank-note">صافي اليوم = مبيعات اليوم − مصروف الدرج. المصاريف الثابتة شهرية، فمش داخلة في الجدول ده.</p>';
    }

    h += fixedBlock(m);

    h += '<h3 class="ank-h3">تفاصيل</h3><div class="ank-tab">';
    h += line("جلسات في الشهر", String(m.sessions));
    h += line("أطول جلسة في الشهر", m.longest ? fmtDur(m.longest) : "—");
    if (m.topDev) h += line("جهاز " + m.topDev.dev + " · جلسات", String(m.topDev.sessions));
    h += "</div>";

    h += '<p class="ank-note">صافي الربح = المبيعات − مصروفات الدرج − المصاريف الثابتة. كل الأرقام من سجل المبيعات والمصروفات المحفوظ على الجهاز، والشهر بيتحسب من تاريخ الفاتورة.</p>';
    return h + "</div>";
  }

  /* ---------- شاشة المصاريف الثابتة ---------- */
  var FX_CSS =
    '#ank-monthly{position:fixed;top:0;left:0;right:0;bottom:0;inset:0;z-index:9999;background:#04070f;overflow-y:auto;-webkit-overflow-scrolling:touch}' +
    '#ank-monthly .ank-wrap{min-height:100%;box-sizing:border-box;padding-bottom:44px}' +
    '#ank-monthly .ank-fxrow{display:flex;align-items:center;gap:8px;margin:0 0 10px}' +
    '#ank-monthly .ank-fxrow input{font:inherit;font-size:16px;min-height:44px;padding:8px 12px;border-radius:10px;border:1.5px solid #3ab4ff;background:#fff;color:#111;box-sizing:border-box;min-width:0}' +
    '#ank-monthly .ank-fxname{flex:1 1 auto}' +
    '#ank-monthly .ank-fxamt{width:92px;flex:0 0 92px;text-align:center;direction:ltr}' +
    '#ank-monthly .ank-fxcur{color:#7fd0ff;font-size:14px}' +
    '#ank-monthly .ank-fxdel{flex:0 0 44px;width:44px;height:44px;border-radius:10px;border:1.5px solid #ff3d71;background:#2a1020;color:#ff9db4;font-size:20px;line-height:1;cursor:pointer}' +
    '#ank-monthly .ank-fxtotal b{font-size:18px}' +
    '#ank-monthly .ank-saved{font-size:12px;color:#7fd0ff;min-height:16px;margin:2px 0 0}' +
    '#ank-monthly .ank-empty{color:#8fa6c0;font-size:14px;margin:6px 0 12px}' +
    '@media (max-width:380px){#ank-monthly .ank-fxamt{width:76px;flex-basis:76px}}';

  function injectCss() {
    if (document.getElementById("ank-monthly-css")) return;
    var st = document.createElement("style");
    st.id = "ank-monthly-css";
    st.textContent = FX_CSS;
    document.head.appendChild(st);
  }

  var fxState = { key: null, items: null };
  function fxItems() {
    if (!fxState.items) fxState.items = monthlyItems(fxState.key);
    return fxState.items;
  }
  function fxSave(silent) {
    saveMonthly(fxState.key, fxState.items);
    var t = document.getElementById("ank-fxtotal");
    if (t) t.textContent = money(monthlyTotal(fxState.items));
    if (!silent) {
      var s = document.getElementById("ank-fxsaved");
      if (s) {
        s.textContent = "اتحفظ ✓";
        if (s.__t) clearTimeout(s.__t);
        s.__t = setTimeout(function () { s.textContent = ""; }, 1500);
      }
    }
    try { document.dispatchEvent(new CustomEvent("ank-monthly-changed")); } catch (e) {}
  }

  function fxRowHTML(it) {
    return '<div class="ank-fxrow" data-fxid="' + esc(it.id) + '">' +
      '<input class="ank-fxname" type="text" value="' + esc(it.name) + '" placeholder="اسم المصروف" aria-label="اسم المصروف" autocomplete="off">' +
      '<input class="ank-fxamt" type="text" inputmode="decimal" value="' + esc(it.amt) + '" placeholder="0" aria-label="المبلغ" autocomplete="off">' +
      '<span class="ank-fxcur">ج</span>' +
      '<button type="button" class="ank-fxdel" aria-label="امسح المصروف" title="امسح">&times;</button>' +
      "</div>";
  }

  function fxListHTML() {
    var items = fxItems();
    if (!items.length) return '<div class="ank-empty">مفيش مصاريف ثابتة. دوس «أضف مصروف» وزوّد اللي بتدفعه كل شهر.</div>';
    return items.map(fxRowHTML).join("");
  }

  function fxFillList() {
    var box = document.getElementById("ank-fxlist");
    if (box) box.innerHTML = fxListHTML();
    var t = document.getElementById("ank-fxtotal");
    if (t) t.textContent = money(monthlyTotal(fxItems()));
  }

  function openMonthly(key) {
    injectCss();
    var old = document.getElementById("ank-monthly");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    fxState.key = String(key || (state && state.key) || mkeyOf(Date.now()));
    fxState.items = monthlyItems(fxState.key);
    var el = document.createElement("div");
    el.id = "ank-monthly";
    el.setAttribute("dir", "rtl");
    el.setAttribute("lang", "ar");
    el.innerHTML =
      '<div class="ank-wrap">' +
        '<div class="ank-bar"><button type="button" class="ank-btn off" data-ankm="close">رجوع</button></div>' +
        '<div class="ank-head" style="padding:0 0 4px"><div class="ank-logo">EL ANKBOT</div>' +
          '<div class="ank-sub">مصاريف ' + esc(mlabel(fxState.key)) + '</div></div>' +
        '<p class="ank-note">إيجار المحل، الميه، الكهربا، وأي حاجة بتدفعها في ' + esc(mlabel(fxState.key)) + '. الأرقام دي بتتحسب على الشهر ده بس، ومش بتغيّر أي شهر تاني. سيب المبلغ فاضي لو مش عايزه يتحسب.</p>' +
        '<div id="ank-fxlist">' + fxListHTML() + "</div>" +
        '<div class="ank-bar"><button type="button" class="ank-btn" data-ankm="add">أضف مصروف</button>' +
          '<button type="button" class="ank-btn off" data-ankm="copy">زي الشهر اللي فات</button></div>' +
        '<div class="ank-tab ank-fxtotal" style="margin-top:10px">' +
          '<div class="ank-tl"><span>إجمالي مصاريف ' + esc(mlabel(fxState.key)) + '</span><b id="ank-fxtotal">' +
            esc(money(monthlyTotal(fxState.items))) + "</b></div>" +
        "</div>" +
        '<div class="ank-saved" id="ank-fxsaved"></div>' +
        '<p class="ank-note">التغيير بيتحفظ على طول في الشهر ده. صافي ربح الشهر = المبيعات − مصروفات الدرج − مصاريف الشهر الثابتة.</p>' +
      "</div>";

    el.addEventListener("click", onFxClick);
    el.addEventListener("input", onFxInput);
    el.addEventListener("change", onFxInput);
    document.body.appendChild(el);
    window.scrollTo(0, 0);
    el.scrollTop = 0;
  }

  function closeMonthly() {
    var el = document.getElementById("ank-monthly");
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function rowOf(node) {
    var t = node;
    while (t && t !== document && !(t.getAttribute && t.getAttribute("data-fxid"))) t = t.parentNode;
    return t && t !== document ? t : null;
  }

  function onFxClick(ev) {
    var t = ev.target;
    var btn = t && t.getAttribute ? t.closest("[data-ankm]") : null;
    if (btn) {
      ev.preventDefault();
      var act = btn.getAttribute("data-ankm");
      if (act === "close") { closeMonthly(); return; }
      if (act === "copy") {
        var pk = shiftMonth(fxState.key, -1);
        var prev = monthlyNamed(monthlyItems(pk));
        if (!prev.length) return;
        var names = fxState.items.map(function (it) { return String(it.name || "").trim(); });
        prev.forEach(function (p) {
          var i = names.indexOf(String(p.name || "").trim());
          if (i >= 0) fxState.items[i].amt = String(p.amt);
          else fxState.items.push({ id: newId(), name: p.name, amt: String(p.amt) });
        });
        fxSave();
        fxFillList();
        return;
      }
      if (act === "add") {
        fxState.items.push({ id: newId(), name: "", amt: "" });
        fxSave();
        fxFillList();
        var rows = document.querySelectorAll("#ank-fxlist .ank-fxrow");
        var last = rows[rows.length - 1];
        if (last) { var inp = last.querySelector(".ank-fxname"); if (inp) inp.focus(); }
        return;
      }
    }
    var del = t && t.getAttribute && t.closest ? t.closest(".ank-fxdel") : null;
    if (del) {
      ev.preventDefault();
      var row = rowOf(del);
      if (!row) return;
      var id = row.getAttribute("data-fxid");
      fxState.items = fxState.items.filter(function (it) { return it.id !== id; });
      fxSave();
      fxFillList();
    }
  }

  function onFxInput(ev) {
    var t = ev.target;
    if (!t || !t.className) return;
    var row = rowOf(t);
    if (!row) return;
    var id = row.getAttribute("data-fxid");
    var it = null;
    for (var i = 0; i < fxState.items.length; i++) if (fxState.items[i].id === id) it = fxState.items[i];
    if (!it) return;
    if (t.className.indexOf("ank-fxname") >= 0) it.name = t.value;
    else if (t.className.indexOf("ank-fxamt") >= 0) {
      var clean = String(t.value).replace(/[^\d.]/g, "").replace(/^(\d*\.?\d*).*$/, "$1");
      if (clean !== t.value) {
        var pos = t.selectionStart;
        t.value = clean;
        try { t.setSelectionRange(Math.max(0, pos - 1), Math.max(0, pos - 1)); } catch (e) {}
      }
      it.amt = clean;
    } else return;
    fxSave();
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
    if (act === "fixed") { openMonthly(); return; }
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

  /* تعديل المصاريف الثابتة بيحدّث التقرير اللي ورا */
  document.addEventListener("ank-monthly-changed", function () {
    if (root()) render();
  });

  /* ---------- زراير في تاب البار بتاع البرنامج ---------- */
  function injectButton() {
    var bars = document.querySelectorAll("#root div.ank-bar");
    if (!bars.length) return;
    var bar = bars[0];
    if (!bar) return;
    if (!bar.querySelector("[data-ank-month-open]")) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ank-tbtn";
      b.setAttribute("data-ank-month-open", "1");
      b.setAttribute("aria-label", "تقرير الشهر");
      b.textContent = "تقرير الشهر";
      bar.appendChild(b);
    }
    if (!bar.querySelector("[data-ank-fixed-open]")) {
      var f = document.createElement("button");
      f.type = "button";
      f.className = "ank-tbtn";
      f.setAttribute("data-ank-fixed-open", "1");
      f.setAttribute("aria-label", "المصاريف الثابتة");
      f.textContent = "مصاريف ثابتة";
      bar.appendChild(f);
    }
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target;
    while (t && t !== document && !(t.getAttribute && (t.getAttribute("data-ank-month-open") || t.getAttribute("data-ank-fixed-open")))) t = t.parentNode;
    if (!t || t === document) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (t.getAttribute("data-ank-fixed-open")) openMonthly();
    else openMonth(null);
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
    html: html,
    fixed: {
      items: monthlyItems,
      total: monthlyTotal,
      open: openMonthly,
      close: closeMonthly,
      save: saveMonthly,
      store: store,
      reset: function (key) {
        var st = store();
        if (key) delete st.months[String(key)];
        else st.months = {};
        saveStore(st);
        fxState.items = null;
      }
    }
  };
})();
