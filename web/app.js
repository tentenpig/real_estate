/* 서울 아파트 시세 지도
 * 확대 단계에 따라 자치구(색칠) → 법정동(원) → 단지(원 + 가격 라벨)로 내려간다.
 * 데이터: data/seoul.json, data/complexes.json (etl.build 산출물), data/seoul_gu.geojson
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
    [data, geo] = await Promise.all([d3.json("data/seoul.json"), d3.json("data/seoul_gu.geojson")]);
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

  const state = { metric: "ppy", yi: years.length - 1, sel: SEOUL, playing: null };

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
    const all = pool.flatMap((e) => years.map((_, i) => value(e, i, m))).filter((v) => v != null).sort(d3.ascending);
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

  // ---- 지도 ----
  const map = L.map("map", { preferCanvas: true, minZoom: 10, maxZoom: 18, zoomSnap: 0.5 });
  const tiles = dark ? "dark_all" : "light_all";
  L.tileLayer(`https://{s}.basemaps.cartocdn.com/${tiles}/{z}/{x}/{y}{r}.png`, {
    subdomains: "abcd", maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(map);
  map.createPane("labels").style.zIndex = 650;
  map.getPane("labels").style.pointerEvents = "none";

  const guByName = Object.fromEntries(GU.map((c) => [data.regions[c].name, ent[`gu:${c}`]]));
  const guLayer = L.geoJSON(geo, {
    style: () => ({ weight: 1.5, color: css("--stroke") }),
    onEachFeature: (f, layer) => {
      const e = guByName[f.properties.name];
      f.properties.ent = e;
      e.layer = layer;
      e.center = (([lng, lat]) => [lat, lng])(d3.geoCentroid(f));
      layer.on("click", () => { select(e); map.flyToBounds(layer.getBounds(), { maxZoom: Z_DONG + 0.5, duration: 0.6 }); });
    },
  }).addTo(map);
  map.fitBounds(guLayer.getBounds(), { padding: [10, 10] });
  const SEOUL_BOUNDS = guLayer.getBounds();

  const guLabels = L.layerGroup().addTo(map);
  const dongLayer = L.layerGroup();
  const dongLabels = L.layerGroup();
  const cxLayer = L.layerGroup();
  const cxLabels = L.layerGroup();

  const level = () => (map.getZoom() < Z_DONG ? "gu" : map.getZoom() < Z_CX ? "dong" : "cx");
  const label = (cls, html, bg) => L.divIcon({ className: cls, html: bg ? `<div style="background:${bg};color:${inkOn(bg)}">${html}</div>` : `<div>${html}</div>`, iconSize: [0, 0] });

  function drawGu() {
    const lv = level();
    guLayer.eachLayer((layer) => {
      const e = layer.feature.properties.ent;
      const sel = state.sel === e || (state.sel.sgg === e.sgg && state.sel.kind !== "seoul");
      // 자치구 툴팁은 자치구 단계에서만 (동·단지 툴팁과 겹치지 않게)
      if (lv === "gu" && !layer.getTooltip()) layer.bindTooltip(() => tipHtml(e), { sticky: true });
      if (lv !== "gu" && layer.getTooltip()) layer.unbindTooltip();
      layer.setStyle(lv === "gu"
        ? { fillColor: fill(e), fillOpacity: 0.78, color: sel ? css("--text-primary") : css("--stroke"), weight: sel ? 3 : 1.5 }
        : { fillColor: css("--text-secondary"), fillOpacity: sel ? 0 : 0.06, color: sel ? css("--text-primary") : css("--text-secondary"), weight: sel ? 2.5 : 1, opacity: 0.6 });
    });
    guLabels.clearLayers();
    if (lv !== "gu") return;
    for (const c of GU) {
      const e = ent[`gu:${c}`];
      L.marker(e.center, { icon: label("gu-label", `<b>${e.name}</b><span>${valueText(e)}</span>`), interactive: false, pane: "labels" }).addTo(guLabels);
    }
  }

  const dongs = Object.values(ent).filter((e) => e.kind === "dong" && e.lat != null);
  function drawDong() {
    dongLayer.clearLayers(); dongLabels.clearLayers();
    if (level() !== "dong") { dongLayer.remove(); dongLabels.remove(); return; }
    dongLayer.addTo(map);
    const nMax = d3.max(dongs, (e) => cnt(e, state.yi)) || 1;
    const r = d3.scaleSqrt([0, nMax], [5, 24]);
    const showLabels = map.getZoom() >= Z_DONG + 1;
    for (const e of dongs) {
      const sel = state.sel === e;
      L.circleMarker([e.lat, e.lng], {
        radius: r(cnt(e, state.yi)), fillColor: fill(e), fillOpacity: 0.85,
        color: sel ? css("--text-primary") : css("--stroke"), weight: sel ? 3 : 1.5,
      }).bindTooltip(() => tipHtml(e), { sticky: true })
        .on("click", () => { select(e); map.flyTo([e.lat, e.lng], Z_CX, { duration: 0.6 }); })
        .addTo(dongLayer);
      if (showLabels && cnt(e, state.yi)) {
        L.marker([e.lat, e.lng], { icon: label("dong-label", `<b>${e.name}</b><span>${valueText(e)}</span>`), interactive: false, pane: "labels" }).addTo(dongLabels);
      }
    }
    if (showLabels) dongLabels.addTo(map); else dongLabels.remove();
  }

  async function drawCx() {
    cxLayer.clearLayers(); cxLabels.clearLayers();
    if (level() !== "cx") { cxLayer.remove(); cxLabels.remove(); setLevelNote(); return; }
    await loadCx();
    if (level() !== "cx") return;
    cxLayer.addTo(map);
    const b = map.getBounds().pad(0.25);
    const i = state.yi;
    // 해당 연도 거래가 없는 단지는 작게, 회색으로
    const vis = cxList.filter((e) => b.contains([e.lat, e.lng]));
    const labelled = map.getZoom() >= Z_CX_LABEL ? vis.filter((e) => value(e, i) != null).sort((a, z) => cnt(z, i) - cnt(a, i)).slice(0, 250) : [];
    const labelSet = new Set(labelled);
    for (const e of vis) {
      const has = value(e, i) != null, sel = state.sel === e;
      L.circleMarker([e.lat, e.lng], {
        radius: has ? (labelSet.has(e) ? 4 : 7) : 4, fillColor: fill(e), fillOpacity: has ? 0.9 : 0.6,
        color: sel ? css("--text-primary") : css("--stroke"), weight: sel ? 3 : 1.5,
      }).bindTooltip(() => tipHtml(e), { sticky: true })
        .on("click", () => select(e))
        .addTo(cxLayer);
    }
    for (const e of labelled) {
      const bg = fill(e);
      L.marker([e.lat, e.lng], { icon: label("cx-label", `${valueText(e)}<span class="nm">${e.name}</span>`, bg), interactive: false, pane: "labels" }).addTo(cxLabels);
    }
    cxLabels.addTo(map);
    setLevelNote(vis.length);
  }

  function setLevelNote(nVisible) {
    const lv = level();
    const txt = {
      gu: "자치구별 · 확대하면 법정동 → 단지 순으로 자세히 보입니다",
      dong: "법정동별 · 원 크기 = 거래량 · 더 확대하면 단지가 보입니다",
      cx: cxList && !cxList.length ? "단지 좌표가 아직 수집되지 않았습니다 (README의 '단지 좌표 수집' 참고)"
        : `단지별 · 화면 안 ${nVisible ?? ""}개 단지${map.getZoom() < Z_CX_LABEL ? " · 더 확대하면 가격이 표시됩니다" : ""}`,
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
  map.on("zoomend", drawMap);
  map.on("moveend", () => { if (level() === "cx") drawCx(); });
  map.on("zoomend", () => { if (map.getZoom() >= Z_DONG - 0.5) loadCx(); });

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
    if (hit) { select(hit); map.flyTo([hit.lat, hit.lng], 17, { duration: 0.8 }); }
  });
  $("#q").addEventListener("focus", loadCx, { once: true });

  function select(e) { state.sel = e; render(); if (e.kind === "dong" || e.kind === "cx") loadCx().then(() => state.sel === e && renderDetail()); }
  function focus(e) {
    select(e);
    if (e.kind === "seoul") map.flyToBounds(SEOUL_BOUNDS, { duration: 0.6 });
    else if (e.kind === "gu") map.flyToBounds(e.layer.getBounds(), { maxZoom: Z_DONG + 0.5, duration: 0.6 });
    else if (e.lat != null) map.flyTo([e.lat, e.lng], e.kind === "dong" ? Z_CX : 17, { duration: 0.6 });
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
      ? `${data.regions[e.sgg].name} ${e.dong} ${e.jibun || ""}${e.build_year ? ` · ${e.build_year}년 준공` : ""}` : "";
    const y = yoy(e, i);
    $("#tiles").innerHTML = `
      <div class="tile"><div class="k">평당 중위가</div><div class="v">${won(ppy(e, i))}<small> 만원</small></div></div>
      <div class="tile"><div class="k">전년 대비</div><div class="v ${y > 0 ? "up" : y < 0 ? "down" : ""}">${y == null ? "–" : (y > 0 ? "▲ " : "▼ ") + Math.abs(y).toFixed(1) + "%"}</div></div>
      <div class="tile"><div class="k">거래 건수</div><div class="v">${fmt(cnt(e, i))}<small> 건</small></div></div>`;

    // 선택 대상(파랑) · 소속 자치구(주황) · 서울(회색)
    const series = [{ e: SEOUL, col: css("--series-ref") }];
    if (e.kind !== "seoul" && e.kind !== "gu") series.push({ e: guOf(e), col: css("--series-2") });
    if (e.kind !== "seoul") series.push({ e, col: css("--series-1") });
    drawChart(series);

    let extra = "";
    if (e.bands) {
      const names = { small: "60㎡ 이하", mid: "60~85㎡", large: "85㎡ 초과" };
      const bmax = d3.max(Object.values(e.bands).flat()) || 1;
      extra = `<h3>면적대별 평당 중위가 (${years[i]})</h3><div class="bands">` + Object.entries(names).map(([k, n]) => {
        const v = e.bands[k][i];
        return `<div class="band-row"><span>${n}</span><span><span class="fill" style="width:${v ? (v / bmax) * 100 : 0}%"></span></span><span class="num">${won(v)}</span></div>`;
      }).join("") + "</div>";
    }
    if (e.kind === "cx" && e.recent?.length) {
      extra = `<h3>최근 거래</h3><table class="small-table"><thead><tr><th>계약일</th><th class="num">전용</th><th class="num">층</th><th class="num">거래가</th></tr></thead><tbody>` +
        e.recent.map(([d, a, f, p]) => `<tr><td>${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}</td><td class="num">${a}㎡</td><td class="num">${f}</td><td class="num">${eok(p)}</td></tr>`).join("") +
        "</tbody></table>";
    }
    $("#extra").innerHTML = extra;
    renderTable();
  }

  // 순위표: 서울 → 자치구, 자치구 → 법정동, 법정동/단지 → 같은 동의 단지
  function renderTable() {
    const e = state.sel, i = state.yi;
    let rows, title, col;
    if (e.kind === "seoul") { rows = GU.map((c) => ent[`gu:${c}`]); title = "자치구 순위"; col = "자치구"; }
    else if (e.kind === "gu") { rows = Object.values(ent).filter((d) => d.kind === "dong" && d.sgg === e.sgg); title = `${e.name} 법정동 순위`; col = "법정동"; }
    else {
      const dk = e.kind === "dong" ? e : dongOf(e);
      rows = (cxList || []).filter((c) => c.sgg === e.sgg && c.dong === (dk ? dk.name : e.dong));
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
  map.invalidateSize();
  addEventListener("resize", () => renderDetail());
  render();
})();
