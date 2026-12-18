/* Evolution 生物 復習アプリ */
(() => {
  "use strict";
  const D = window.EVO;
  const KEY = "evo-review-v1";
  const INTERVAL = [0, 1, 3, 7, 14, 30];          // 箱ごとの次の復習までの日数
  const $app = document.getElementById("app");

  // ---------- 索引 ----------
  const Q = {};          // no -> {q, th, ch}
  const ORDER = [];
  D.chapters.forEach(ch => ch.themes.forEach(th => th.qs.forEach(q => { Q[q.no] = { q, th, ch }; ORDER.push(q.no); })));
  const TERMS = [];      // {id, term, def, no}
  ORDER.forEach(no => Q[no].q.ex.forEach((e, i) => { if (e[0] === "term") TERMS.push({ id: no + "-" + i, term: e[1], def: e[2], no }); }));

  // ---------- 記録 ----------
  // q:問題の記録 t:用語 s:★印 log:日ごとの解答数 rep:サーバーに送れなかった誤りメモ
  // fs:文字の大きさ theme:画面の色 newLimit:1日の新しい問題の上限 chOpen:章の一覧を開くか（この3つは端末ごと）
  // exam:試験日（スマホとiPadで共有） swipe:スワイプで採点 wm:弱点マップの表示
  const DEF = () => ({ scope: "all", q: {}, t: {}, s: {}, log: {}, rep: [], tmode: "def", fs: "m", theme: "light", newLimit: 20, chOpen: false, exam: "", examTs: 0, swipe: "on", wm: "map" });
  let S = load();
  function load() {
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.q) return Object.assign(DEF(), s); } catch (e) {}
    return DEF();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }
  const today = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
  const dstr = d => new Date(d * 864e5).toISOString().slice(0, 10);

  // 0:要復習 1:今日はまだ 2:学習中 3:定着 / null:未学習
  function status(no) {
    const r = S.q[no]; if (!r) return null;
    if (r.box === 0) return 0;
    if (r.due <= today()) return 0;
    return r.box >= 3 ? 3 : 2;
  }
  function grade(rec, g) {          // g: 0=×, 1=△, 2=○
    const r = rec || { box: 0, due: 0, n: 0, miss: 0, first: today() };
    r.n++; r.last = today();
    if (g === 2) r.box = Math.min(5, r.box + 1);
    else if (g === 1) r.box = Math.max(1, Math.min(r.box, 2));
    else { r.box = 0; r.miss = (r.miss || 0) + 1; }
    r.due = today() + (g === 1 ? 1 : INTERVAL[r.box]);
    r.g = g; r.ts = Date.now();
    return r;
  }
  function logToday() { const k = dstr(today()); S.log[k] = (S.log[k] || 0) + 1; push("d" + k, { n: S.log[k] }); }

  // ---------- サーバー保存（Claude の db。使えないときはこの端末だけ） ----------
  // 文書：q<問題番号> / t<用語id> / s<問題番号>（★印） / d<日付>（その日の解答数） / meta（リセットした時刻）
  // 誤りメモは共有の reports コレクション（持ち主と Claude が読んで直す）
  const KINDS = ["q", "t", "s"];
  let COL = null, REP = null, REPORTS = null, SYNC = "local", resetAt = S.resetAt || 0;
  const chains = {}, gone = {};
  function push(id, body) {                      // 1文書ずつ順番に書く
    if (!COL) return;
    chains[id] = (chains[id] || Promise.resolve()).then(() => write(id, body));
  }
  async function write(id, body, tries = 0) {
    try { await COL.doc(id).set(body); }
    catch (e) {
      const c = e && e.code;
      if ((c === "unavailable" || c === "resource_exhausted") && tries < 3) {
        await new Promise(r => setTimeout(r, 1500 * (tries + 1) + Math.random() * 500));
        return write(id, body, tries + 1);
      }
      if (c === "revoked" || c === "not_granted") setSync("offline");
    }
  }
  function setSync(s) { SYNC = s; const b = document.getElementById("sync"); if (b) b.textContent = SYNC_TXT[s]; }
  const SYNC_TXT = {
    local: "記録：この端末だけに保存",
    loading: "記録：サーバーから読み込み中…",
    ok: "記録：サーバーに保存（スマホとパソコンで共有）",
    offline: "記録：サーバーにつながりません（この端末に保存して続けます）",
  };
  function mergeRemote(docs) {
    let changed = false;
    const meta = docs.find(d => d.id === "meta");
    const ra = meta ? (meta.data().resetAt || 0) : 0;
    if (ra > resetAt) {                            // ほかの端末でリセットされた
      resetAt = ra; S.resetAt = ra;
      for (const k of KINDS) for (const id in S[k]) if ((S[k][id].ts || 0) <= ra) { delete S[k][id]; changed = true; }
      for (const d in S.log) delete S.log[d];
    }
    for (const d of docs) {
      const id = d.id, v = d.data(); if (!v) continue;
      const k = id[0], key = id.slice(1);
      if (KINDS.includes(k)) {
        if ((v.ts || 0) <= resetAt) continue;
        if (gone[id] && (v.ts || 0) <= gone[id]) continue;     // 取り消して消した記録
        const loc = S[k][key];
        if (!loc || (v.ts || 0) > (loc.ts || 0)) { S[k][key] = Object.assign({}, v); changed = true; }
      } else if (id === "goal") {                  // 試験日
        if ((v.ts || 0) > (S.examTs || 0)) { S.exam = v.exam || ""; S.examTs = v.ts; changed = true; }
      } else if (k === "d") {
        if ((v.n || 0) > (S.log[key] || 0)) { S.log[key] = v.n; changed = true; }
      }
    }
    return changed;
  }
  async function uploadLocal(docs) {             // この端末にしかない記録・新しい記録を送る
    const remote = {}; docs.forEach(d => { remote[d.id] = d.data() || {}; });
    for (const k of KINDS) for (const key in S[k]) {
      const loc = S[k][key], r = remote[k + key];
      if (!loc.ts) loc.ts = Date.now();
      if (loc.ts <= resetAt) continue;
      if (!r || (r.ts || 0) < loc.ts) push(k + key, loc);
    }
    for (const key in S.log) if (!remote["d" + key] || (remote["d" + key].n || 0) < S.log[key]) push("d" + key, { n: S.log[key] });
    if (S.examTs && (!remote.goal || (remote.goal.ts || 0) < S.examTs)) push("goal", { exam: S.exam, ts: S.examTs });
    save();
  }
  async function initSync() {
    if (!window.claude || typeof window.claude.use !== "function") return;
    let db, user;
    try { [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]); } catch (e) { return; }
    if (!db || !user) return;
    let uid = null; try { uid = await user.id(); } catch (e) {}
    if (!uid) return;
    COL = db.collection("data/users/" + uid);
    REP = db.collection("reports");
    REP.onSnapshot(snap => {
      REPORTS = snap.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (b.ts || 0) - (a.ts || 0));
      if (!snap.metadata.fromCache && S.rep.length) {             // オフラインでためたメモを送る
        const list = S.rep; S.rep = []; save();
        list.forEach(r => REP.add(r).catch(() => { S.rep.push(r); save(); }));
      }
      if (view.name === "reports") render();
    }, () => { REP = null; REPORTS = null; });
    setSync("loading");
    let timer = setTimeout(() => { if (SYNC === "loading") setSync("offline"); }, 10000), first = true;
    COL.onSnapshot(snap => {
      const changed = mergeRemote(snap.docs);
      if (!snap.metadata.fromCache) {
        clearTimeout(timer);
        if (first) { first = false; uploadLocal(snap.docs); }
        if (SYNC !== "ok") setSync("ok");
      }
      if (changed) { save(); if (["home", "chapter", "result"].includes(view.name)) render(); }
    }, () => { clearTimeout(timer); setSync("offline"); });
  }
  async function resetServer() {
    resetAt = Date.now(); S.resetAt = resetAt;
    if (!COL) return;
    push("meta", { resetAt });
    try {
      const snap = await COL.get();
      for (const d of snap.docs) {
        if (d.id === "meta" || d.id === "goal") continue;   // 試験日は残す
        await chains[d.id];
        await COL.doc(d.id).delete().catch(() => {});
      }
    } catch (e) {}
  }

  // ---------- 範囲 ----------
  const inScope = no => S.scope === "all" || Q[no].q.kiso;
  function chaptersInScope() {
    if (S.scope === "all") return D.chapters.map(ch => ({ title: "第" + ch.n + "章", name: ch.name, themes: ch.themes.map(th => ({ th, nos: th.qs.map(q => q.no) })) }));
    return D.kisoChapters.map(([name, nos], i) => {
      const themes = [];
      nos.forEach(no => {
        const th = Q[no].th; let t = themes.find(x => x.th === th);
        if (!t) { t = { th, nos: [] }; themes.push(t); }
        t.nos.push(no);
      });
      return { title: "基礎" + (i + 1), name, themes };
    });
  }
  const scopeNos = () => ORDER.filter(inScope);

  // ---------- 共通 ----------
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const strip = h => h.replace(/<span class="ba"><\/span>/g, "").replace(/<[^>]+>/g, "");
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  function toast(msg) { const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 1600); }
  function top(title, back, right = "") {
    return `<div class="top">${back ? `<button class="back" data-act="${back}" aria-label="もどる">‹</button>` : ""}<h1>${title}</h1>${right}</div>`;
  }
  let view = { name: "home" };
  let keyHandler = null;
  let UNDO = null;       // 直前の採点の控え（取り消し用）。ほかの画面へ移ったら消す
  function go(v) { view = v; keyHandler = null; UNDO = null; render(); window.scrollTo(0, 0); }

  // ---------- ホーム ----------
  function counts(nos) {
    const c = { all: nos.length, due: 0, fresh: 0, learn: 0, done: 0 };
    nos.forEach(no => { const s = status(no); if (s === null) c.fresh++; else if (s === 0) c.due++; else if (s === 3) c.done++; else c.learn++; });
    return c;
  }
  function progBar(nos) {
    const c = counts(nos), w = n => (n / c.all * 100).toFixed(1) + "%";
    return `<div class="prog"><i class="p3" style="width:${w(c.done)}"></i><i class="p2" style="width:${w(c.learn)}"></i><i class="p0" style="width:${w(c.due)}"></i></div>`;
  }
  // 今日はじめて解いた問題数と、新しい問題の残り
  const newToday = () => ORDER.filter(no => S.q[no] && S.q[no].first === today()).length;
  // ---------- 試験日から1日の目標 ----------
  // 試験の7日前（残り3週間を切ったら3日前、1週間を切ったら前日）までに未学習を一度解き終える。
  // 目標＝今日の新しい問題＋今日すでに復習した問題＋まだ残っている復習
  function goal(nos) {
    if (!S.exam) return null;
    const t = today(), days = Math.floor(Date.parse(S.exam) / 864e5) - t;
    if (!isFinite(days)) return null;
    if (days <= 0) return { days };
    const newT = nos.filter(no => S.q[no] && S.q[no].first === t).length;
    const freshStart = nos.filter(no => !S.q[no]).length + newT;          // 今日の始まりの未学習
    const buf = days > 21 ? 7 : days > 7 ? 3 : 0;
    const perNew = freshStart ? Math.ceil(freshStart / Math.max(1, days - buf)) : 0;
    const rev = nos.filter(no => S.q[no] && S.q[no].last === t && S.q[no].first !== t).length;
    const due = nos.filter(no => status(no) === 0 && S.q[no].last !== t).length;
    const target = perNew + rev + due, done = Math.min(newT, perNew) + rev;
    return { days, buf, perNew, newT, rev, due, target, done, freshStart };
  }
  // 試験日があるときは、上限より目標が多ければ目標の数まで新しい問題を出す
  const limitToday = () => {
    if (!S.newLimit) return 0;
    const g = goal(scopeNos());
    return g && g.days > 0 ? Math.max(S.newLimit, g.perNew) : S.newLimit;
  };
  const newLeft = () => { const L = limitToday(); return L ? Math.max(0, L - newToday()) : Infinity; };
  function goalCard(nos) {
    const g = goal(nos); if (!g) return "";
    if (g.days <= 0) return `<div class="goal"><div class="gl"><b>${g.days === 0 ? "今日が試験日です。がんばって！" : "試験日が過ぎました"}</b><button class="link" data-act="settings">試験日を変える</button></div></div>`;
    const ok = g.done >= g.target, pct = g.target ? Math.min(100, g.done / g.target * 100) : 100;
    return `<div class="goal${ok ? " ok" : ""}"><div class="gl"><b>試験まで あと${g.days}日</b><span class="gn">${ok ? "今日の目標達成！" : `今日 ${g.done} / ${g.target}問`}</span></div>
      <div class="gb"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="gs">今日の目標：新しい問題 ${g.perNew}問（済 ${Math.min(g.newT, g.perNew)}）＋復習 ${g.rev + g.due}問（済 ${g.rev}）</div></div>`;
  }
  // ---------- 弱点マップ ----------
  // 正答率＝最後の答え合わせで ○=1、△=0.5、×=0 の平均（解いた問題だけ）
  function themeStats(nos) {
    let ans = 0, sc = 0, x = 0;
    nos.forEach(no => { const r = S.q[no]; if (!r) return; ans++; sc += r.g === 2 ? 1 : r.g === 1 ? .5 : 0; if (r.g === 0) x++; });
    return { n: nos.length, ans, x, rate: ans ? sc / ans : null };
  }
  const wlv = rate => rate === null ? "n" : rate >= .9 ? 4 : rate >= .75 ? 3 : rate >= .5 ? 2 : rate >= .25 ? 1 : 0;
  const pctTxt = rate => rate === null ? "未" : Math.round(rate * 100) + "%";
  function allThemes() {
    const out = [];
    chaptersInScope().forEach((ch, ci) => ch.themes.forEach((t, ti) => out.push({ ch, ci, ti, t, s: themeStats(t.nos) })));
    return out;
  }
  function weakest(n) {
    return allThemes().filter(x => x.s.ans >= 2 && x.s.rate < .75).sort((a, b) => a.s.rate - b.s.rate || b.s.x - a.s.x).slice(0, n);
  }
  // ×→△→未学習→○の順に出す（○しかなければ全部）
  function weakOrder(nos) {
    const key = no => { const r = S.q[no]; return !r ? 2 : r.g === 0 ? 0 : r.g === 1 ? 1 : 3; };
    const list = nos.filter(no => key(no) < 3);
    return (list.length ? list : nos).slice().sort((a, b) => key(a) - key(b));
  }
  function weakView() {
    const mode = S.wm || "map";
    let h = top("弱点マップ", "home") + `<div class="wrap">
      <div class="seg"><button data-wm="map" class="${mode === "map" ? "on" : ""}">章ごとの地図</button><button data-wm="list" class="${mode === "list" ? "on" : ""}">苦手な順</button></div>
      <div class="wkey">正答率${[["w0", "25%未満"], ["w1", "50%未満"], ["w2", "75%未満"], ["w3", "90%未満"], ["w4", "90%以上"], ["wn", "未学習"]].map(([c, l]) => `<span><i class="${c}"></i>${l}</span>`).join("")}</div>
      <p class="note" style="margin:4px 2px 0">テーマを押すと、×→△→未学習の順にそのテーマを解きます。正答率は最後の答え合わせ（○=1、△=0.5、×=0）の平均です。</p>`;
    if (mode === "map") {
      chaptersInScope().forEach((ch, ci) => {
        const cs = themeStats(ch.themes.flatMap(t => t.nos));
        h += `<div class="wch"><div class="wct">${esc(ch.title)}　${esc(ch.name)}<span>${pctTxt(cs.rate)}</span></div><div class="wtiles">`;
        ch.themes.forEach((t, ti) => {
          const s = themeStats(t.nos);
          h += `<button class="wt w${wlv(s.rate)}" data-wt="${ci}:${ti}"><b>${esc(t.th.no)}</b><span>${esc(t.th.name)}</span><em>${pctTxt(s.rate)}</em></button>`;
        });
        h += `</div></div>`;
      });
    } else {
      const list = allThemes().filter(x => x.s.ans).sort((a, b) => a.s.rate - b.s.rate || b.s.x - a.s.x);
      if (!list.length) h += `<p class="empty">まだ解いた問題がありません。</p>`;
      list.forEach(x => {
        h += `<button class="wrow" data-wt="${x.ci}:${x.ti}"><span class="wb w${wlv(x.s.rate)}">${pctTxt(x.s.rate)}</span><span class="wm">${esc(x.t.th.no)}　${esc(x.t.th.name)}<small>${esc(x.ch.title)}・解いた ${x.s.ans}/${x.s.n}問・いま× ${x.s.x}問</small></span><span style="color:var(--sub)">›</span></button>`;
      });
    }
    $app.innerHTML = h + "</div>";
  }
  const starred = nos => nos.filter(no => S.s[no] && S.s[no].on);
  const blankMissed = nos => nos.filter(no => S.q[no] && S.q[no].mb && S.q[no].mb.length && S.q[no].g < 2);
  const WD = "日月火水木金土";
  function streak() {
    let d = today(), n = 0;
    if (!S.log[dstr(d)]) d--;                       // 今日まだでも昨日まで続いていれば数える
    while (S.log[dstr(d)]) { n++; d--; }
    return n;
  }
  function calendar() {
    const t = today(), wd = new Date(t * 864e5).getUTCDay(), start = t - wd - 7 * 11;
    let cells = "";
    for (let d = start; d <= t; d++) {
      const n = S.log[dstr(d)] || 0, lv = n === 0 ? 0 : n < 10 ? 1 : n < 30 ? 2 : 3;
      cells += `<i class="l${lv}${d === t ? " td" : ""}" title="${dstr(d)}　${n}問"></i>`;
    }
    return `<div class="cal">${cells}</div>`;
  }
  function forecast(nos) {
    const t = today(), f = [0, 0, 0, 0, 0, 0, 0];
    nos.forEach(no => { const r = S.q[no]; if (!r) return; const k = r.box === 0 ? 0 : Math.max(0, r.due - t); if (k < 7) f[k]++; });
    const mx = Math.max(5, ...f);
    return `<div class="fc">${f.map((n, k) => `<div><b>${n}</b><i style="height:${Math.round(n / mx * 44)}px"></i><span>${k === 0 ? "今日" : k === 1 ? "明日" : WD[new Date((t + k) * 864e5).getUTCDay()]}</span></div>`).join("")}</div>`;
  }
  function home() {
    const nos = scopeNos(), c = counts(nos);
    const wrong = nos.filter(no => S.q[no] && S.q[no].g === 0).length;
    const tday = S.log[dstr(today())] || 0, left = newLeft(), nst = starred(nos).length, nbm = blankMissed(nos).length;
    const week = [0, 1, 2, 3, 4, 5, 6].reduce((a, k) => a + (S.log[dstr(today() - k)] || 0), 0);
    const freshN = Math.min(10, left, c.fresh);
    const lim = limitToday();
    const freshTxt = !c.fresh ? "全問を一度解きました" : left === 0 ? `今日の上限（${lim}問）まで解きました` : `未学習から${freshN}問`;
    const wk = weakest(3);
    const tab = S.htab || "main", nch = chaptersInScope().length;
    let h = top("Evolution 生物 復習アプリ", "", `<button class="gear" data-act="settings">設定</button>`);
    // スマホ：3つのタブで1画面に収める／iPad・パソコン：全部を2列で並べる
    h += `<div class="htabs">${[["main", "学習"], ["rec", "記録"], ["ch", `章から（${nch}章）`]].map(([k, l]) => `<button data-htab="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
    h += `<div class="wrap hw t-${tab}"><div class="hs hs-main">
      <div class="seg"><button data-scope="all" class="${S.scope === "all" ? "on" : ""}">全範囲 ${ORDER.length}問</button><button data-scope="kiso" class="${S.scope === "kiso" ? "on" : ""}">生物基礎 ${ORDER.filter(n => Q[n].q.kiso).length}問</button></div>
      ${goalCard(nos)}
      <div class="stats">
        <div class="stat due"><b>${c.due}</b><span>復習する</span></div>
        <div class="stat"><b>${c.fresh}</b><span>未学習</span></div>
        <div class="stat"><b>${c.learn}</b><span>学習中</span></div>
        <div class="stat"><b>${c.done}</b><span>定着</span></div>
      </div>
      ${progBar(nos)}
      <div class="legend"><span><i class="lg3"></i>定着</span><span><i class="lg2"></i>学習中</span><span><i class="lg0"></i>復習する</span><span>今日解いた数：${tday}</span></div>
      ${c.due ? `<button class="big blue" data-act="due">今日の復習をする<small>復習する問題 ${c.due}問（1回20問まで）</small></button>`
              : `<button class="big" data-act="fresh" ${freshN ? "" : "disabled"}>新しい問題をはじめる<small>${freshTxt}</small></button>`}
      <button class="big cram" data-act="cram">短期集中モード<small>「連続2回○」になるまで、その場でくり返す</small></button>
      <div class="grid4">
        <button class="btn" data-act="fresh" ${freshN ? "" : "disabled"}>新しい問題<small>${!c.fresh ? "全問済み" : left === 0 ? "今日は上限" : freshN + "問"}</small></button>
        <button class="btn" data-act="wrong" ${wrong ? "" : "disabled"}>まちがえた<small>${wrong}問</small></button>
        <button class="btn" data-act="blank" ${nbm ? "" : "disabled"}>×の空欄<small>${nbm}問</small></button>
        <button class="btn" data-act="starq" ${nst ? "" : "disabled"}>★の問題<small>${nst}問</small></button>
        <button class="btn" data-act="freq">頻出<small>10問</small></button>
        <button class="btn" data-act="random">ランダム<small>10問</small></button>
        <button class="btn" data-act="terms">用語カード<small>${TERMS.filter(t => inScope(t.no)).length}語</small></button>
        <button class="btn" data-act="search">さがす<small>用語・本文</small></button>
      </div></div>
      <div class="hs hs-rec"><div class="sec">学習の記録</div>
      <div class="wkrow"><button class="btn" data-act="weak">弱点マップ<small>${wk.length ? "苦手：" + wk.map(x => esc(x.t.th.name)).join("、") : "テーマごとの正答率"}</small></button>${S.exam ? "" : `<button class="btn" data-act="settings">試験日を入れる<small>1日の目標が出ます</small></button>`}</div>
      <div class="rec3"><div><b>${streak()}</b>日<span>続けている日数</span></div><div><b>${week}</b>問<span>この7日間</span></div><div><b>${newToday()}</b>${lim ? "/" + lim : ""}<span>今日の新規</span></div></div>
      <div class="calwrap">${calendar()}<div class="calk">12週間　少<i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i>多</div></div>
      <div class="sec2">これからの復習予定（問題数）</div>${forecast(nos)}
      <p class="note" id="sync" style="margin-top:14px">${SYNC_TXT[SYNC]}</p></div>
      <div class="hs hs-ch"><div class="sec">章から選ぶ（${nch}章）</div>`;
    chaptersInScope().forEach((ch, i) => {
      const cn = ch.themes.flatMap(t => t.nos), cc = counts(cn);
      h += `<button class="chap" data-chap="${i}"><span class="no">${ch.title.replace("第", "第<br>").replace("基礎", "基礎<br>")}</span><span class="nm"><b>${esc(ch.name)}</b><span>${cn.length}問・定着 ${cc.done}・復習 ${cc.due}・未学習 ${cc.fresh}</span>${progBar(cn)}</span></button>`;
    });
    h += `</div></div>`;
    $app.innerHTML = h;
  }

  // ---------- 設定 ----------
  function settings() {
    const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-set="${k}:${v}" class="${String(S[k]) === String(v) ? "on" : ""}">${l}</button>`).join("")}</div>`;
    const g = goal(scopeNos());
    const gtxt = !S.exam ? "試験日を入れると、ホームに「今日の目標」が出ます。"
      : !g ? "日付を読み取れませんでした。"
      : g.days <= 0 ? "試験日が今日か、過ぎています。"
      : `試験まであと${g.days}日。${S.scope === "kiso" ? "生物基礎" : "全範囲"}の未学習 ${g.freshStart}問を、${g.buf ? `試験の${g.buf}日前` : "試験の前日"}までに解き終えるには、1日 <b>${g.perNew}問</b>の新しい問題が必要です。`;
    let h = top("設定", "home") + `<div class="wrap">
      <div class="sec">試験日（1日の目標を計算します）</div>
      <div class="exrow"><input type="date" id="examIn" class="search" value="${esc(S.exam || "")}"><button class="btn" data-act="examclr" ${S.exam ? "" : "disabled"}>消す</button></div>
      <p class="note">${gtxt}<br>最後の数日は復習だけにできるように計算します。下の上限より目標が多いときは、目標の数まで新しい問題を出します。試験日はスマホとiPadで共有されます。</p>
      <div class="sec">スワイプで採点</div>${seg("swipe", [["on", "使う"], ["off", "使わない"]])}
      <p class="note">問題や用語カードを指で右へはらうと○、左へはらうと×。答えを見る前にはらうと、答えが出ます。</p>
      <div class="sec">文字の大きさ</div>${seg("fs", [["m", "標準"], ["l", "大"], ["xl", "特大"], ["x2", "超特大"], ["x3", "最大"]])}
      <div class="sec">画面の色</div>${seg("theme", [["light", "明るい"], ["dark", "暗い（夜用）"], ["auto", "端末に合わせる"]])}
      <div class="sec">1日に解く新しい問題の上限</div>${seg("newLimit", [[10, "10問"], [20, "20問"], [30, "30問"], [0, "上限なし"]])}
      <p class="note">新しい問題を一度に進めすぎると、数日後に復習がたまります。1日20問くらいが続けやすい目安です。今日の新しい問題：${newToday()}問</p>
      <p class="note">スワイプ・文字の大きさ・画面の色・上限は、この端末だけの設定です。</p>
      <div class="sec">記録</div>
      <p class="note" id="sync" style="font-weight:700;color:var(--ink)">${SYNC_TXT[SYNC]}</p>
      <p class="note">claude.ai で開くと、記録はあなた専用の場所に保存され、ほかの人には見えません。○は1→3→7→14→30日後、△は翌日、×はその回のうちにもう一度出ます。</p>
      <button class="btn wide" data-act="reports">誤りメモの一覧</button>
      <button class="btn wide" data-act="backup">記録の引っ越し・リセット</button>
      </div>`;
    $app.innerHTML = h;
    document.getElementById("examIn").addEventListener("change", e => setExam(e.target.value));
  }
  function setExam(v) {
    S.exam = v || ""; S.examTs = Date.now(); save();
    push("goal", { exam: S.exam, ts: S.examTs });
    toast(S.exam ? "試験日を入れました" : "試験日を消しました");
    settings();
  }

  // ---------- 誤りメモ ----------
  function sendReport(no, text) {
    const r = { no, text: text.slice(0, 1000), ts: Date.now(), day: dstr(today()) };
    if (REP) REP.add(r).catch(() => { S.rep.push(r); save(); });
    else { S.rep.push(r); save(); }
  }
  function reportsView() {
    const list = (REPORTS || []).concat(S.rep.map((r, i) => Object.assign({ local: i }, r)));
    let h = top("誤りメモの一覧", "settings") + `<div class="wrap">
      <p class="note">問題の画面の「誤りをメモ」で書いたメモです。Claude に「Evolutionアプリの誤りメモを直して」と頼むと、メモを読んで問題・答え・解説（アプリとPDF）をまとめて直せます。${S.rep.length ? `<br>まだサーバーに送れていないメモが ${S.rep.length}件あります（つながったら自動で送ります）。` : ""}</p>`;
    if (!list.length) h += `<p class="empty">メモはまだありません。</p>`;
    list.forEach(r => {
      h += `<div class="rep"><div class="rh"><b>問題 ${esc(r.no)}</b><small>${esc(r.day || "")}${r.local !== undefined ? "・未送信" : ""}</small></div>
        <p>${esc(r.text || "")}</p>
        <div class="ra"><button class="link" data-one="${esc(r.no)}">問題を見る</button><button class="link" data-repdel="${r.local !== undefined ? "L" + r.local : esc(r.id)}">消す</button></div></div>`;
    });
    $app.innerHTML = h + "</div>";
  }

  // ---------- 見た目（文字の大きさ・画面の色） ----------
  const mq = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  function applyLook() {
    const c = document.documentElement.classList;
    ["l", "xl", "x2", "x3"].forEach(k => c.toggle("fs-" + k, S.fs === k));
    c.toggle("fs-big", S.fs === "x2" || S.fs === "x3");   // 大きい文字のときはボタンの並びを減らす
    c.toggle("dark", S.theme === "dark" || (S.theme === "auto" && !!mq && mq.matches));
  }
  if (mq && mq.addEventListener) mq.addEventListener("change", applyLook);

  // ---------- 図の拡大 ----------
  function openZoom(src) {
    const z = document.createElement("div");
    z.className = "zoom";
    z.innerHTML = `<div class="zin"><img alt=""></div><button class="zx" aria-label="閉じる">×</button><p class="zh">図をタップで拡大・縮小／外側をタップで閉じる</p>`;
    z.querySelector("img").src = src;
    z.addEventListener("click", e => {
      if (e.target.tagName === "IMG") { e.target.classList.toggle("big"); return; }
      if (e.target.closest(".zin") && e.target.classList.contains("zin") === false) return;
      z.remove();
    });
    document.body.appendChild(z);
  }

  // ---------- 章 ----------
  function chapterView() {
    const ch = chaptersInScope()[view.i];
    const all = ch.themes.flatMap(t => t.nos), c = counts(all);
    let h = top(esc(ch.title + "　" + ch.name), "home");
    h += `<div class="wrap">${progBar(all)}
      <div class="grid2" style="margin-top:12px">
        <button class="btn" data-act="chall">この章を順に<small>${all.length}問</small></button>
        <button class="btn" data-act="chdue" ${c.due + c.fresh ? "" : "disabled"}>未学習と復習だけ<small>${c.due + c.fresh}問</small></button>
        <button class="btn" data-act="chcram" style="grid-column:1/-1">この章を短期集中<small>定着していない問題から10問を、連続2回○になるまで</small></button>
      </div>
      <div class="legend" style="margin-top:12px"><span><i class="lg3"></i>定着</span><span><i class="lgc2"></i>学習中</span><span><i class="lg0"></i>復習する</span><span><i class="lgn"></i>未学習</span></div>`;
    ch.themes.forEach((t, k) => {
      h += `<div class="theme"><button class="tt" data-theme="${k}"><span class="tno">${t.th.no}</span>${esc(t.th.name)}<span style="margin-left:auto;color:#999">›</span></button><div class="chips">`;
      t.nos.forEach(no => { const s = status(no); h += `<button class="chip ${s === null ? "" : "s" + (s === 0 ? 0 : s)}" data-one="${no}">${no}${S.s[no] && S.s[no].on ? "★" : ""}</button>`; });
      h += `</div></div>`;
    });
    $app.innerHTML = h + "</div>";
  }

  // ---------- 出題 ----------
  function start(nos, title, back = "home") {
    if (!nos.length) { toast("対象の問題がありません"); return; }
    go({ name: "quiz", queue: nos.slice(), i: 0, title, back, res: {}, requeued: {} });
  }

  // ---------- 短期集中モード ----------
  // 連続2回○で「その場で定着」。×は2問後、△は4問後、1回目の○は5問後にもう一度出す。
  // 長期の復習記録（間隔）を動かすのは、その回で最初に答えたときだけ。
  const CRAM_NEED = 2, CRAM_GAP = { 0: 2, 1: 4, 2: 5 };
  const notDone = no => status(no) !== 3;
  function cramTargets() {
    const nos = scopeNos();
    const list = [
      { k: "weak", name: "×と△の問題", nos: nos.filter(no => S.q[no] && S.q[no].g < 2) },
      { k: "due", name: "今日の復習", nos: nos.filter(no => status(no) === 0) },
      { k: "nd", name: "定着していない問題", nos: nos.filter(notDone) },
      { k: "blank", name: "×の空欄がある問題", nos: blankMissed(nos) },
      { k: "star", name: "★の問題", nos: starred(nos) },
      { k: "freq", name: "頻出の問題", nos: nos.filter(no => Q[no].q.freq) },
    ];
    chaptersInScope().forEach((ch, i) => list.push({ k: "c" + i, name: ch.title + " " + ch.name, nos: ch.themes.flatMap(t => t.nos), chap: true }));
    return list;
  }
  function cramSetup() {
    const v = view, list = cramTargets();
    if (!v.k || !list.find(x => x.k === v.k && x.nos.length)) v.k = (list.find(x => x.nos.length) || list[0]).k;
    v.n = v.n || 10;
    let h = top("短期集中モード", "home") + `<div class="wrap">
      <p class="note">選んだ問題を、<b>それぞれ連続2回○</b>になるまで、この場でくり返し出します。×は2問あと、△は4問あと、1回目の○は5問あとにもう一度出ます。<br>長い間隔の復習の記録には、その回で最初に答えた結果だけが入ります。</p>
      <div class="sec">何を集中する？</div><div class="picks">`;
    list.forEach(x => {
      if (x.chap && !list[list.indexOf(x) - 1].chap) h += `</div><div class="sec">章から</div><div class="picks">`;
      h += `<button class="pick${v.k === x.k ? " on" : ""}" data-ck="${x.k}" ${x.nos.length ? "" : "disabled"}>${esc(x.name)}<small>${x.nos.length}問</small></button>`;
    });
    h += `</div><div class="sec">問題数</div><div class="seg">${[5, 10, 20].map(n => `<button data-cn="${n}" class="${v.n === n ? "on" : ""}">${n}問</button>`).join("")}</div>
      <button class="big blue" data-act="cramgo" style="margin-top:16px">はじめる</button></div>`;
    $app.innerHTML = h;
  }
  function cramStart(nos, title, back = "home", n = 10) {
    // 定着していない問題を優先し、その中はシャッフル
    const pickN = shuffle(nos.filter(notDone)).concat(shuffle(nos.filter(no => !notDone(no)))).slice(0, n);
    if (!pickN.length) { toast("対象の問題がありません"); return; }
    go({ name: "quiz", mode: "cram", queue: pickN.slice(), i: 0, title: "集中：" + title, back, res: {}, requeued: {}, streak: {}, tries: {}, mastered: [], total: pickN.length });
  }
  function renderBody(q) {
    return q.body.map(b => {
      if (b[0] === "p") return `<p class="qp${b[2] ? " hang" : ""}">${b[1]}</p>`;
      if (b[0] === "f") return `<figure><img src="${b[1]}" style="width:min(100%,${b[2]}px)" loading="lazy" alt=""></figure>`;
      if (b[0] === "tb") return table(b[1]);
      return "";
    }).join("");
  }
  function table(rows) {
    return `<div class="tbw"><table>${rows.map((r, i) => "<tr>" + r.map(c => i === 0 ? `<th>${c}</th>` : `<td>${c}</td>`).join("") + "</tr>").join("")}</table></div>`;
  }
  function renderEx(q, th) {
    let h = `<div class="ex">`;
    if (th.point) h += `<div class="pt"><b>POINT</b>${th.point}</div>`;
    h += `<div class="exa">` + q.ans.map(([l, a]) => (q.ans.length === 1 && l === "解答" ? "" : `<span class="lb">${esc(l)}</span>`) + `<span class="tx">${a}</span>`).join(" ") + `</div>`;
    let terms = [];
    const flush = () => { if (terms.length) { h += `<div class="terms">${terms.map(t => `<div><b>${t[1]}</b>：${t[2]}</div>`).join("")}</div>`; terms = []; } };
    q.ex.forEach(e => {
      if (e[0] === "term") { terms.push(e); return; }
      flush();
      if (e[0] === "p") {
        const t = strip(e[1]);
        const cls = /^[・①-⑳(（]/.test(t) ? "xp li" : (/^[=＝→]/.test(t) ? "xp eq" : "xp");
        h += `<p class="${cls}">${e[1]}</p>`;
      } else if (e[0] === "f") h += `<figure><img src="${e[1]}" style="width:min(100%,${e[2]}px)" loading="lazy" alt=""></figure>`;
      else if (e[0] === "tb") h += table(e[1]);
    });
    flush();
    return h + "</div>";
  }
  const STXT = { null: "未学習", 0: "復習する", 2: "学習中", 3: "定着" };
  function quiz() {
    const v = view, no = v.queue[v.i], { q, th } = Q[no];
    const st = status(no);
    const cram = v.mode === "cram";
    document.documentElement.classList.remove("sheet");
    // 左（qL）＝問題、右（qR）＝解答欄と解説。広い画面では2列に並び、それぞれの中だけがスクロールする
    const ub = UNDO ? `<button class="undo" data-act="undo" title="直前の採点を取り消す（Z）">↶ 取り消し</button>` : "";
    let h = cram
      ? top(esc(v.title), v.back, `${ub}<span class="cnt">定着 ${v.mastered.length} / ${v.total}</span>`) + `<div class="bar"><i style="width:${(v.mastered.length / v.total * 100).toFixed(1)}%"></i></div><div class="wrap qw"><div class="qL"><div class="pi">`
        + `<div class="cramst">連続○ <span class="dots">${[0, 1].map(k => `<i class="${(v.streak[no] || 0) > k ? "on" : ""}"></i>`).join("")}</span>　この回 ${(v.tries[no] || 0) + 1}回目　のこり ${v.total - v.mastered.length}問</div>`
      : top(esc(v.title), v.back, `${ub}<span class="cnt">${v.i + 1} / ${v.queue.length}</span>`) + `<div class="bar"><i style="width:${(v.i / v.queue.length * 100).toFixed(1)}%"></i></div><div class="wrap qw"><div class="qL"><div class="pi">`;
    h += `<div class="lv"><small>Level UP</small><span class="tno">${th.no}</span>${esc(th.name)}</div>`;
    const on = !!(S.s[no] && S.s[no].on), prevMiss = (S.q[no] && S.q[no].g < 2 && S.q[no].mb) || [];
    h += `<div class="qhead"><span class="qn">${no}</span>${q.freq ? `<span class="tag">頻出</span>` : ""}${q.kiso ? `<span class="tag k">生物基礎</span>` : ""}<span class="stmark">${STXT[st]}${S.q[no] ? `・${S.q[no].n}回目` : ""}</span><button class="star${on ? " on" : ""}" data-act="star" aria-label="★印">${on ? "★" : "☆"}</button></div>`;
    h += renderBody(q);
    if (q.src) h += `<div class="src">（${esc(q.src)}）</div>`;
    h += `</div></div><div class="qR"><div class="pi"><div class="ag">` + q.ans.map(([l, a], k) => {
      const wide = strip(a).length > 14 ? " wide" : "", pm = prevMiss.includes(l) ? " prev" : "";
      return `<div class="ac${wide}${pm}" data-k="${k}">${q.ans.length === 1 && l === "解答" ? "" : `<span class="al">${esc(l)}</span>`}<span class="qm">タップで答え</span><span class="av">${a}</span></div>`;
    }).join("") + `</div>`;
    h += `<div class="qtools"><p class="note tip">答えの欄をもう一度タップ →「×」印（まちがえた空欄）${prevMiss.length ? "／「前回×」は前に×をつけた空欄" : ""}</p><button class="link" data-act="memo">誤りをメモ</button></div>
      <div class="memo" id="memo" hidden><textarea id="memotx" rows="3" placeholder="例：イの答えは〜では？／問題文の「〜」は誤字"></textarea><div class="mb"><button class="btn" data-act="memono">やめる</button><button class="btn blue" data-act="memosend">メモを保存</button></div></div>`;
    h += `<button class="extoggle" data-act="ex">解説を見る</button></div></div>`;
    // 解説は別の枠：スマホ縦＝下から出るシート、横向き＝問題と入れ替わって全画面
    h += `<div id="ex" class="exs" hidden><div class="exbar"><b>解説　${no}</b><button data-act="ex">閉じる ✕</button></div>${renderEx(q, th)}</div>`;
    h += `</div><div class="dock"><div class="in" id="dock"></div></div>`;
    $app.innerHTML = h;
    // 空欄に答えを入れておく
    const map = {}; q.ans.forEach(([l, a], k) => { map[l] = k; });
    $app.querySelectorAll(".bk").forEach(b => {
      const k = map[b.dataset.l];
      if (k !== undefined) { b.dataset.k = k; b.querySelector(".ba").innerHTML = q.ans[k][1]; }
      else b.classList.add("nomap");
    });
    v.revealed = false; v.miss = new Set();
    dock();
    // スワイプ：答えの前＝答えを出す、答えの後＝右○・左×
    const act = dir => { if (!v.revealed) revealAll(); else doGrade(dir > 0 ? 2 : 0); };
    const info = dir => !v.revealed ? ["答え", "rv"] : dir > 0 ? ["○", "g2"] : ["×", "g0"];
    swipe($app.querySelector(".qL"), $app.querySelector(".qL .pi"), act, info);
    swipe(document.getElementById("ex"), document.getElementById("ex"), act, info);
    keyHandler = e => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!v.revealed) revealAll(); }
      else if (v.revealed && ["1", "2", "3"].includes(e.key)) doGrade(+e.key - 1);
      else if (e.key === "e" || e.key === "E") toggleEx();
      else if ((e.key === "z" || e.key === "Z" || e.key === "Backspace") && UNDO) { e.preventDefault(); undo(); }
    };
  }
  // ---------- スワイプ ----------
  let swipedAt = 0;
  function swipe(area, mover, act, info) {
    if (!area || !mover || S.swipe === "off") return;
    let id = null, sx = 0, sy = 0, dx = 0, on = false, badge = null;
    const TH = () => Math.min(110, window.innerWidth * .22);
    const reset = () => { id = null; mover.style.transform = ""; mover.style.transition = ""; if (badge) { badge.remove(); badge = null; } };
    area.addEventListener("pointerdown", e => {
      if (e.pointerType === "mouse" || !e.isPrimary) return;
      if (e.target.closest(".tbw,textarea,input,.memo,.exbar")) return;    // 表の横スクロールなどはそのまま
      id = e.pointerId; sx = e.clientX; sy = e.clientY; dx = 0; on = false;
    });
    area.addEventListener("pointermove", e => {
      if (e.pointerId !== id) return;
      const x = e.clientX - sx, y = e.clientY - sy;
      if (!on) {
        if (Math.abs(y) > 16 && Math.abs(y) >= Math.abs(x)) { reset(); return; }   // たてのスクロール
        if (Math.abs(x) < 16 || Math.abs(x) < Math.abs(y) * 1.5) return;
        on = true; mover.style.transition = "none";
      }
      dx = x;
      mover.style.transform = `translateX(${(x * .45).toFixed(1)}px)`;
      const [t, c] = info(x > 0 ? 1 : -1);
      if (!badge) { badge = document.createElement("div"); document.body.appendChild(badge); }
      badge.className = "swb " + c + (Math.abs(x) >= TH() ? " go" : "");
      badge.textContent = t;
      badge.style.opacity = Math.min(1, Math.abs(x) / TH()).toFixed(2);
    });
    area.addEventListener("pointerup", e => {
      if (e.pointerId !== id) return;
      const was = on, d = dx; reset();
      if (!was) return;
      swipedAt = Date.now();                      // このあとのタップ（click）は無視する
      if (Math.abs(d) >= TH()) act(d > 0 ? 1 : -1);
    });
    area.addEventListener("pointercancel", e => { if (e.pointerId === id) reset(); });
  }
  function hintSwipe() {
    if (S.swipe === "off" || !(window.matchMedia && matchMedia("(pointer:coarse)").matches) || (S.swh || 0) >= 3) return;
    S.swh = (S.swh || 0) + 1; save();
    toast("右へはらうと○、左へはらうと×");
  }
  // ---------- 採点の取り消し ----------
  function keepUndo(no, g) {
    const v = view, cp = o => o && Object.assign({}, o);
    UNDO = {
      no, g, day: dstr(today()), miss: v.miss ? [...v.miss] : [],
      rec: S.q[no] ? JSON.parse(JSON.stringify(S.q[no])) : null,
      view: Object.assign({}, v, { queue: v.queue.slice(), res: cp(v.res), requeued: cp(v.requeued), streak: cp(v.streak), tries: cp(v.tries), mastered: v.mastered && v.mastered.slice() }),
    };
  }
  function undo() {
    const u = UNDO; if (!u) return;
    UNDO = null;
    const id = "q" + u.no;
    if (u.rec) { S.q[u.no] = Object.assign(u.rec, { ts: Date.now() }); push(id, S.q[u.no]); }
    else {
      delete S.q[u.no]; gone[id] = Date.now();
      if (COL) chains[id] = (chains[id] || Promise.resolve()).then(() => COL.doc(id).delete().catch(() => {}));
    }
    if (S.log[u.day]) { S.log[u.day]--; push("d" + u.day, { n: S.log[u.day] }); }
    save();
    keyHandler = null; view = u.view; render(); window.scrollTo(0, 0);
    revealAll(); u.miss.forEach(k => toggleMiss(k));
    toast(`${u.no} の「${"×△○"[u.g]}」を取り消しました`);
  }
  function dock() {
    const d = document.getElementById("dock"); if (!d) return;
    const m = view.miss ? view.miss.size : 0, tot = Q[view.queue[view.i]].q.ans.length;
    const sug = m === 0 ? -1 : m >= tot ? 0 : 1, sg = g => g === sug ? " sug" : "";
    d.innerHTML = view.revealed
      ? `<button class="g0${sg(0)}" data-g="0">×<small>まちがえた</small></button><button class="g1${sg(1)}" data-g="1">△<small>${m ? `×の空欄 ${m}個` : "あやしい"}</small></button><button class="g2" data-g="2">○<small>できた</small></button>`
      : `<button class="reveal" data-act="reveal">答えをすべて見る</button>`;
  }
  function reveal(k) {
    $app.querySelectorAll(`[data-k="${k}"]`).forEach(x => x.classList.add("on"));
    const total = $app.querySelectorAll(".ac").length, on = $app.querySelectorAll(".ac.on").length;
    if (on === total && !view.revealed) { view.revealed = true; dock(); hintSwipe(); }
  }
  function toggleMiss(k) {
    const v = view; k = +k;
    if (v.miss.has(k)) v.miss.delete(k); else v.miss.add(k);
    $app.querySelectorAll(`[data-k="${k}"]`).forEach(x => x.classList.toggle("miss", v.miss.has(k)));
    dock();
  }
  function cellTap(k) {
    const cell = $app.querySelector(`.ac[data-k="${k}"]`);
    if (cell && cell.classList.contains("on")) toggleMiss(k); else reveal(k);
  }
  // 記録をつける（×の空欄も一緒に。○なら空欄の×は消す）
  function record(no, g) {
    const v = view, q = Q[no].q;
    S.q[no] = grade(S.q[no], g);
    S.q[no].mb = g < 2 && v.miss ? [...v.miss].sort((a, b) => a - b).map(k => q.ans[k][0]) : [];
    push("q" + no, S.q[no]);
  }
  function revealAll() {
    $app.querySelectorAll(".ac,.bk").forEach(x => { if (!x.classList.contains("nomap")) x.classList.add("on"); });
    const first = !view.revealed;
    view.revealed = true; dock();
    if (first) hintSwipe();
  }
  function toggleEx() {
    const ex = document.getElementById("ex"), b = $app.querySelector(".extoggle"); if (!ex) return;
    if (ex.hidden && !view.revealed) revealAll();
    ex.hidden = !ex.hidden; b.textContent = ex.hidden ? "解説を見る" : "問題にもどる";
    document.documentElement.classList.toggle("sheet", !ex.hidden);  // スマホでは下から出るシートにする
    if (!ex.hidden) ex.scrollTop = 0;
  }
  function cramGrade(g) {
    const v = view, no = v.queue[v.i];
    keepUndo(no, g);
    if (v.res[no] === undefined) { v.res[no] = g; record(no, g); }
    logToday(); save();
    v.tries[no] = (v.tries[no] || 0) + 1;
    v.streak[no] = g === 2 ? (v.streak[no] || 0) + 1 : 0;
    if (v.streak[no] >= CRAM_NEED) { v.mastered.push(no); toast(`${no} クリア！`); }
    else v.queue.splice(Math.min(v.queue.length, v.i + 1 + CRAM_GAP[g]), 0, no);
    v.i++;
    if (v.i >= v.queue.length) { keyHandler = null; view = { name: "result", res: v.res, title: v.title, back: v.back, cram: { tries: v.tries, total: v.total } }; render(); }
    else quiz();
    window.scrollTo(0, 0);
  }
  function doGrade(g) {
    if (view.mode === "cram") return cramGrade(g);
    const v = view, no = v.queue[v.i];
    keepUndo(no, g);
    record(no, g); logToday(); save();
    v.res[no] = v.res[no] === undefined ? g : v.res[no];
    if (g === 0 && !v.requeued[no]) { v.requeued[no] = 1; v.queue.push(no); }
    v.i++;
    if (v.i >= v.queue.length) { keyHandler = null; view = { name: "result", res: v.res, title: v.title, back: v.back }; render(); }
    else { quiz(); }
    window.scrollTo(0, 0);
  }

  // ---------- 結果 ----------
  function result() {
    const r = view.res, nos = Object.keys(r);
    const n = g => nos.filter(x => r[x] === g).length;
    const cr = view.cram;
    let h = top("おつかれさま", "home");
    h += `<div class="wrap res"><div style="font-size:20px;font-weight:700">${esc(view.title)}　${nos.length}問</div>`;
    if (cr) {
      const sum = nos.reduce((a, x) => a + (cr.tries[x] || 0), 0);
      const hard = nos.slice().sort((a, b) => (cr.tries[b] || 0) - (cr.tries[a] || 0));
      h += `<p style="margin:10px 0 4px;font-weight:700">全${cr.total}問を連続2回○にしました（のべ${sum}回）</p>
        <div class="sec">かかった回数（多い順）</div>
        <ul>${hard.map(x => `<li><button class="chip ${r[x] === 2 ? "s3" : r[x] === 1 ? "s2" : "s0"}" data-one="${x}">${x}</button><span class="tries">${cr.tries[x]}回</span></li>`).join("")}</ul>
        <p class="note">色は最初の答え合わせの結果です（青＝○、うす青＝△、黒＝×）。最初に×や△だった問題は、長い間隔の復習でも早めにまた出ます。</p>`;
    } else {
      h += `<div class="big3"><div><b>${n(2)}</b>○できた</div><div><b>${n(1)}</b>△あやしい</div><div><b>${n(0)}</b>×まちがえた</div></div>
      <ul>${nos.map(x => `<li><button class="chip ${r[x] === 2 ? "s3" : r[x] === 1 ? "s2" : "s0"}" data-one="${x}">${x}</button></li>`).join("")}</ul>
      <p class="note">最初の答え合わせの結果です。番号をタップすると、その問題をもう一度解けます。</p>
      ${n(0) + n(1) ? `<button class="big" data-act="again">×と△をもう一度</button><button class="big cram" data-act="againcram">×と△を短期集中で</button>` : ""}`;
    }
    h += `<button class="big blue" data-act="home">ホームへ</button>`;
    if (UNDO) h += `<button class="btn wide" data-act="undo" style="margin-top:12px">↶ 最後の採点（${esc(UNDO.no)} の「${"×△○"[UNDO.g]}」）を取り消す</button>`;
    $app.innerHTML = h + `</div>`;
    keyHandler = e => { if ((e.key === "z" || e.key === "Z" || e.key === "Backspace") && UNDO) { e.preventDefault(); undo(); } };
  }

  // ---------- 用語カード ----------
  function termStart() {
    const list = TERMS.filter(t => inScope(t.no));
    const due = list.filter(t => S.t[t.id] && S.t[t.id].due <= today());
    const fresh = shuffle(list.filter(t => !S.t[t.id]));
    const deck = shuffle(due).concat(fresh).slice(0, 20);
    if (!deck.length) { toast("今日の用語カードは終わりです"); return; }
    go({ name: "terms", deck, i: 0, flip: false, res: { 0: 0, 2: 0 } });
  }
  function terms() {
    const v = view, t = v.deck[v.i], def = S.tmode === "def";
    let h = top("用語カード", "home", `<span class="cnt">${v.i + 1} / ${v.deck.length}</span>`);
    h += `<div class="bar"><i style="width:${(v.i / v.deck.length * 100).toFixed(1)}%"></i></div><div class="wrap">
      <div class="seg"><button data-tmode="def" class="${def ? "on" : ""}">説明 → 用語</button><button data-tmode="term" class="${def ? "" : "on"}">用語 → 説明</button></div>
      <div class="card" data-act="flip">
        <div class="k">${def ? "この説明にあてはまる用語は？" : "この用語の意味は？"}</div>
        <div class="front${def ? " def" : ""}">${def ? t.def : t.term}</div>
        ${v.flip ? `<div class="back${def ? "" : " def"}">${def ? t.term : t.def}</div>` : `<div class="hint">タップして答えを見る</div>`}
      </div>
      <p class="note">出てきた問題：<button class="link" data-one="${t.no}">${t.no}（${esc(Q[t.no].th.name)}）</button></p></div>
      <div class="dock"><div class="in">${v.flip
        ? `<button class="g0" data-tg="0">×<small>わからなかった</small></button><button class="g2" data-tg="2">○<small>わかった</small></button>`
        : `<button class="reveal" data-act="flip">答えを見る</button>`}</div></div>`;
    $app.innerHTML = h;
    const card = $app.querySelector(".card");
    swipe(card, card, dir => { if (!v.flip) { v.flip = true; terms(); } else termGrade(dir > 0 ? 2 : 0); },
      dir => !v.flip ? ["答え", "rv"] : dir > 0 ? ["○", "g2"] : ["×", "g0"]);
    keyHandler = e => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!v.flip) { v.flip = true; terms(); } }
      else if (v.flip && (e.key === "1" || e.key === "3")) termGrade(e.key === "1" ? 0 : 2);
    };
  }
  function termGrade(g) {
    const v = view, t = v.deck[v.i];
    S.t[t.id] = grade(S.t[t.id], g); push("t" + t.id, S.t[t.id]); save();
    v.res[g]++;
    if (g === 0 && !t.again) v.deck.push(Object.assign({}, t, { again: 1 }));
    v.i++; v.flip = false;
    if (v.i >= v.deck.length) { toast(`用語カード終了：○${v.res[2]}　×${v.res[0]}`); go({ name: "home" }); }
    else terms();
  }

  // ---------- 検索 ----------
  let INDEX = null;
  function buildIndex() {
    INDEX = ORDER.map(no => {
      const { q, th } = Q[no];
      const body = q.body.map(b => b[0] === "p" ? strip(b[1]) : b[0] === "tb" ? b[1].flat().map(strip).join(" ") : "").join("");
      const ans = q.ans.map(a => strip(a[1])).join("・");
      const ex = q.ex.map(e => e[0] === "p" ? strip(e[1]) : e[0] === "term" ? strip(e[1]) + "：" + strip(e[2]) : "").join("");
      return { no, th: th.name, body, ans, ex };
    });
  }
  function searchView() {
    let h = top("さがす", "home") + `<div class="wrap"><input class="search" id="sq" type="search" placeholder="例：ATP、アロステリック、腎臓" value="${esc(view.qstr || "")}"><div id="hits"></div></div>`;
    $app.innerHTML = h;
    const inp = document.getElementById("sq");
    inp.addEventListener("input", () => { view.qstr = inp.value; hits(); });
    if (!view.qstr) inp.focus();
    hits();
  }
  function hits() {
    if (!INDEX) buildIndex();
    const s = (view.qstr || "").trim(), box = document.getElementById("hits");
    if (s.length < 1) { box.innerHTML = `<p class="note" style="margin-top:12px">問題文・答え・解説・用語からさがします。</p>`; return; }
    const res = [];
    INDEX.forEach(x => {
      if (!inScope(x.no)) return;
      let where = x.ans.includes(s) ? "答え：" + x.ans : x.th.includes(s) ? "テーマ：" + x.th : null, src = null;
      if (!where) for (const f of [x.body, x.ex]) { const i = f.indexOf(s); if (i >= 0) { src = f.slice(Math.max(0, i - 24), i + s.length + 30); break; } }
      if (where || src) res.push({ x, snip: where || "…" + src + "…", score: where ? 0 : 1 });
    });
    res.sort((a, b) => a.score - b.score);
    const mk = t => esc(t).split(esc(s)).join(`<mark>${esc(s)}</mark>`);
    box.innerHTML = `<p class="note" style="margin:10px 2px">${res.length}問が見つかりました</p>` +
      res.slice(0, 80).map(r => `<button class="hit" data-one="${r.x.no}"><b>${r.x.no}　${esc(r.x.th)}</b><small>${mk(r.snip)}</small></button>`).join("");
  }

  // ---------- 記録の引っ越し（コピー＆貼り付け） ----------
  function backup() {
    let h = top("学習記録の引っ越し・リセット", "settings") + `<div class="wrap">
      <p class="note"><b>${SYNC_TXT[SYNC]}</b><br>サーバーに保存されているときは、スマホとパソコンで記録が自動で共有されるので、この画面は使わなくてかまいません。パソコンに置いたアプリ（ファイル版）から移すときは、下の文字列をコピーして、移す先の「読み込む」欄に貼り付けてください。</p>
      <div class="sec">この端末の記録</div>
      <textarea class="search" id="bk-out" rows="4" readonly>${esc(JSON.stringify(S))}</textarea>
      <button class="btn" style="width:100%;margin-top:8px" data-act="copy">コピーする</button>
      <div class="sec">ほかの端末の記録を読み込む</div>
      <textarea class="search" id="bk-in" rows="4" placeholder="ここに貼り付け"></textarea>
      <button class="btn" style="width:100%;margin-top:8px" data-act="load">貼り付けた記録を読み込む</button>
      <div class="sec">リセット</div>
      <button class="btn" style="width:100%" data-act="reset">${view.armed ? "もう一度押すと全部消えます（元に戻せません）" : "学習記録をすべて消す"}</button>
      </div>`;
    $app.innerHTML = h;
  }
  function copyRec() {
    const ta = document.getElementById("bk-out");
    const ok = () => toast("コピーしました");
    try { navigator.clipboard.writeText(ta.value).then(ok, () => { ta.select(); toast("選択した文字列をコピーしてください"); }); }
    catch (e) { ta.select(); toast("選択した文字列をコピーしてください"); }
  }
  function loadRec() {
    try {
      const s = JSON.parse(document.getElementById("bk-in").value);
      if (!s || !s.q) throw 0;
      const now = Date.now();
      for (const k of KINDS) for (const id in s[k] || {}) { const r = s[k][id]; if (!r.ts || r.ts <= resetAt) r.ts = now; }
      S = Object.assign(DEF(), s, { resetAt, fs: S.fs, theme: S.theme, newLimit: S.newLimit, chOpen: S.chOpen, swipe: S.swipe }); save();
      if (COL) uploadLocal([]);
      toast("記録を読み込みました"); go({ name: "home" });
    } catch (e) { toast("読み込めない文字列です"); }
  }

  // ---------- 描画とイベント ----------
  function render() {
    $app.className = "v-" + view.name;
    document.documentElement.classList.remove("sheet");
    ({ home, chapter: chapterView, quiz, result, terms, search: searchView, backup, cram: cramSetup, settings, reports: reportsView, weak: weakView })[view.name]();
  }
  $app.addEventListener("click", e => {          // スワイプした直後のタップは無視
    if (Date.now() - swipedAt < 450) { e.stopImmediatePropagation(); e.stopPropagation(); e.preventDefault(); }
  }, true);
  function pick(nos, n) { return shuffle(nos).slice(0, n); }
  $app.addEventListener("click", e => {
    if (e.target.matches("figure img")) { openZoom(e.target.src); return; }
    const t = e.target.closest("[data-act],[data-scope],[data-chap],[data-theme],[data-one],[data-g],[data-tg],[data-tmode],[data-ck],[data-cn],[data-set],[data-repdel],[data-htab],[data-wm],[data-wt],.ac,.bk");
    if (!t) return;
    const d = t.dataset;
    if (d.wm) { S.wm = d.wm; save(); weakView(); return; }
    if (d.wt) { const [ci, ti] = d.wt.split(":").map(Number), x = chaptersInScope()[ci].themes[ti]; start(weakOrder(x.nos), x.th.no + " " + x.th.name, "weak"); return; }
    if (d.htab) { S.htab = d.htab; save(); render(); window.scrollTo(0, 0); return; }
    if (d.ck) { view.k = d.ck; cramSetup(); return; }
    if (d.cn) { view.n = +d.cn; cramSetup(); return; }
    if (d.set) { const [k, v] = d.set.split(":"); S[k] = k === "newLimit" ? +v : v; save(); applyLook(); render(); return; }
    if (d.repdel) {
      if (d.repdel[0] === "L") { S.rep.splice(+d.repdel.slice(1), 1); save(); render(); }
      else if (REP) REP.doc(d.repdel).delete().then(() => toast("消しました"), () => toast("消せませんでした"));
      return;
    }
    if (t.classList.contains("ac") || t.classList.contains("bk")) { if (d.k !== undefined) cellTap(d.k); return; }
    if (d.scope) { S.scope = d.scope; save(); render(); return; }
    if (d.chap !== undefined) { go({ name: "chapter", i: +d.chap }); return; }
    if (d.theme !== undefined) { const ch = chaptersInScope()[view.i], t2 = ch.themes[+d.theme]; start(t2.nos, t2.th.no + " " + t2.th.name, "back-chapter"); view.chapI = ch; return; }
    if (d.one) { const prev = view; go({ name: "quiz", queue: [d.one], i: 0, title: "問題 " + d.one, back: "back-prev", res: {}, requeued: {}, prev }); return; }
    if (d.g !== undefined) { doGrade(+d.g); return; }
    if (d.tg !== undefined) { termGrade(+d.tg); return; }
    if (d.tmode) { S.tmode = d.tmode; save(); view.flip = false; terms(); return; }
    const nos = scopeNos();
    switch (d.act) {
      case "home": go({ name: "home" }); break;
      case "back-chapter": go({ name: "chapter", i: lastChap }); break;
      case "back-prev": { const p = view.prev; if (p && p.name !== "quiz") go(p); else go({ name: "home" }); break; }
      case "due": start(shuffle(nos.filter(no => status(no) === 0)).slice(0, 20), "今日の復習"); break;
      case "fresh": start(nos.filter(no => !S.q[no]).slice(0, Math.min(10, newLeft())), "新しい問題"); break;
      case "blank": start(shuffle(blankMissed(nos)).slice(0, 20), "×の空欄がある問題"); break;
      case "starq": start(shuffle(starred(nos)).slice(0, 30), "★の問題"); break;
      case "settings": go({ name: "settings" }); break;
      case "weak": go({ name: "weak" }); break;
      case "undo": undo(); break;
      case "examclr": setExam(""); break;
      case "reports": go({ name: "reports" }); break;
      case "chtog": S.chOpen = !S.chOpen; save(); render(); break;
      case "star": {
        const no = view.queue[view.i], on = !(S.s[no] && S.s[no].on);
        S.s[no] = { on, ts: Date.now() }; push("s" + no, S.s[no]); save();
        t.classList.toggle("on", on); t.textContent = on ? "★" : "☆"; toast(on ? "★をつけました" : "★を外しました");
        break;
      }
      case "memo": { const m = document.getElementById("memo"); m.hidden = !m.hidden; if (!m.hidden) document.getElementById("memotx").focus(); break; }
      case "memono": document.getElementById("memo").hidden = true; break;
      case "memosend": {
        const tx = document.getElementById("memotx").value.trim();
        if (!tx) { toast("メモを書いてください"); break; }
        sendReport(view.queue[view.i], tx); document.getElementById("memotx").value = ""; document.getElementById("memo").hidden = true; toast("メモを保存しました");
        break;
      }
      case "wrong": start(shuffle(nos.filter(no => S.q[no] && S.q[no].g === 0)).slice(0, 20), "まちがえた問題"); break;
      case "random": start(pick(nos, 10), "ランダム10問"); break;
      case "freq": start(pick(nos.filter(no => Q[no].q.freq), 10), "頻出10問"); break;
      case "terms": termStart(); break;
      case "cram": go({ name: "cram" }); break;
      case "cramgo": { const x = cramTargets().find(y => y.k === view.k); if (x) cramStart(x.nos, x.name, "home", view.n); break; }
      case "chcram": { const ch = chaptersInScope()[view.i]; lastChap = view.i; cramStart(ch.themes.flatMap(x => x.nos), ch.name, "back-chapter", 10); break; }
      case "againcram": { const r = view.res; cramStart(Object.keys(r).filter(x => r[x] < 2), "×と△", view.back, 50); break; }
      case "search": go({ name: "search", qstr: "" }); break;
      case "chall": { const ch = chaptersInScope()[view.i]; lastChap = view.i; start(ch.themes.flatMap(x => x.nos), ch.name, "back-chapter"); break; }
      case "chdue": { const ch = chaptersInScope()[view.i]; lastChap = view.i; start(ch.themes.flatMap(x => x.nos).filter(no => { const s = status(no); return s === null || s === 0; }), ch.name + "（未学習・復習）", "back-chapter"); break; }
      case "reveal": revealAll(); break;
      case "ex": toggleEx(); break;
      case "again": { const r = view.res; start(Object.keys(r).filter(x => r[x] < 2), "もう一度", view.back); break; }
      case "flip": if (!view.flip) { view.flip = true; terms(); } break;
      case "backup": go({ name: "backup" }); break;
      case "copy": copyRec(); break;
      case "load": loadRec(); break;
      case "reset":
        if (!view.armed) { view.armed = true; backup(); }
        else { S = Object.assign(DEF(), { scope: S.scope, tmode: S.tmode, fs: S.fs, theme: S.theme, newLimit: S.newLimit, rep: S.rep, exam: S.exam, examTs: S.examTs, swipe: S.swipe, swh: S.swh }); resetServer(); save(); toast("記録を消しました"); go({ name: "home" }); }
        break;
    }
  });
  let lastChap = 0;
  const _go = go;
  go = v => { if (v.name === "chapter") lastChap = v.i; _go(v); };
  document.addEventListener("keydown", e => {
    const z = document.querySelector(".zoom");
    if (z) { if (e.key === "Escape") z.remove(); return; }
    if (keyHandler && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) keyHandler(e);
  });
  applyLook();
  render();
  initSync();
})();
