/* 서울 아파트 시세 지도 — data/seoul.json(etl.build 산출물)과 자치구 경계를 그린다. */
(async function () {
  const $ = (s) => document.querySelector(s);
  const css = (v) => getComputedStyle($(".viz-root")).getPropertyValue(v).trim();
  const fmt = d3.format(",");
  const pct = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(1) + "%");
  const won = (v) => (v == null ? "–" : fmt(Math.round(v)));
  const eok = (v) => (v == null ? "–" : (v / 10000).toFixed(2) + "억");

  // 순차(크기) 램프: 파랑 100→700. 발산(변동): 하락 파랑 ↔ 회색 ↔ 상승 빨강.
  const BLUE = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];

  let data, geo;
  try {
    [data, geo] = await Promise.all([d3.json("data/seoul.json"), d3.json("data/seoul_gu.geojson")]);
  } catch (e) {
    $("#meta").textContent = "";
    $("#empty").hidden = false;
    return;
  }
  if (!data.years.length) { $("#empty").hidden = false; $("#meta").textContent = ""; return; }

  const codeByName = Object.fromEntries(Object.entries(data.regions).map(([c, r]) => [r.name, c]));
  geo.features.forEach((f) => (f.properties.lawd = codeByName[f.properties.name]));
  const years = data.years;
  const GU = Object.keys(data.regions).filter((c) => c !== "seoul");

  const state = { metric: "ppy", yi: years.length - 1, sel: "seoul", playing: null };

  // 지표 값 꺼내기
  const ppy = (c, i) => data.regions[c].yearly[i]?.ppy ?? null;
  const cnt = (c, i) => data.regions[c].yearly[i]?.n ?? 0;
  const yoy = (c, i) => {
    const a = ppy(c, i), b = i > 0 ? ppy(c, i - 1) : null;
    return a != null && b != null ? (a / b - 1) * 100 : null;
  };
  const value = (c, i, m = state.metric) => (m === "ppy" ? ppy(c, i) : m === "yoy" ? yoy(c, i) : cnt(c, i) || null);
  const partial = (i) => (data.meta.months_in_year[years[i]] ?? 12) < 12;

  // 색 척도는 전 기간 고정 → 연도를 옮기면 색이 진해지는 것으로 상승이 보인다.
  function scale(m) {
    const all = GU.flatMap((c) => years.map((_, i) => value(c, i, m))).filter((v) => v != null);
    if (m === "yoy") {
      const lim = Math.min(30, Math.ceil(d3.quantile(all.map(Math.abs).sort(d3.ascending), 0.95) / 5) * 5) || 10;
      return d3.scaleDiverging([-lim, 0, lim], d3.interpolateRgbBasis([css("--down"), css("--mid"), css("--up")])).clamp(true);
    }
    const ext = d3.extent(all);
    return d3.scaleSequential(ext, d3.interpolateRgbBasis(BLUE)).clamp(true);
  }
  let color = scale(state.metric);

  // ---- 지도 ----
  const W = 640, H = 520;
  const svg = d3.select("#map").attr("viewBox", `0 0 ${W} ${H}`);
  const proj = d3.geoMercator().fitExtent([[10, 10], [W - 10, H - 10]], geo);
  const path = d3.geoPath(proj);
  const tip = $("#tip");
  const gus = svg.append("g").selectAll("path").data(geo.features).join("path")
    .attr("class", "gu").attr("d", path)
    .on("click", (e, f) => select(f.properties.lawd))
    .on("mousemove", (e, f) => showTip(e, f.properties.lawd))
    .on("mouseleave", () => (tip.hidden = true));
  const labels = svg.append("g").selectAll("g").data(geo.features).join("g")
    .attr("transform", (f) => `translate(${path.centroid(f)})`);
  labels.append("text").attr("dy", "-0.2em").text((f) => f.properties.name);
  const vals = labels.append("text").attr("class", "val").attr("dy", "1.1em");

  function label(c, i) {
    const v = value(c, i);
    if (v == null) return "";
    return state.metric === "ppy" ? fmt(Math.round(v)) : state.metric === "yoy" ? pct(v) : fmt(v) + "건";
  }

  function showTip(e, c) {
    const i = state.yi;
    tip.innerHTML = `<b>${data.regions[c].name} · ${years[i]}</b>
      평당 중위가 ${won(ppy(c, i))}만원<br>전년 대비 ${pct(yoy(c, i))}<br>거래 ${fmt(cnt(c, i))}건`;
    tip.hidden = false;
    tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = e.clientY + 14 + "px";
  }

  function legend() {
    const d = color.domain();
    const stops = d3.range(0, 1.0001, 0.1).map((t) => color(d[0] + t * (d[d.length - 1] - d[0])));
    const l = (v) => (state.metric === "yoy" ? pct(v) : fmt(Math.round(v)));
    const unit = state.metric === "ppy" ? "만원/3.3㎡" : state.metric === "n" ? "건" : "";
    $("#legend").innerHTML = `<span>${l(d[0])}</span>
      <span class="bar" style="background:linear-gradient(90deg,${stops.join(",")})"></span>
      <span>${l(d[d.length - 1])} ${unit}</span>
      <span style="margin-left:auto">회색: 거래 부족·자료 없음</span>`;
  }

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
    }, 900);
    render();
  });

  document.querySelectorAll(".seg").forEach((b) => b.addEventListener("click", () => {
    state.metric = b.dataset.metric;
    document.querySelectorAll(".seg").forEach((x) => x.setAttribute("aria-pressed", x === b));
    color = scale(state.metric);
    render();
  }));
  $("#reset").addEventListener("click", () => select("seoul"));
  function select(c) { state.sel = c; render(); }

  // ---- 상세 차트 ----
  const chart = d3.select("#chart");
  function drawChart() {
    const node = chart.node();
    const w = node.clientWidth || 400, h = 240, m = { t: 12, r: 64, b: 22, l: 44 };
    chart.attr("viewBox", `0 0 ${w} ${h}`).selectAll("*").remove();
    const series = [{ c: "seoul", col: css("--series-ref") }];
    if (state.sel !== "seoul") series.push({ c: state.sel, col: css("--series-1") });
    const pts = (c) => years.map((y, i) => ({ y: +y, v: ppy(c, i), i }));
    const all = series.flatMap((s) => pts(s.c).map((p) => p.v)).filter((v) => v != null);
    const x = d3.scaleLinear([+years[0], +years.at(-1)], [m.l, w - m.r]);
    const y = d3.scaleLinear([0, d3.max(all) * 1.08], [h - m.b, m.t]).nice();
    chart.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line")
      .attr("x1", m.l).attr("x2", w - m.r).attr("y1", y).attr("y2", y);
    chart.append("g").attr("class", "axis").attr("transform", `translate(${m.l - 4},0)`)
      .call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(",")));
    chart.append("g").attr("class", "axis").attr("transform", `translate(0,${h - m.b})`)
      .call(d3.axisBottom(x).ticks(Math.min(years.length, 8)).tickFormat(d3.format("d")));
    chart.append("line").attr("class", "yearmark")
      .attr("x1", x(+years[state.yi])).attr("x2", x(+years[state.yi])).attr("y1", m.t).attr("y2", h - m.b);
    const line = d3.line().defined((p) => p.v != null).x((p) => x(p.y)).y((p) => y(p.v));
    for (const s of series) {
      const p = pts(s.c);
      chart.append("path").attr("class", "line").attr("stroke", s.col).attr("d", line(p));
      const cur = p[state.yi];
      if (cur.v != null) chart.append("circle").attr("cx", x(cur.y)).attr("cy", y(cur.v)).attr("r", 4.5)
        .attr("fill", s.col).attr("stroke", css("--surface-1")).attr("stroke-width", 2);
      const last = [...p].reverse().find((q) => q.v != null);
      if (last) chart.append("text").attr("class", "lbl").attr("x", x(last.y) + 6).attr("y", y(last.v) + 4)
        .text(data.regions[s.c].name);
    }
    // 십자선 + 툴팁
    const cross = chart.append("line").attr("class", "yearmark").attr("y1", m.t).attr("y2", h - m.b).style("opacity", 0);
    chart.append("rect").attr("x", m.l).attr("y", m.t).attr("width", w - m.l - m.r).attr("height", h - m.t - m.b)
      .attr("fill", "transparent")
      .on("mousemove", (e) => {
        const [mx] = d3.pointer(e);
        const i = Math.max(0, Math.min(years.length - 1, Math.round(x.invert(mx)) - +years[0]));
        cross.attr("x1", x(+years[i])).attr("x2", x(+years[i])).style("opacity", 1);
        tip.innerHTML = `<b>${years[i]}${partial(i) ? " (일부 월)" : ""}</b>` + series.map((s) =>
          `<span style="color:${s.col}">●</span> ${data.regions[s.c].name} ${won(ppy(s.c, i))}만원 (${pct(yoy(s.c, i))})`).join("<br>");
        tip.hidden = false;
        tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
        tip.style.top = e.clientY + 14 + "px";
      })
      .on("mouseleave", () => { cross.style("opacity", 0); tip.hidden = true; })
      .on("click", (e) => {
        const [mx] = d3.pointer(e);
        state.yi = Math.max(0, Math.min(years.length - 1, Math.round(x.invert(mx)) - +years[0]));
        slider.value = state.yi; render();
      });
  }

  function render() {
    const i = state.yi, c = state.sel, R = data.regions[c];
    $("#year-label").textContent = years[i];
    const miy = data.meta.months_in_year[years[i]];
    $("#year-note").textContent = partial(i) ? `${miy}개월치 집계 (진행 중)` : "";
    gus.attr("fill", (f) => { const v = value(f.properties.lawd, i); return v == null ? css("--empty") : color(v); })
      .classed("sel", (f) => f.properties.lawd === c);
    vals.text((f) => label(f.properties.lawd, i));
    // 진한 칸 위에서는 흰 글씨로 바꿔 대비를 유지한다.
    labels.classed("on-dark", (f) => { const v = value(f.properties.lawd, i); return v != null && d3.lab(color(v)).l < 58; });
    legend();

    $("#detail-name").textContent = `${R.name} · ${years[i]}`;
    $("#reset").hidden = c === "seoul";
    const y = yoy(c, i);
    $("#tiles").innerHTML = `
      <div class="tile"><div class="k">평당 중위가</div><div class="v">${won(ppy(c, i))}<small> 만원</small></div></div>
      <div class="tile"><div class="k">전년 대비</div><div class="v ${y > 0 ? "up" : y < 0 ? "down" : ""}">${y == null ? "–" : (y > 0 ? "▲ " : "▼ ") + Math.abs(y).toFixed(1) + "%"}</div></div>
      <div class="tile"><div class="k">거래 건수</div><div class="v">${fmt(cnt(c, i))}<small> 건</small></div></div>`;
    drawChart();

    const bandNames = { small: "60㎡ 이하", mid: "60~85㎡", large: "85㎡ 초과" };
    const bmax = d3.max(Object.values(R.bands).flatMap((a) => a)) || 1;
    $("#bands").innerHTML = Object.entries(bandNames).map(([k, n]) => {
      const v = R.bands[k][i];
      return `<div class="band-row"><span>${n}</span><span class="track"><span class="fill" style="display:block;width:${v ? (v / bmax) * 100 : 0}%"></span></span><span class="num">${won(v)}</span></div>`;
    }).join("");

    $("#table-title").textContent = `${years[i]}년 자치구 순위 (평당 중위가 기준)`;
    const rows = GU.map((g) => ({ g, p: ppy(g, i), y: yoy(g, i), n: cnt(g, i) }))
      .sort((a, b) => (b.p ?? -1) - (a.p ?? -1));
    const tb = d3.select("#rank tbody").selectAll("tr").data(rows, (d) => d.g).join("tr")
      .classed("sel", (d) => d.g === c).on("click", (e, d) => select(d.g));
    tb.html((d, k) => `<td>${k + 1}</td><td>${data.regions[d.g].name}</td><td class="num">${won(d.p)}만원</td>
      <td class="num ${d.y > 0 ? "up" : d.y < 0 ? "down" : ""}">${pct(d.y)}</td><td class="num">${fmt(d.n)}</td>`);
    tb.order();
  }

  const m = data.meta;
  const f = (s) => (s ? `${s.slice(0, 4)}.${s.slice(4)}` : "–");
  $("#meta").textContent = `${f(m.first_month)} ~ ${f(m.last_month)} 실거래 · 확정 ${f(m.last_final_month)}까지 · 갱신 ${m.generated_at.slice(0, 10)}`;
  $("#app").hidden = false;
  addEventListener("resize", drawChart);
  render();
})();
