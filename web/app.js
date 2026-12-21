/* 서울 아파트 시세 지도
 * 확대 단계에 따라 자치구(색칠) → 법정동(원) → 단지(원 + 가격 라벨)로 내려간다.
 * 데이터: data/seoul.json, data/complexes.json (etl.build 산출물), data/seoul_gu.json
 */
(async function () {
  const $ = (s) => document.querySelector(s);
  const root = $(".viz-root");
  const css = (v) => getComputedStyle(root).getPropertyValue(v).trim();
  const fmt = d3.format(",");
  const pct = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(1) + "%");
  const won = (v) => (v == null ? "–" : fmt(Math.round(v)));
  const eok = (v) => (v == null ? "–" : v >= 10000 ? (v / 10000).toFixed(v >= 100000 ? 1 : 2).replace(/\.?0+$/, "") + "억" : fmt(v) + "만");
  const BLUE = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
  const Z_DONG = 13, Z_CX = 15, Z_CX_LABEL = 16;
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;

  let data, geo;
  try {
    [data, geo] = await Promise.all([d3.json("data/seoul.json"), d3.json("data/seoul_gu.json")]);
  } catch (e) { data = null; }
  if (!data || !data.years.length) { $("#meta").textContent = ""; $("#empty").hidden = false; return; }

  const years = data.years;
  const GU = Object.keys(data.regions).filter((c) => c !== "seoul");

  // ---- 엔터티: 서울/자치구/법정동/단지를 같은 모양으로 다룬다 ----
  const ent = {};
  const mk = (kind, id, name, ppy, n, extra = {}) => (ent[`${kind}:${id}`] = { kind, id, key: `${kind}:${id}`, name, ppy, n, ...extra });
  for (const [c, r] of Object.entries(data.regions)) {
    mk(c === "seoul" ? "seoul" : "gu", c, r.name, r.yearly.map((s) => s.ppy), r.yearly.map((s) => s.n), { bands: r.bands, sgg: c });
  }
  for (const [k, d] of Object.entries(data.dongs || {})) mk("dong", k, d.name, d.ppy, d.n, { sgg: d.sgg, lat: d.lat, lng: d.lng });
  const SEOUL = ent["seoul:seoul"];
  const guOf = (e) => ent[`gu:${e.sgg}`];
  const dongOf = (e) => ent[`dong:${e.sgg}|${e.dong}`];

  let cxList = null;
  let cxPromise = null;
  function loadCx() {
    if (!cxPromise) cxPromise = d3.json("data/complexes.json").then((d) => {
      cxList = d.items.map((c) => mk("cx", c.id, c.name, c.ppy, c.n, c));
      const dl = $("#q-list");
      $("#q").addEventListener("input", () => {
        const q = $("#q").value.trim();
        dl.innerHTML = q.length < 1 ? "" : cxList.filter((c) => c.name.includes(q)).slice(0, 20)
          .map((c) => `<option value="${c.name}">${data.regions[c.sgg].name} ${c.dong}</option>`).join("");
      });
      return cxList;
    }).catch(() => (cxList = []));
    return cxPromise;
  }

  const state = { metric: "ppy", yi: years.length - 1, sel: SEOUL, playing: null, filter: {} };

  // ---- 단지 조건 필터 (연식, 세대수, 전용면적, 최근 실거래가) ----
  // 필터를 켜면 조건에 맞는 단지만 지도에 남기고, 서울·자치구·법정동 값도 그 단지들로 다시 계산한다
  // (단지별 연간 중위가를 거래 건수로 가중한 중위값: 원래 집계와 비슷하지만 근사값).
  // 범위의 양 끝(min, max)에 둔 손잡이는 '제한 없음'이다.
  const NOW = +years.at(-1);
  const RECENT_FROM = `${NOW - 2}0101`;  // 최근 실거래가: 최근 3년(올해 포함) 안의 거래만
  const FILTERS = {
    age: { title: "연식", min: 0, max: 40, step: 1, fmt: (v) => `${v}년`, note: `${NOW}년 기준, 준공 후 지난 햇수` },
    hh: { title: "세대수", min: 0, max: 3000, step: 50, fmt: (v) => `${fmt(v)}세대`, note: "K-apt 등록 단지만" },
    area: { title: "전용면적", min: 20, max: 200, step: 1, fmt: (v) => `${v}㎡`, note: "이 면적의 거래가 있었던 단지" },
    price: { title: "최근 실거래가", min: 0, max: 300000, step: 5000, fmt: (v) => (v === 0 ? "0" : eok(v)),
      note: `${NOW - 2}년 이후 거래가 (전용면적 조건이 있으면 그 면적만)` },
  };
  const MIN_N = { seoul: 5, gu: 5, dong: 3 };
  const rng = (k) => state.filter[k];  // [lo, hi] 또는 undefined
  const filterOn = () => Object.keys(FILTERS).some((k) => rng(k));
  const within = (k, v) => {
    const [lo, hi] = rng(k), f = FILTERS[k];
    return (lo <= f.min || v >= lo) && (hi >= f.max || v <= hi);
  };
  function passes(c) {
    if (rng("age") && (c.build_year == null || !within("age", NOW - c.build_year))) return false;
    if (rng("hh") && (c.hh == null || !within("hh", c.hh))) return false;
    if (rng("area") || rng("price")) {
      let us = c.units || [];
      if (rng("area")) us = us.filter((u) => within("area", u[0]));
      if (rng("price")) us = us.filter((u) => u[2] >= RECENT_FROM && within("price", u[1]));
      if (!us.length) return false;
    }
    return true;
  }
  function rangeText(k) {
    const [lo, hi] = rng(k), f = FILTERS[k];
    if (lo <= f.min) return `${f.fmt(hi)} 이하`;
    if (hi >= f.max) return `${f.fmt(lo)} 이상`;
    return `${f.fmt(lo)} ~ ${f.fmt(hi)}`;
  }
  function wmedian(pairs) {  // [[값, 가중치]]
    pairs.sort((a, b) => a[0] - b[0]);
    const half = d3.sum(pairs, (p) => p[1]) / 2;
    let acc = 0;
    for (const [v, w] of pairs) { acc += w; if (acc >= half) return v; }
    return null;
  }

  const ppy = (e, i) => e.ppy[i] ?? null;
  const cnt = (e, i) => e.n[i] ?? 0;
  const yoy = (e, i) => { const a = ppy(e, i), b = i > 0 ? ppy(e, i - 1) : null; return a != null && b != null ? (a / b - 1) * 100 : null; };
  const value = (e, i, m = state.metric) => (m === "ppy" ? ppy(e, i) : m === "yoy" ? yoy(e, i) : cnt(e, i) || null);
  const partial = (i) => (data.meta.months_in_year[years[i]] ?? 12) < 12;

  // 색 척도: 단계(자치구/동/단지)와 지표별로 전 기간 고정.
  const scales = {};
  function scaleFor(kind, m = state.metric) {
    const k = kind + m;
    if (scales[k]) return scales[k];
    const pool = kind === "gu" ? GU.map((c) => ent[`gu:${c}`]) : Object.values(ent).filter((e) => e.kind === kind);
    const raw = (e) => (e.ppy0 ? { ...e, ppy: e.ppy0, n: e.n0 } : e);  // 색 척도는 필터와 무관하게 원래 값으로 고정
    const all = pool.flatMap((e) => years.map((_, i) => value(raw(e), i, m))).filter((v) => v != null).sort(d3.ascending);
    if (!all.length) return (scales[k] = d3.scaleSequential([0, 1], d3.interpolateRgbBasis(BLUE)));
    if (m === "yoy") {
      const cap = kind === "gu" ? 30 : 50;
      const lim = Math.min(cap, Math.ceil(d3.quantile(all.map(Math.abs).sort(d3.ascending), 0.95) / 5) * 5) || 10;
      return (scales[k] = d3.scaleDiverging([-lim, 0, lim], d3.interpolateRgbBasis([css("--down"), css("--mid"), css("--up")])).clamp(true));
    }
    const lo = kind === "gu" ? all[0] : d3.quantile(all, 0.02), hi = kind === "gu" ? all.at(-1) : d3.quantile(all, 0.98);
    return (scales[k] = d3.scaleSequential([lo, hi], d3.interpolateRgbBasis(BLUE)).clamp(true));
  }
  const fill = (e, i = state.yi) => { const v = value(e, i); return v == null ? css("--empty") : scaleFor(e.kind === "seoul" ? "gu" : e.kind)(v); };
  const inkOn = (bg) => (d3.lab(bg).l < 58 ? "#ffffff" : "#191919");
  function valueText(e, i = state.yi) {
    const v = value(e, i);
    if (v == null) return "";
    return state.metric === "ppy" ? fmt(Math.round(v)) : state.metric === "yoy" ? pct(v) : fmt(v) + "건";
  }
  function tipHtml(e) {
    const i = state.yi;
    const where = e.kind === "cx" ? `<br><span class="sub">${data.regions[e.sgg].name} ${e.dong}${e.build_year ? ` · ${e.build_year}년` : ""}</span>` : "";
    return `<b>${e.name} · ${years[i]}</b>${where}
      평당 중위가 ${won(ppy(e, i))}만원<br>전년 대비 ${pct(yoy(e, i))}<br>거래 ${fmt(cnt(e, i))}건`;
  }

  // ---- 지도 (카카오맵, 없으면 Leaflet: mapview.js) ----
  const map = await MapView.create("map", { dark });

  // 경계 범위 [[남, 서], [북, 동]]
  const boundsOf = (rings) => {
    const pts = rings.flat();
    return [[d3.min(pts, (p) => p[1]), d3.min(pts, (p) => p[0])], [d3.max(pts, (p) => p[1]), d3.max(pts, (p) => p[0])]];
  };
  const guByName = Object.fromEntries(GU.map((c) => [data.regions[c].name, ent[`gu:${c}`]]));
  const guShapes = [];
  for (const f of geo.features) {
    const e = guByName[f.properties.name];
    if (!e) continue;
    const rings = f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates.flat();
    e.bounds = boundsOf(rings);
    e.center = (([lng, lat]) => [lat, lng])(d3.geoCentroid(f));
    e.shape = map.polygon(rings, () => select(e));  // 클릭은 선택만: 지도는 움직이지 않는다
    guShapes.push(e);
  }
  const SEOUL_BOUNDS = [[d3.min(guShapes, (e) => e.bounds[0][0]), d3.min(guShapes, (e) => e.bounds[0][1])],
                        [d3.max(guShapes, (e) => e.bounds[1][0]), d3.max(guShapes, (e) => e.bounds[1][1])]];
  map.fit(SEOUL_BOUNDS);

  const guLabels = map.group(true);
  const dongLayer = map.group(false);
  const dongLabels = map.group(false);
  const cxLayer = map.group(false);
  const cxLabels = map.group(false);

  const level = () => (map.zoom() < Z_DONG ? "gu" : map.zoom() < Z_CX ? "dong" : "cx");

  function drawGu() {
    const lv = level();
    for (const e of guShapes) {
      const sel = state.sel === e || (state.sel.sgg === e.sgg && state.sel.kind !== "seoul");
      // 자치구 툴팁은 자치구 단계에서만 (동·단지 툴팁과 겹치지 않게)
      e.shape.tooltip(lv === "gu" ? () => tipHtml(e) : null);
      e.shape.style(lv === "gu"
        ? { fillColor: fill(e), fillOpacity: 0.78, color: sel ? css("--text-primary") : css("--stroke"), weight: sel ? 3 : 1.5, opacity: 1 }
        : { fillColor: css("--text-secondary"), fillOpacity: sel ? 0 : 0.06, color: sel ? css("--text-primary") : css("--text-secondary"), weight: sel ? 2.5 : 1, opacity: 0.6 });
    }
    guLabels.clear();
    if (lv !== "gu") return;
    for (const e of guShapes) map.label(guLabels, e.center[0], e.center[1], "gu-label", `<b>${e.name}</b><span>${valueText(e)}</span>`);
  }

  const dongs = Object.values(ent).filter((e) => e.kind === "dong" && e.lat != null);
  function drawDong() {
    dongLayer.clear(); dongLabels.clear();
    if (level() !== "dong") { dongLayer.show(false); dongLabels.show(false); return; }
    dongLayer.show(true);
    const nMax = d3.max(dongs, (e) => cnt(e, state.yi)) || 1;
    const r = d3.scaleSqrt([0, nMax], [5, 24]);
    const showLabels = map.zoom() >= Z_DONG + 1;
    dongLabels.show(showLabels);
    for (const e of dongs) {
      const sel = state.sel === e;
      map.circle(dongLayer, e.lat, e.lng, {
        radius: r(cnt(e, state.yi)), fillColor: fill(e), fillOpacity: 0.85,
        color: sel ? css("--text-primary") : css("--stroke"), weight: sel ? 3 : 1.5,
      }, () => tipHtml(e), () => select(e));
      if (showLabels && cnt(e, state.yi)) map.label(dongLabels, e.lat, e.lng, "dong-label", `<b>${e.name}</b><span>${valueText(e)}</span>`);
    }
  }

  async function drawCx() {
    cxLayer.clear(); cxLabels.clear();
    if (level() !== "cx") { cxLayer.show(false); cxLabels.show(false); setLevelNote(); return; }
    await loadCx();
    if (level() !== "cx") return;
    cxLayer.clear(); cxLabels.clear();
    cxLayer.show(true); cxLabels.show(true);
    const i = state.yi;
    // 해당 연도 거래가 없는 단지는 작게, 회색으로
    const vis = cxList.filter((e) => passes(e) && map.inView(e.lat, e.lng, 0.25));
    const labelled = map.zoom() >= Z_CX_LABEL ? vis.filter((e) => value(e, i) != null).sort((a, z) => cnt(z, i) - cnt(a, i)).slice(0, 250) : [];
    const labelSet = new Set(labelled);
    for (const e of vis) {
      const has = value(e, i) != null, sel = state.sel === e;
      map.circle(cxLayer, e.lat, e.lng, {
        radius: has ? (labelSet.has(e) ? 4 : 7) : 4, fillColor: fill(e), fillOpacity: has ? 0.9 : 0.6,
        color: sel ? css("--text-primary") : css("--stroke"), weight: sel ? 3 : 1.5,
      }, () => tipHtml(e), () => select(e));
    }
    for (const e of labelled) map.label(cxLabels, e.lat, e.lng, "cx-label", `${valueText(e)}<span class="nm">${e.name}</span>`, fill(e));
    setLevelNote(vis.length);
  }

  function setLevelNote(nVisible) {
    const lv = level();
    const txt = {
      gu: "자치구별 · 확대하면 법정동 → 단지 순으로 자세히 보입니다",
      dong: "법정동별 · 원 크기 = 거래량 · 더 확대하면 단지가 보입니다",
      cx: cxList && !cxList.length ? "단지 좌표가 아직 수집되지 않았습니다 (README의 '단지 좌표 수집' 참고)"
        : `단지별 · 화면 안 ${nVisible ?? ""}개 단지${map.zoom() < Z_CX_LABEL ? " · 더 확대하면 가격이 표시됩니다" : ""}`,
    }[lv];
    $("#level").textContent = txt;
  }

  function legend() {
    const lv = level();
    const sc = scaleFor(lv);
    const d = sc.domain();
    const stops = d3.range(0, 1.0001, 0.1).map((t) => sc(d[0] + t * (d.at(-1) - d[0])));
    const l = (v) => (state.metric === "yoy" ? pct(v) : fmt(Math.round(v)));
    const unit = state.metric === "ppy" ? "만원/3.3㎡" : state.metric === "n" ? "건" : "";
    const who = { gu: "자치구", dong: "법정동", cx: "단지" }[lv];
    $("#legend").innerHTML = `<span>${who}</span><span>${l(d[0])}</span>
      <span class="bar" style="background:linear-gradient(90deg,${stops.join(",")})"></span>
      <span>${l(d.at(-1))} ${unit}</span>`;
  }

  function drawMap() { drawGu(); drawDong(); drawCx(); legend(); setLevelNote(); }
  let lastLevel = level(), lastZoom = map.zoom();
  map.on("move", () => {
    const z = map.zoom();
    if (z >= Z_DONG - 0.5) loadCx();
    if (z !== lastZoom || level() !== lastLevel) { lastZoom = z; lastLevel = level(); drawMap(); }
    else if (level() === "cx") drawCx();
  });

  // ---- 타임라인 ----
  const slider = $("#year");
  slider.max = years.length - 1;
  slider.value = state.yi;
  slider.addEventListener("input", () => { stop(); state.yi = +slider.value; render(); });
  const step = Math.ceil(years.length / 8);
  $("#ticks").innerHTML = years.map((y, i) => `<span>${i % step === 0 || i === years.length - 1 ? y : ""}</span>`).join("");
  function stop() { clearInterval(state.playing); state.playing = null; $("#play").textContent = "▶"; }
  $("#play").addEventListener("click", () => {
    if (state.playing) return stop();
    if (state.yi === years.length - 1) state.yi = 0;
    $("#play").textContent = "❚❚";
    state.playing = setInterval(() => {
      if (state.yi >= years.length - 1) return stop();
      state.yi++; slider.value = state.yi; render();
    }, 1000);
    render();
  });

  document.querySelectorAll(".seg").forEach((b) => b.addEventListener("click", () => {
    state.metric = b.dataset.metric;
    document.querySelectorAll(".seg").forEach((x) => x.setAttribute("aria-pressed", x === b));
    render();
  }));

  $("#search").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    await loadCx();
    const q = $("#q").value.trim();
    const hit = cxList.find((c) => c.name === q) || cxList.find((c) => c.name.includes(q));
    if (hit) { select(hit); map.flyTo(hit.lat, hit.lng, 17); }
  });
  $("#q").addEventListener("focus", loadCx, { once: true });

  function select(e) { state.sel = e; render(); if (e.kind === "dong" || e.kind === "cx") loadCx().then(() => state.sel === e && renderDetail()); }
  function focus(e) {
    select(e);
    if (e.kind === "seoul") map.fit(SEOUL_BOUNDS);
    else if (e.kind === "gu") map.fit(e.bounds, { maxZoom: Z_DONG + 0.5 });
    else if (e.lat != null) map.flyTo(e.lat, e.lng, e.kind === "dong" ? Z_CX : 17);
  }

  // ---- 상세 패널 ----
  const tip = $("#tip");
  const chart = d3.select("#chart");
  function lineage(e) {
    const out = [SEOUL];
    if (e.kind === "dong" || e.kind === "cx") out.push(guOf(e));
    if (e.kind === "cx" && dongOf(e)) out.push(dongOf(e));
    if (e.kind === "gu") out.push(e);
    if (e.kind !== "seoul" && e.kind !== "gu") out.push(e);
    return out;
  }

  function drawChart(series) {
    const node = chart.node();
    const w = node.clientWidth || 400, h = 220, m = { t: 12, r: 12, b: 22, l: 48 };
    chart.attr("viewBox", `0 0 ${w} ${h}`).selectAll("*").remove();
    const all = series.flatMap((s) => s.e.ppy).filter((v) => v != null);
    if (!all.length) return;
    const x = d3.scaleLinear([+years[0], +years.at(-1)], [m.l, w - m.r]);
    const y = d3.scaleLinear([0, d3.max(all) * 1.08], [h - m.b, m.t]).nice();
    chart.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line")
      .attr("x1", m.l).attr("x2", w - m.r).attr("y1", y).attr("y2", y);
    chart.append("g").attr("class", "axis").attr("transform", `translate(${m.l - 4},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(",")));
    chart.append("g").attr("class", "axis").attr("transform", `translate(0,${h - m.b})`)
      .call(d3.axisBottom(x).ticks(Math.min(years.length, 8)).tickFormat(d3.format("d")));
    chart.append("line").attr("class", "yearmark").attr("x1", x(+years[state.yi])).attr("x2", x(+years[state.yi])).attr("y1", m.t).attr("y2", h - m.b);
    const line = d3.line().defined((p) => p.v != null).x((p) => x(p.y)).y((p) => y(p.v));
    for (const s of series) {
      const pts = years.map((yy, i) => ({ y: +yy, v: ppy(s.e, i) }));
      chart.append("path").attr("class", "line").attr("stroke", s.col).attr("d", line(pts));
      if (s.e.kind === "cx") {
        chart.append("g").selectAll("circle").data(pts.filter((p) => p.v != null)).join("circle")
          .attr("cx", (p) => x(p.y)).attr("cy", (p) => y(p.v)).attr("r", 2.5).attr("fill", s.col);
      }
      const cur = pts[state.yi];
      if (cur.v != null) chart.append("circle").attr("cx", x(cur.y)).attr("cy", y(cur.v)).attr("r", 4.5)
        .attr("fill", s.col).attr("stroke", css("--surface-1")).attr("stroke-width", 2);
    }
    $("#chart-legend").innerHTML = series.length > 1 ? series.map((s) => `<span><i style="background:${s.col}"></i>${s.e.name}</span>`).join("") : "";
    const cross = chart.append("line").attr("class", "yearmark").attr("y1", m.t).attr("y2", h - m.b).style("opacity", 0);
    const idx = (ev) => Math.max(0, Math.min(years.length - 1, Math.round(x.invert(d3.pointer(ev)[0])) - +years[0]));
    chart.append("rect").attr("x", m.l).attr("y", m.t).attr("width", w - m.l - m.r).attr("height", h - m.t - m.b).attr("fill", "transparent")
      .on("mousemove", (ev) => {
        const i = idx(ev);
        cross.attr("x1", x(+years[i])).attr("x2", x(+years[i])).style("opacity", 1);
        tip.innerHTML = `<b>${years[i]}${partial(i) ? " (일부 월)" : ""}</b>` + series.map((s) =>
          `<span style="color:${s.col}">●</span> ${s.e.name} ${won(ppy(s.e, i))}만원 (${pct(yoy(s.e, i))}, ${fmt(cnt(s.e, i))}건)`).join("<br>");
        tip.hidden = false;
        tip.style.left = Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
        tip.style.top = ev.clientY + 14 + "px";
      })
      .on("mouseleave", () => { cross.style("opacity", 0); tip.hidden = true; })
      .on("click", (ev) => { state.yi = idx(ev); slider.value = state.yi; render(); });
  }

  function renderDetail() {
    const e = state.sel, i = state.yi;
    const path = lineage(e);
    $("#crumbs").innerHTML = path.slice(0, -1).map((p, k) => `<button data-k="${k}">${p.name}</button> › `).join("");
    $("#crumbs").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => focus(path[+b.dataset.k])));
    $("#detail-name").textContent = `${e.name} · ${years[i]}`;
    $("#detail-sub").textContent = e.kind === "cx"
      ? `${data.regions[e.sgg].name} ${e.dong} ${e.jibun || ""}${e.build_year ? ` · ${e.build_year}년 준공` : ""}${e.hh ? ` · ${fmt(e.hh)}세대` : ""}${e.bldg ? ` ${e.bldg}개 동` : ""}` : "";
    const y = yoy(e, i);
    $("#tiles").innerHTML = `
      <div class="tile"><div class="k">평당 중위가</div><div class="v">${won(ppy(e, i))}<small> 만원</small></div></div>
      <div class="tile"><div class="k">전년 대비</div><div class="v ${y > 0 ? "up" : y < 0 ? "down" : ""}">${y == null ? "–" : (y > 0 ? "▲ " : "▼ ") + Math.abs(y).toFixed(1) + "%"}</div></div>
      <div class="tile"><div class="k">거래 건수</div><div class="v">${fmt(cnt(e, i))}<small> 건</small></div></div>`;

    // 선택 대상(파랑) · 소속 자치구(주황) · 서울(회색)
    const series = [{ e: SEOUL, col: css("--series-ref") }];
    if (e.kind !== "seoul" && e.kind !== "gu") series.push({ e: guOf(e), col: css("--series-2") });
    if (e.kind !== "seoul") series.push({ e, col: css("--series-1") });
    $("#chart-title").innerHTML = `연도별 평당 중위가 <span class="unit">(만원/3.3㎡${rng("area") ? ` · 전용 ${rangeText("area")}` : ""})</span>`;
    drawChart(series);

    let extra = "";
    if (e.bands && filterOn()) {
      extra = `<p class="sub" style="margin-top:14px">필터 적용 중: 값은 조건에 맞는 단지만으로 다시 계산한 근사값입니다 (면적대별 표시는 생략).</p>`;
    } else if (e.bands) {
      const names = { small: "60㎡ 이하", mid: "60~85㎡", large: "85㎡ 초과" };
      const bmax = d3.max(Object.values(e.bands).flat()) || 1;
      extra = `<h3>면적대별 평당 중위가 (${years[i]})</h3><div class="bands">` + Object.entries(names).map(([k, n]) => {
        const v = e.bands[k][i];
        return `<div class="band-row"><span>${n}</span><span><span class="fill" style="width:${v ? (v / bmax) * 100 : 0}%"></span></span><span class="num">${won(v)}</span></div>`;
      }).join("") + "</div>";
    }
    if (e.kind === "cx") extra = `<h3 id="tr-title">최근 거래</h3><div id="trades"><p class="sub">불러오는 중…</p></div>`;
    $("#extra").innerHTML = extra;
    if (e.kind === "cx") renderTrades(e);
    renderTable();
  }

  // 단지 상세의 실거래 목록: 단지별 전체 거래 파일을 불러와 필터 조건(전용면적, 거래가)에 맞는 것만
  const tradeCache = new Map();
  const TRADE_ROWS = 15;
  async function renderTrades(e) {
    let all = e.recent || [];
    if (e.tf) {
      if (!tradeCache.has(e.tf)) tradeCache.set(e.tf, d3.json(`data/cx/${e.tf}.json`).then((d) => d.trades).catch(() => null));
      all = (await tradeCache.get(e.tf)) || all;
    }
    if (state.sel !== e || !$("#trades")) return;
    const conds = [];
    let rows = all;
    if (rng("area")) { rows = rows.filter((t) => within("area", Math.round(t[1]))); conds.push(`전용 ${rangeText("area")}`); }
    if (rng("price")) { rows = rows.filter((t) => within("price", t[3])); conds.push(`거래가 ${rangeText("price")}`); }
    $("#tr-title").innerHTML = conds.length
      ? `최근 거래 <span class="unit">(${conds.join(" · ")}: ${fmt(rows.length)}건 / 전체 ${fmt(all.length)}건)</span>`
      : `최근 거래 <span class="unit">(전체 ${fmt(all.length)}건)</span>`;
    $("#trades").innerHTML = rows.length
      ? `<table class="small-table"><thead><tr><th>계약일</th><th class="num">전용</th><th class="num">층</th><th class="num">거래가</th></tr></thead><tbody>` +
        rows.slice(0, TRADE_ROWS).map(([d, a, f, p]) => `<tr><td>${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}</td><td class="num">${a}㎡</td><td class="num">${f}</td><td class="num">${eok(p)}</td></tr>`).join("") +
        "</tbody></table>"
      : `<p class="sub">조건에 맞는 거래가 없습니다.</p>`;
  }

  // 순위표: 서울 → 자치구, 자치구 → 법정동, 법정동/단지 → 같은 동의 단지
  function renderTable() {
    const e = state.sel, i = state.yi;
    let rows, title, col;
    if (e.kind === "seoul") { rows = GU.map((c) => ent[`gu:${c}`]); title = "자치구·인근 시 순위"; col = "지역"; }
    else if (e.kind === "gu") { rows = Object.values(ent).filter((d) => d.kind === "dong" && d.sgg === e.sgg); title = `${e.name} 법정동 순위`; col = "법정동"; }
    else {
      const dk = e.kind === "dong" ? e : dongOf(e);
      rows = (cxList || []).filter((c) => c.sgg === e.sgg && c.dong === (dk ? dk.name : e.dong) && (passes(c) || c === e));
      title = `${data.regions[e.sgg].name} ${dk ? dk.name : e.dong} 단지 순위`; col = "단지";
      if (!cxList) title += " (불러오는 중…)";
    }
    rows = rows.filter((r) => cnt(r, i) > 0 || r.kind !== "cx").sort((a, b) => (ppy(b, i) ?? -1) - (ppy(a, i) ?? -1));
    $("#table-title").textContent = `${years[i]}년 ${title} (평당 중위가 기준)`;
    $("#rank-col").textContent = col;
    const tb = d3.select("#rank tbody").selectAll("tr").data(rows, (d) => d.key).join("tr")
      .classed("sel", (d) => d === e).on("click", (ev, d) => focus(d));
    tb.html((d, k) => `<td>${k + 1}</td><td>${d.name}</td><td class="num">${won(ppy(d, i))}만원</td>
      <td class="num ${yoy(d, i) > 0 ? "up" : yoy(d, i) < 0 ? "down" : ""}">${pct(yoy(d, i))}</td><td class="num">${fmt(cnt(d, i))}</td>`);
    tb.order();
  }

  // 단지 × 전용면적(1㎡)별 연간 중위가: 전용면적 필터를 걸 때만 불러온다
  let unitsMap = null, unitsP = null;
  function loadUnits() {
    unitsP ??= d3.json("data/units.json").then((d) => (unitsMap = d.items)).catch(() => (unitsMap = {}));
    return unitsP;
  }
  // 단지 c의 i번째 연도에서 면적 조건에 맞는 [평당가 중위값, 거래 수] 목록
  function unitPairs(c, i) {
    const out = [];
    for (const [a, lo, p, n] of unitsMap?.[c.id] || []) {
      if (!within("area", a)) continue;
      const j = i - lo;
      if (j >= 0 && j < p.length && p[j] != null && n[j]) out.push([p[j], n[j]]);
    }
    return out;
  }

  async function applyFilter() {
    const aggs = Object.values(ent).filter((e) => e.kind === "seoul" || e.kind === "gu" || e.kind === "dong");
    for (const e of aggs) { e.ppy0 ??= e.ppy; e.n0 ??= e.n; }
    const areaOn = !!rng("area");
    if (filterOn()) await loadCx();
    if (areaOn) await loadUnits();
    // 단지 값: 전용면적 조건이 있으면 그 면적의 거래만으로 다시 계산
    for (const c of cxList || []) {
      c.ppy0 ??= c.ppy; c.n0 ??= c.n;
      if (areaOn) {
        c.n = years.map((_, i) => d3.sum(unitPairs(c, i), (q) => q[1]));
        c.ppy = years.map((_, i) => { const ps = unitPairs(c, i); return ps.length ? wmedian(ps) : null; });
      } else { c.ppy = c.ppy0; c.n = c.n0; }
    }
    if (!filterOn()) {
      for (const e of aggs) { e.ppy = e.ppy0; e.n = e.n0; }
    } else {
      const groups = new Map(aggs.map((e) => [e, []]));
      for (const c of cxList) {
        if (!passes(c)) continue;
        if (c.sgg.startsWith("11")) groups.get(SEOUL).push(c);  // 서울 전체 = 서울 25개 구
        const g = guOf(c), d = dongOf(c);
        if (g) groups.get(g).push(c);
        if (d && groups.has(d)) groups.get(d).push(c);
      }
      for (const [e, list] of groups) {
        e.n = years.map((_, i) => d3.sum(list, (c) => c.n[i] || 0));
        e.ppy = years.map((_, i) => {
          if (e.n[i] < MIN_N[e.kind]) return null;
          // 면적 조건이 있으면 단지 안의 면적별 값을 그대로 모아 가중 중위값을 낸다
          const pairs = areaOn ? list.flatMap((c) => unitPairs(c, i))
            : list.filter((c) => c.ppy[i] != null && c.n[i]).map((c) => [c.ppy[i], c.n[i]]);
          return wmedian(pairs);
        });
      }
    }
    renderFilterBar();
    render();
  }

  function renderFilterBar() {
    const nHH = data.meta.complexes_households ?? 0;
    const box = $("#filters");
    box.innerHTML = Object.entries(FILTERS).map(([k, f]) => {
      const off = k === "hh" && nHH === 0;
      const on = !!rng(k);
      return `<button class="fbtn" data-k="${k}" aria-pressed="${on}" aria-haspopup="dialog"${off ? ` disabled title="세대수 정보 준비 중"` : ""}>` +
        `${f.title}${on ? `<b> ${rangeText(k)}</b>` : ""}<span class="caret">▾</span></button>`;
    }).join("") + (filterOn()
      ? `<span class="fstatus">조건에 맞는 단지 ${cxList ? fmt(cxList.filter(passes).length) : "…"}곳 <button class="linkbtn" id="freset">모두 해제</button></span>`
      : "");
    box.querySelectorAll(".fbtn").forEach((b) => b.addEventListener("click", (ev) => { ev.stopPropagation(); openPop(b.dataset.k, b); }));
    $("#freset")?.addEventListener("click", () => { state.filter = {}; closePop(); applyFilter(); });
  }

  // 필터 팝업: 누른 버튼 바로 아래에 작게 뜨고, 좌우 손잡이로 범위를 정한다
  let pop = null, popKey = null, applyT = null;
  function closePop() { pop?.remove(); pop = popKey = null; }
  function openPop(k, btn) {
    if (popKey === k) return closePop();
    closePop();
    const f = FILTERS[k];
    const [lo, hi] = rng(k) || [f.min, f.max];
    pop = document.createElement("div");
    pop.className = "fpop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", `${f.title} 범위`);
    pop.innerHTML = `<div class="fpop-head"><b>${f.title}</b><span class="fpop-val"></span></div>
      <div class="dual"><div class="track"></div><div class="fill"></div>
        <input type="range" class="lo" min="${f.min}" max="${f.max}" step="${f.step}" value="${lo}" aria-label="${f.title} 최소">
        <input type="range" class="hi" min="${f.min}" max="${f.max}" step="${f.step}" value="${hi}" aria-label="${f.title} 최대"></div>
      <div class="fpop-scale"><span>${f.fmt(f.min)}</span><span>${f.fmt(f.max)}+</span></div>
      <div class="fpop-foot"><small>${f.note}</small><button class="linkbtn reset">초기화</button></div>`;
    root.appendChild(pop);  // .viz-root 안에 둬야 색 변수(--surface-1 등)를 물려받는다
    popKey = k;
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left + scrollX, scrollX + innerWidth - pop.offsetWidth - 8)) + "px";
    pop.style.top = r.bottom + scrollY + 6 + "px";
    const a = pop.querySelector(".lo"), b = pop.querySelector(".hi");
    const sync = (moved) => {
      let x = +a.value, y = +b.value;
      if (x > y) { if (moved === a) b.value = y = x; else a.value = x = y; }
      const pc = (v) => ((v - f.min) / (f.max - f.min)) * 100;
      pop.querySelector(".fill").style.cssText = `left:${pc(x)}%;width:${pc(y) - pc(x)}%`;
      const all = x <= f.min && y >= f.max;
      state.filter[k] = all ? undefined : [x, y];
      if (all) delete state.filter[k];
      pop.querySelector(".fpop-val").textContent = all ? "전체" : rangeText(k);
      // 위쪽 손잡이가 아래쪽과 겹쳐도 잡을 수 있게
      a.style.zIndex = x >= f.max - f.step ? 3 : 2;
    };
    const changed = (ev) => {
      sync(ev?.target);
      clearTimeout(applyT);
      applyT = setTimeout(() => applyFilter({ keepPop: true }), 150);
    };
    a.addEventListener("input", changed);
    b.addEventListener("input", changed);
    pop.querySelector(".reset").addEventListener("click", () => { a.value = f.min; b.value = f.max; changed(); });
    pop.addEventListener("click", (ev) => ev.stopPropagation());
    sync();
  }
  document.addEventListener("click", closePop);
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closePop(); });
  addEventListener("resize", closePop);


  function render() {
    const i = state.yi;
    $("#year-label").textContent = years[i];
    $("#year-note").textContent = partial(i) ? `${data.meta.months_in_year[years[i]]}개월치 (진행 중)` : "";
    drawMap();
    renderDetail();
  }

  const m = data.meta;
  const f = (s) => (s ? `${s.slice(0, 4)}.${s.slice(4)}` : "–");
  $("#meta").textContent = `${f(m.first_month)} ~ ${f(m.last_month)} 실거래 · 확정 ${f(m.last_final_month)}까지 · 단지 ${fmt(m.complexes_located ?? 0)}곳 · 갱신 ${m.generated_at.slice(0, 10)}`;
  $("#app").hidden = false;
  map.resize();
  addEventListener("resize", () => renderDetail());
  renderFilterBar();
  render();
})();
