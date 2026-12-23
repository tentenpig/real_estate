// 청약 공고 페이지의 매물 지도. subscriptions.js 가 SubMap.show(공고들, {solo}) 로 보여 줄 공고를 정한다.
// 매물 = 공고에 나온 단지·블록(places). 좌표는 data/subscription_geo.json (etl/subs_geo.py).
(function () {
  const C = window.SubCore;
  const KIND = { subscription: "청약", rental: "임대", public: "공공사업", etc: "기타" };
  const root = document.querySelector(".viz-root");
  const aside = document.querySelector(".s-map");
  const head = document.getElementById("map-head");
  const panel = document.getElementById("place");
  const today = C.toDateStr(new Date());
  const css = (v) => getComputedStyle(root).getPropertyValue(v).trim();
  const color = (kind) => css(kind === "subscription" ? "--series-1" : kind === "rental" ? "--series-2" : "--series-ref");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const num = (n) => n.toLocaleString("ko-KR");
  const naver = (q) => `https://map.naver.com/p/search/${encodeURIComponent(q)}`;

  let view = null, geo = {}, dots, labels;
  let groups = [], rates = {}, picked = null, shown = { items: [], solo: false }, fitted = null;

  const priceOf = (g) => C.priceSpan(g.entries.flatMap((e) => e.place.units ?? []));
  const nameOf = (g) => g.entries[0].place.name;

  function tipHtml(g) {
    return `<b>${esc(nameOf(g))}</b>` + g.entries.map(({ item, place }) => {
      return `${KIND[item.kind]} · ${esc(item.title)}<br>` + [C.priceSpan(place.units), C.countText(place.units)].filter(Boolean).join(" · ");
    }).join("<br>") + (g.approx ? "<br>(대략 위치)" : "");
  }

  function pick(g) {
    picked = picked === g ? null : g;
    draw();
    renderPanel();
  }

  // 라벨은 서로 겹치지 않는 것만 그린다. 고른 매물, 일정이 가까운 공고(목록 순서)가 먼저다
  function drawLabels() {
    labels.clear();
    const taken = [];
    for (const g of [picked, ...groups].filter((x, i, a) => x && a.indexOf(x) === i)) {
      if (!view.inView(g.lat, g.lng, 0.1)) continue;
      const price = priceOf(g), more = g.entries.length > 1 ? ` · 공고 ${g.entries.length}건` : "";
      const sub = (price ?? "가격 미정") + more;
      const w = Math.min(170, Math.max(nameOf(g).length * 11.5, sub.length * 8)) + 18;
      const p = view.point(g.lat, g.lng);
      const box = [p.x - w / 2, p.y - 54, p.x + w / 2, p.y - 8];
      if (g !== picked && taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      taken.push(box);
      view.label(labels, g.lat, g.lng, `sub-label s-${g.entries[0].item.kind}${g === picked ? " on" : ""}`,
        `<b>${esc(nameOf(g))}</b><span>${esc(sub)}</span>`, null, () => pick(g));
    }
  }

  function draw() {
    dots.clear();
    for (const g of groups) {
      const on = g === picked;
      view.circle(dots, g.lat, g.lng, {
        radius: on ? 10 : 7, fillColor: color(g.entries[0].item.kind), fillOpacity: g.approx ? 0.45 : 0.95,
        color: on ? "#191919" : "#ffffff", weight: on ? 3 : 2,
      }, () => tipHtml(g), () => pick(g));
    }
    drawLabels();
  }

  // 세대수는 항상 적는다. 단지별 수가 공고문에 없으면 묶음 합계임을 밝힌다
  const countCell = (u) => (u.count !== undefined ? num(u.count)
    : u.shared ? `${num(u.shared.count)}<small>${esc(u.shared.with.replace(/^\S+ (?=\d+개 단지$)/, ""))} 합계</small>` : "미정");

  function unitTable(units) {
    if (!units?.length) return "";
    const has = (k) => units.some((u) => u[k] !== undefined);
    const col = (k, h, f) => has(k) ? { h, f: (u) => (u[k] !== undefined ? f(u[k]) : "-") } : null;
    const cols = [col("area", "전용", (v) => `${v}㎡`), { h: "모집 세대", f: countCell }, col("price", "가격", esc)].filter(Boolean);
    return `<table><thead><tr><th>주택형</th>${cols.map((c) => `<th class="num">${c.h}</th>`).join("")}</tr></thead><tbody>` +
      units.map((u) => `<tr><td>${esc(u.type)}</td>${cols.map((c) => `<td class="num">${c.f(u)}</td>`).join("")}</tr>`).join("") + "</tbody></table>";
  }

  function rateBlock(item, place) {
    const rounds = C.earlierRounds(item.id, rates);
    if (!rounds.length) return "";
    const hits = C.lastRates(item, place, rates);
    if (!hits.length) {
      const nos = rounds.map((r) => r.no);
      return `<p class="s-place-note">지난 ${nos.length > 1 ? `${Math.min(...nos)}~${nos[0]}` : nos[0]}차 접수 결과에 없는 단지라 경쟁률이 없습니다.</p>`;
    }
    return hits.map(({ round, rows }) => {
      const group = [...new Set(rows.filter((r) => r.group).map((r) => r.name))];
      return `<h3 class="s-rate-h">${round === hits[0].round ? (round.no === rounds[0].no ? "직전 회차" : "최근 모집") : "더 앞선 회차"} 경쟁률 ` +
        `<a href="${esc(round.url)}" target="_blank" rel="noopener noreferrer">${round.no}차 · ${round.date.slice(0, 7).replace("-", ".")} ↗</a></h3>` +
        `<div class="s-scroll"><table><thead><tr><th>주택형</th><th class="num">모집</th><th class="num">신청</th><th class="num">경쟁률</th></tr></thead><tbody>` +
        [...rows].sort((a, b) => a.area - b.area).map((r) => `<tr><td>${esc(r.type)}${r.rank ? `<small>${esc(r.rank)} 접수</small>` : ""}</td><td class="num">${num(r.count)}</td><td class="num">${num(r.applied)}</td>` +
          `<td class="num"><strong>${C.formatRate(C.rateOf(r))}</strong></td></tr>`).join("") + "</tbody></table></div>" +
        (group.length ? `<p class="s-place-note">${esc(group.join(", "))} 단지들을 묶어 접수한 결과입니다.</p>` : "");
    }).join("");
  }

  function renderPanel() {
    panel.hidden = !picked;
    if (!picked) return;
    const g = picked;
    panel.innerHTML = `<button type="button" class="s-place-x" aria-label="닫기">✕</button><h2>${esc(nameOf(g))}</h2>` +
      `<p class="sub">${esc(g.entries.map((e) => e.place.address).find(Boolean) ?? g.entries[0].item.region ?? "")}` +
      (g.approx ? ` <span class="s-approx">대략 위치 · 정확한 지번 미정</span>` : "") + "</p>" +
      g.entries.map(({ item, place }) => {
        const next = C.nextDate(item, today);
        const when = next ? `${esc(next.label)} ${C.formatDay(next.date)} · <strong>${C.dDay(next.date, today)}</strong>`
          : C.eventsOf(item).length ? "일정 지남" : "일정 미정";
        const solo = shown.solo && shown.items[0]?.id === item.id;
        return `<div class="s-place-entry"><div class="s-card-head"><span><span class="s-kind s-${item.kind}">${KIND[item.kind]}</span>${esc(item.title)}</span></div>` +
          `<p class="sub">${when} · ${esc(C.countText(place.units))}</p>${place.note ? `<p class="s-place-note">${esc(place.note)}</p>` : ""}` +
          `<div class="s-scroll">${unitTable(place.units)}</div>${rateBlock(item, place)}` +
          `<div class="s-links">${solo ? "" : `<a class="s-btn" href="#${item.id}">이 공고 보기</a>`}` +
          (item.noticeUrl ? `<a class="s-btn" href="${esc(item.noticeUrl)}" target="_blank" rel="noopener noreferrer">공고문 ↗</a>` : "") + "</div></div>";
      }).join("") +
      `<a class="linkbtn s-place-naver" href="${naver(g.entries[0].place.query ?? nameOf(g))}" target="_blank" rel="noopener noreferrer">네이버 지도에서 보기 ↗</a>`;
    panel.querySelector(".s-place-x").addEventListener("click", () => pick(g));
    panel.scrollTop = 0;
  }

  function fitAll() {
    if (!groups.length) return;
    const lat = groups.map((g) => g.lat), lng = groups.map((g) => g.lng);
    // 라벨이 점 위에 붙으므로 위쪽·좌우에 여유를 둔다
    const dy = Math.max((Math.max(...lat) - Math.min(...lat)) * 0.12, 0.002), dx = Math.max((Math.max(...lng) - Math.min(...lng)) * 0.12, 0.002);
    view.fit([[Math.min(...lat) - dy / 2, Math.min(...lng) - dx], [Math.max(...lat) + dy, Math.max(...lng) + dx]], { maxZoom: 15 });
  }

  function refresh() {
    if (!view) return;
    const { items, solo } = shown;
    const keep = picked?.key;
    groups = C.groupPlaces(items, geo);
    picked = groups.find((g) => g.key === keep) ?? null;
    const missing = items.flatMap(C.placesOf).filter((p) => geo[C.placeKey(p)]?.lat == null).length;
    head.innerHTML = solo
      ? `<b>${esc(items[0].title)}</b><span>${groups.length ? `매물 ${groups.length}곳` : "지도에 표시할 매물이 없는 공고입니다"}${missing && groups.length ? ` (위치 미확인 ${missing}곳)` : ""}</span><a class="linkbtn" href="#">모든 공고 보기</a>`
      : `<b>공고 ${items.length}건</b><span>매물 ${groups.length}곳</span>`;
    // 보여 줄 공고가 바뀐 때만 지도를 맞춘다. 스크랩 표시 등으로 다시 그릴 때는 움직이지 않는다
    const sig = `${solo}|${items.map((x) => x.id).sort().join()}`;
    if (sig !== fitted) { fitted = sig; fitAll(); }
    draw();
    renderPanel();
  }

  window.SubMap = {
    show(items, { solo = false } = {}) { shown = { items, solo }; refresh(); },
    /** 목록에서 매물 하나를 골랐을 때: 지도 밖에서 고른 것이라 그 위치로 옮긴다 */
    focus(place) {
      const g = groups.find((x) => x.entries.some((e) => e.place === place));
      if (!view || !g) return;
      picked = null;
      pick(g);
      view.flyTo(g.lat, g.lng, Math.max(view.zoom(), 15));
      if (matchMedia("(max-width: 979px)").matches) aside.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    setRates(r) { rates = r; },
    located: (place) => geo[C.placeKey(place)]?.lat != null,
    ready: (async () => {
      try {
        const r = await fetch("data/subscription_geo.json", { cache: "no-cache" });
        if (r.ok) geo = await r.json();
        const v = await window.MapView.create("map", { dark: matchMedia("(prefers-color-scheme: dark)").matches, minZoom: 8 });
        dots = v.group(true); labels = v.group(true);
        v.on("move", () => drawLabels());
        view = v;
        refresh();
        addEventListener("resize", () => { view.resize(); drawLabels(); });
      } catch (e) {
        console.warn("지도를 불러오지 못했습니다:", e);
        aside.hidden = true;
      }
    })(),
  };
})();
