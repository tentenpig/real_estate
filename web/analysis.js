// 가격 변동 요인 분석 페이지. 데이터: data/analysis.json (etl/analysis.py)
(async function () {
  const $ = (s) => document.querySelector(s);
  const root = document.querySelector(".viz-root");
  const css = (v) => getComputedStyle(root).getPropertyValue(v).trim();
  const tip = $("#tip");
  const fmt = d3.format(",");
  const P = (logv) => (Math.exp(logv) - 1) * 100;                      // log 차이 → %
  const sgn = (v, d = 1) => (v == null ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d) + "%");
  const ym = (s) => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, 15);
  const ymText = (s) => `${s.slice(0, 4)}.${s.slice(4, 6)}`;
  const dText = (s) => s.replaceAll("-", ".");

  let data;
  try {
    const r = await fetch("data/analysis.json", { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    data = await r.json();
  } catch (e) {
    $("#empty").hidden = false;
    $("#meta").textContent = "";
    return;
  }
  $("#app").hidden = false;

  const months = data.months;
  const T = months.length;
  const base = months.indexOf(data.meta.base_month);
  const idx = data.seoul.index.map((v) => (v == null ? null : Math.exp(v) * 100));
  const med = data.seoul.median_ppy;
  const medBase = med[base];
  const medIdx = med.map((v) => (v == null || !medBase ? null : (v / medBase) * 100));
  const vol = data.seoul.volume;
  const lastFinal = data.meta.last_final_month;
  const events = data.events;

  $("#base-label").textContent = ymText(data.meta.base_month);
  $("#meta").textContent = `${ymText(months[0])} ~ ${ymText(months.at(-1))} 실거래 ${fmt(data.meta.rows_used)}건 · 분석 이슈 ${events.length}개 · 갱신 ${data.meta.generated_at.slice(0, 10)}`;

  const KIND = { tighten: "규제 강화", loosen: "규제 완화", rate: "금리", supply: "공급", shock: "거시·사회 충격" };
  const PRICE = {
    up: "가격 상승 효과", down: "가격 하락 효과", trend: "기존 추세와 구분 안 됨",
    weak: "약한 신호", none: "가격 효과 뚜렷하지 않음", na: "비교 집단 없음",
  };
  const VOLUME = { down: "거래 급감", up: "거래 증가", flat: "거래량 변화 작음", na: "" };

  const state = { cmp: "median", sel: null };

  // ------------------------------------------------------------ 공통
  function showTip(ev, html) {
    tip.innerHTML = html;
    tip.hidden = false;
    tip.style.left = Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = ev.clientY + 14 + "px";
  }
  const hideTip = () => (tip.hidden = true);
  function frame(svg, h, m) {
    const node = svg.node();
    const w = node.clientWidth || 600;
    svg.attr("viewBox", `0 0 ${w} ${h}`).selectAll("*").remove();
    return { w, h, m };
  }
  function grid(svg, y, f) {
    svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line")
      .attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y).attr("y2", y);
  }
  const ci = (s) => (s ? [P(s.est - 1.96 * s.se), P(s.est + 1.96 * s.se)] : null);
  const ciText = (s) => { const c = ci(s); return c ? `${sgn(c[0])} ~ ${sgn(c[1])}` : ""; };
  const arrow = (v) => (v == null ? "" : v > 0 ? `<span class="mk up">▲</span>` : v < 0 ? `<span class="mk down">▼</span>` : "");

  // ------------------------------------------------------------ 메인 차트
  function drawMain() {
    const svg = d3.select("#main-chart");
    const f = frame(svg, 300, { t: 22, r: 56, b: 24, l: 44 });
    const x = d3.scaleTime([ym(months[0]), ym(months.at(-1))], [f.m.l, f.w - f.m.r]);
    const series = [{ name: "가격지수", v: idx, col: css("--series-1") }];
    if (state.cmp === "median") series.push({ name: "평당 중위가", v: medIdx, col: css("--series-2") });
    const all = series.flatMap((s) => s.v).filter((v) => v != null);
    const y = d3.scaleLinear([0, d3.max(all) * 1.05], [f.h - f.m.b, f.m.t]).nice();
    grid(svg, y, f);
    // 미확정 구간
    if (lastFinal && months.indexOf(lastFinal) < T - 1) {
      const x0 = x(ym(lastFinal)) + 3;
      svg.append("rect").attr("x", x0).attr("y", f.m.t).attr("width", f.w - f.m.r - x0).attr("height", f.h - f.m.t - f.m.b)
        .attr("fill", css("--grid")).attr("opacity", 0.6);
      svg.append("text").attr("class", "k0").attr("x", f.w - f.m.r).attr("y", f.h - f.m.b - 6).attr("text-anchor", "end").text("미확정");
    }
    svg.append("g").attr("class", "axis").attr("transform", `translate(${f.m.l - 4},0)`).call(d3.axisLeft(y).ticks(5));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${f.h - f.m.b})`)
      .call(d3.axisBottom(x).ticks(d3.timeYear.every(f.w < 700 ? 4 : 2)).tickFormat(d3.timeFormat("%Y")));
    svg.append("line").attr("class", "zero").attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y(100)).attr("y2", y(100)).attr("opacity", 0.35);

    // 이슈 표시
    const evg = svg.append("g");
    for (const e of events) {
      const xx = x(new Date(e.effective));
      const sel = state.sel === e;
      evg.append("line").attr("class", "evline" + (sel ? " sel" : "")).attr("x1", xx).attr("x2", xx).attr("y1", f.m.t).attr("y2", f.h - f.m.b);
      evg.append("path").attr("class", "evmark" + (sel ? " sel" : "")).attr("d", `M${xx - 5},${f.m.t - 12}h10l-5,7z`);
      evg.append("rect").attr("class", "evhit").attr("x", xx - 7).attr("y", f.m.t - 16).attr("width", 14).attr("height", 18)
        .on("mousemove", (ev) => showTip(ev, `<b>${e.title}</b>${dText(e.effective)} · ${KIND[e.kind]}<br><span class="sub">눌러서 결과 보기</span>`))
        .on("mouseleave", hideTip)
        .on("click", () => select(e));
    }

    const line = d3.line().defined((d) => d.v != null).x((d) => x(ym(d.m))).y((d) => y(d.v));
    for (const s of series) {
      svg.append("path").attr("class", "line").attr("stroke", s.col).attr("d", line(months.map((m, i) => ({ m, v: s.v[i] }))));
      const li = s.v.findLastIndex((v) => v != null);
      svg.append("text").attr("class", "endlabel").attr("x", x(ym(months[li])) + 6).attr("y", y(s.v[li]) + 4).text(Math.round(s.v[li]));
    }
    $("#main-legend").innerHTML = series.length > 1
      ? series.map((s) => `<span><i style="background:${s.col}"></i>${s.name}${s.name === "평당 중위가" ? " (같은 기준월 = 100)" : ""}</span>`).join("")
      : "";

    const cross = svg.append("line").attr("class", "cross").attr("y1", f.m.t).attr("y2", f.h - f.m.b).style("opacity", 0);
    const dots = series.map((s) => svg.append("circle").attr("r", 4).attr("fill", s.col).attr("stroke", css("--surface-1")).attr("stroke-width", 2).style("opacity", 0));
    svg.insert("rect", "g:nth-child(1)").attr("x", f.m.l).attr("y", f.m.t).attr("width", f.w - f.m.l - f.m.r).attr("height", f.h - f.m.t - f.m.b)
      .attr("fill", "transparent")
      .on("mousemove", (ev) => {
        const dt = x.invert(d3.pointer(ev)[0]);
        const i = Math.max(0, Math.min(T - 1, (dt.getFullYear() - +months[0].slice(0, 4)) * 12 + dt.getMonth()));
        const xx = x(ym(months[i]));
        cross.attr("x1", xx).attr("x2", xx).style("opacity", 1);
        series.forEach((s, j) => s.v[i] != null ? dots[j].attr("cx", xx).attr("cy", y(s.v[i])).style("opacity", 1) : dots[j].style("opacity", 0));
        const yoy = i >= 12 && idx[i] && idx[i - 12] ? (idx[i] / idx[i - 12] - 1) * 100 : null;
        showTip(ev, `<b>${ymText(months[i])}${lastFinal && months[i] > lastFinal ? " (미확정)" : ""}</b>` +
          `<span style="color:${series[0].col}">●</span> 가격지수 ${idx[i] == null ? "–" : idx[i].toFixed(1)} (1년 전 대비 ${sgn(yoy)})<br>` +
          (med[i] != null ? `<span style="color:${css("--series-2")}">●</span> 평당 중위가 ${fmt(Math.round(med[i]))}만원<br>` : "") +
          `거래 ${fmt(vol[i])}건`);
      })
      .on("mouseleave", () => { cross.style("opacity", 0); dots.forEach((d) => d.style("opacity", 0)); hideTip(); });
    // 이슈 표시를 맨 위로
    evg.raise();
  }

  // ------------------------------------------------------------ 이슈 상세
  function lineChart(svgSel, opts) {
    // opts: {xs: [label...], xfmt, series: [{name, v, col, dash}], band: {lo, hi}, zeroLine, vline (x value), yfmt, tipTitle(i), tipExtra(i)}
    const svg = d3.select(svgSel);
    const f = frame(svg, 240, { t: 14, r: 80, b: 24, l: 44 });
    const n = opts.xs.length;
    const x = d3.scaleLinear([0, n - 1], [f.m.l, f.w - f.m.r]);
    const vals = opts.series.flatMap((s) => s.v).concat(opts.band ? [...opts.band.lo, ...opts.band.hi] : []).filter((v) => v != null);
    let [lo, hi] = d3.extent(vals.concat([0]));
    const pad = (hi - lo) * 0.08 || 1;
    const y = d3.scaleLinear([lo - pad, hi + pad], [f.h - f.m.b, f.m.t]).nice();
    grid(svg, y, f);
    svg.append("g").attr("class", "axis").attr("transform", `translate(${f.m.l - 4},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => v + "%"));
    const tickIdx = opts.xs.map((_, i) => i).filter((i) => opts.xTick(i));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${f.h - f.m.b})`)
      .call(d3.axisBottom(x).tickValues(tickIdx).tickFormat((i) => opts.xfmt(i)));
    svg.append("line").attr("class", "zero").attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y(0)).attr("y2", y(0));
    if (opts.vline != null) {
      svg.append("line").attr("class", "cross").attr("x1", x(opts.vline)).attr("x2", x(opts.vline)).attr("y1", f.m.t).attr("y2", f.h - f.m.b);
      svg.append("text").attr("class", "k0").attr("x", x(opts.vline) + 4).attr("y", f.m.t + 8).text("시행");
    }
    if (opts.band) {
      const area = d3.area().defined((_, i) => opts.band.lo[i] != null).x((_, i) => x(i)).y0((_, i) => y(opts.band.lo[i])).y1((_, i) => y(opts.band.hi[i]));
      svg.append("path").attr("class", "band").attr("d", area(opts.xs));
    }
    const line = d3.line().defined((d) => d != null).x((_, i) => x(i)).y((d) => y(d));
    const placed = [];
    for (const s of opts.series) {
      const p = svg.append("path").attr("d", line(s.v));
      if (s.dash) p.attr("class", "trend"); else p.attr("class", "line").attr("stroke", s.col);
      if (!s.dash && opts.dots) {
        svg.append("g").selectAll("circle").data(s.v.map((v, i) => [i, v]).filter((d) => d[1] != null)).join("circle")
          .attr("cx", (d) => x(d[0])).attr("cy", (d) => y(d[1])).attr("r", 2.5).attr("fill", s.col);
      }
      if (s.label) {
        const li = s.v.findLastIndex((v) => v != null);
        let ly = y(s.v[li]) + 4;
        for (const q of placed) if (Math.abs(q - ly) < 13) ly = q + (ly >= q ? 13 : -13);
        placed.push(ly);
        svg.append("text").attr("class", "endlabel").attr("x", x(li) + 6).attr("y", ly).text(s.label);
      }
    }
    const cross = svg.append("line").attr("class", "cross").attr("y1", f.m.t).attr("y2", f.h - f.m.b).style("opacity", 0);
    svg.append("rect").attr("x", f.m.l).attr("y", f.m.t).attr("width", f.w - f.m.l - f.m.r).attr("height", f.h - f.m.t - f.m.b).attr("fill", "transparent")
      .on("mousemove", (ev) => {
        const i = Math.max(0, Math.min(n - 1, Math.round(x.invert(d3.pointer(ev)[0]))));
        cross.attr("x1", x(i)).attr("x2", x(i)).style("opacity", 1);
        showTip(ev, `<b>${opts.tipTitle(i)}</b>` + opts.series.map((s) =>
          `${s.dash ? "┄" : `<span style="color:${s.col}">●</span>`} ${s.name} ${sgn(s.v[i])}`).join("<br>") + (opts.tipExtra ? opts.tipExtra(i) : ""));
      })
      .on("mouseleave", () => { cross.style("opacity", 0); hideTip(); });
  }

  function barChart(svgSel, xs, v, vline, xfmt, xTick, tipTitle) {
    const svg = d3.select(svgSel);
    const f = frame(svg, 240, { t: 14, r: 80, b: 24, l: 44 });
    const x = d3.scaleBand(xs.map((_, i) => i), [f.m.l, f.w - f.m.r]).padding(0.25);
    const y = d3.scaleLinear([0, d3.max(v) * 1.1 || 1], [f.h - f.m.b, f.m.t]).nice();
    grid(svg, y, f);
    svg.append("g").attr("class", "axis").attr("transform", `translate(${f.m.l - 4},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(",")));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${f.h - f.m.b})`)
      .call(d3.axisBottom(x).tickValues(xs.map((_, i) => i).filter(xTick)).tickFormat(xfmt));
    const r = Math.min(4, x.bandwidth() / 2);
    svg.append("g").selectAll("path").data(v.map((d, i) => [i, d])).join("path")
      .attr("fill", (d) => (d[0] >= vline ? css("--series-1") : css("--series-ref")))
      .attr("d", (d) => {
        const x0 = x(d[0]), bw = x.bandwidth(), y0 = y(0), y1 = y(d[1] || 0);
        const rr = Math.min(r, y0 - y1);
        return `M${x0},${y0}V${y1 + rr}Q${x0},${y1} ${x0 + rr},${y1}H${x0 + bw - rr}Q${x0 + bw},${y1} ${x0 + bw},${y1 + rr}V${y0}Z`;
      });
    svg.append("g").selectAll("rect").data(v.map((d, i) => [i, d])).join("rect")
      .attr("x", (d) => x(d[0]) - 1).attr("width", x.bandwidth() + 2).attr("y", f.m.t).attr("height", f.h - f.m.t - f.m.b).attr("fill", "transparent")
      .on("mousemove", (ev, d) => showTip(ev, `<b>${tipTitle(d[0])}</b>${fmt(d[1])}건`))
      .on("mouseleave", hideTip);
  }

  const relMonth = (e, k) => {
    const m0 = months.indexOf(e.effective.slice(0, 4) + e.effective.slice(5, 7));
    return months[m0 + k];
  };

  function renderDetail() {
    const e = state.sel;
    $("#ev-date").textContent = `${dText(e.effective)} 시행` + (e.announced && e.announced !== e.effective ? ` · ${dText(e.announced)} 발표` : "") + ` · ${KIND[e.kind]}`;
    $("#ev-title").textContent = e.title;
    $("#ev-desc").textContent = e.desc;
    const v = e.verdict || { price: "na", volume: "na" };
    const did = e.did;
    const pills = [];
    pills.push(e.design === "did" ? `비교: ${e.treated_label} vs ${e.control_label}` : "서울 전체 · 비교 집단 없음");
    if (did) {
      pills.push(PRICE[v.price]);
      if (VOLUME[v.volume]) pills.push(VOLUME[v.volume]);
    } else if (e.its && e.its.summary) {
      pills.push("인과 효과가 아닌 시점 변화");
    }
    $("#ev-pills").innerHTML = pills.map((p) => `<span class="pill">${p}</span>`).join("");

    const tiles = [];
    const tile = (k, val, s) => `<div class="tile"><div class="k">${k}</div><div class="v">${val}</div>${s ? `<div class="s">${s}</div>` : ""}</div>`;
    if (did) {
      const ta = did.trend_adjusted, si = did.summary, pl = e.placebo && e.placebo.trend_adjusted;
      tiles.push(tile("가격 효과 (추세 보정)", ta ? arrow(ta.est) + sgn(P(ta.est)) : "–", ta ? `95% ${ciText(ta)}` : ""));
      tiles.push(tile("단순 비교", si ? sgn(P(si.est)) : "–", si ? `95% ${ciText(si)}` : ""));
      tiles.push(tile("위약 검정 (1년 전 가짜 시점)", pl ? sgn(P(pl.est)) : "–", pl ? `95% ${ciText(pl)} · 0 근처여야 믿을 만함` : "계산 불가"));
      const rv = did.volume.relative;
      tiles.push(tile("거래량 (비교 집단 대비)", rv == null ? "–" : sgn((rv - 1) * 100, 0),
        `영향 집단 월 ${fmt(Math.round(did.volume.treated_before))} → ${fmt(Math.round(did.volume.treated_after))}건`));
    } else if (e.its) {
      const s = e.its.summary;
      tiles.push(tile("직전 1년 추세 대비", s ? arrow(s.est) + sgn(P(s.est)) : "–", s ? `시행 후 ${s.months}개월 평균 · 95% ${ciText(s)}` : "관찰 기간 부족"));
      tiles.push(tile("직전 1년 추세", sgn(P(e.its.slope_pre) * 12), "연율 환산"));
      tiles.push(tile("시행 후 관찰", `${Math.min(e.months_after, 99)}개월`, e.months_after < 6 ? "6개월 미만: 해석 주의" : ""));
      const vv = e.its.volume;
      tiles.push(tile("서울 거래량 (전후 6개월)", vv.after == null ? "–" : sgn((vv.after / vv.before - 1) * 100, 0),
        `월 ${fmt(Math.round(vv.before))} → ${vv.after == null ? "–" : fmt(Math.round(vv.after))}건`));
    }
    $("#ev-tiles").innerHTML = tiles.join("");

    const kLabel = (k) => (k === 0 ? "시행" : (k > 0 ? "+" : "") + k + "개월");
    if (did && e.groups) {
      const g = e.groups;
      const ref = g.months.indexOf(relMonth(e, -1));
      $("#c1-title").innerHTML = `두 집단의 가격 변화 <span class="unit">(시행 직전 달 = 0%)</span>`;
      lineChart("#c1", {
        xs: g.months, xfmt: (i) => ymText(g.months[i]).slice(2), xTick: (i) => i % 6 === 0,
        series: [
          { name: e.treated_label, v: g.treated.map((x) => (x == null ? null : P(x))), col: css("--series-1"), label: "영향 집단" },
          { name: e.control_label, v: g.control.map((x) => (x == null ? null : P(x))), col: css("--series-2"), label: "비교 집단" },
        ],
        vline: g.months.indexOf(relMonth(e, 0)), tipTitle: (i) => ymText(g.months[i]),
      });
      $("#c1-legend").innerHTML = `<span><i style="background:${css("--series-1")}"></i>영향: ${e.treated_label}</span><span><i style="background:${css("--series-2")}"></i>비교: ${e.control_label}</span>`;
      $("#c1-note").textContent = ref >= 0 ? "같은 집의 재거래로 만든 집단별 지수입니다. 두 선이 시행 이후 벌어지는지 보세요." : "";

      const ks = did.k.concat([-1]).sort((a, b) => a - b);
      const at = (arr, k) => { const j = did.k.indexOf(k); return j < 0 ? (k === -1 ? 0 : null) : arr[j]; };
      const b = ks.map((k) => P(at(did.beta, k)));
      const lo = ks.map((k) => (k === -1 ? 0 : P(at(did.beta, k) - 1.96 * at(did.se, k))));
      const hi = ks.map((k) => (k === -1 ? 0 : P(at(did.beta, k) + 1.96 * at(did.se, k))));
      const series = [{ name: "격차 (영향 − 비교)", v: b, col: css("--series-1"), label: "격차" }];
      if (did.trend) {
        const tr = ks.map((k) => (k === -1 ? null : P(at(did.trend, k))));
        // 기준달(-1)의 추세값도 직선 위에 있도록 이웃 값으로 보간
        const j = ks.indexOf(-1);
        if (j > 0 && j < ks.length - 1 && tr[j - 1] != null && tr[j + 1] != null) tr[j] = (tr[j - 1] + tr[j + 1]) / 2;
        series.push({ name: "시행 전 추세 연장", v: tr, dash: true, label: "추세" });
      }
      $("#c2-title").innerHTML = `비교 집단 대비 격차 <span class="unit">(이중차분, 음영 = 95% 신뢰구간)</span>`;
      lineChart("#c2", {
        xs: ks, xfmt: (i) => kLabel(ks[i]), xTick: (i) => ks[i] % 6 === 0, series, band: { lo, hi }, dots: true,
        vline: ks.indexOf(0), tipTitle: (i) => `${kLabel(ks[i])} (${relMonth(e, ks[i]) ? ymText(relMonth(e, ks[i])) : ""})`,
      });
      $("#c2-legend").innerHTML = `<span><i style="background:${css("--series-1")}"></i>격차</span><span><i style="background:none;border-top:2px dashed ${css("--series-ref")};height:0"></i>시행 전 추세 연장</span>`;
      $("#c2-note").textContent = "시행 전 점들이 0 근처에서 평평하면 두 집단이 원래 같이 움직였다는 뜻이라 결과를 믿을 만합니다. 시행 전부터 기울어 있으면 추세 보정 값을 보세요.";
    } else if (e.its) {
      const it = e.its;
      const j0 = it.k.indexOf(-1);
      const a0 = it.actual[j0], t0 = it.trend[j0];
      $("#c1-title").innerHTML = `서울 가격지수: 실제와 직전 1년 추세 <span class="unit">(시행 직전 달 = 0%)</span>`;
      lineChart("#c1", {
        xs: it.k, xfmt: (i) => kLabel(it.k[i]), xTick: (i) => it.k[i] % 6 === 0,
        series: [
          { name: "실제", v: it.actual.map((v) => (v == null || a0 == null ? null : P(v - a0))), col: css("--series-1"), label: "실제" },
          { name: "직전 추세 연장", v: it.trend.map((v) => P(v - t0)), dash: true, label: "추세" },
        ],
        vline: it.k.indexOf(0), tipTitle: (i) => `${kLabel(it.k[i])} (${relMonth(e, it.k[i]) ? ymText(relMonth(e, it.k[i])) : "–"})`,
      });
      $("#c1-legend").innerHTML = `<span><i style="background:${css("--series-1")}"></i>실제</span><span><i style="background:none;border-top:2px dashed ${css("--series-ref")};height:0"></i>직전 1년 추세 연장</span>`;
      $("#c1-note").textContent = "같은 시기에 겹친 다른 요인과 구분할 수 없으므로, 이 이슈 때문이라고 단정할 수 없습니다.";

      const m0 = months.indexOf(e.effective.slice(0, 4) + e.effective.slice(5, 7));
      const ks = d3.range(-12, 13).filter((k) => m0 + k >= 0 && m0 + k < T);
      $("#c2-title").innerHTML = `서울 월별 거래량 <span class="unit">(건, 파랑 = 시행 후)</span>`;
      barChart("#c2", ks, ks.map((k) => vol[m0 + k]), ks.indexOf(0), (i) => kLabel(ks[i]), (i) => ks[i] % 6 === 0,
        (i) => `${ymText(months[m0 + ks[i]])}${lastFinal && months[m0 + ks[i]] > lastFinal ? " (미확정)" : ""}`);
      $("#c2-legend").innerHTML = "";
      $("#c2-note").textContent = "";
    }
    $("#ev-sources").innerHTML = (e.sources || []).length
      ? "참고: " + e.sources.map((u) => `<a href="${u}" target="_blank" rel="noopener">${new URL(u).hostname}</a>`).join(" · ")
      : "";
  }

  // ------------------------------------------------------------ 요약 표
  function renderTable() {
    const rows = events.map((e) => {
      let eff = "–", civ = "", verdict = "", volTxt = "–", design;
      if (e.did) {
        design = "이중차분";
        const ta = e.did.trend_adjusted;
        if (ta) { eff = arrow(ta.est) + sgn(P(ta.est)); civ = ciText(ta); }
        verdict = PRICE[e.verdict.price];
        const rv = e.did.volume.relative;
        if (rv != null) volTxt = sgn((rv - 1) * 100, 0) + `<span class="ci">비교 집단 대비</span>`;
      } else {
        design = "추세 대비";
        const s = e.its && e.its.summary;
        if (s) { eff = arrow(s.est) + sgn(P(s.est)); civ = ciText(s); }
        verdict = e.months_after < 6 ? "관찰 기간 짧음" : "시점 변화 (인과 아님)";
        const vv = e.its && e.its.volume;
        if (vv && vv.after != null) volTxt = sgn((vv.after / vv.before - 1) * 100, 0) + `<span class="ci">전후 6개월</span>`;
      }
      return `<tr data-id="${e.id}" class="${state.sel === e ? "sel" : ""}"><td class="num" style="text-align:left">${dText(e.effective)}</td>` +
        `<td>${e.title}<span class="kind">${KIND[e.kind]}</span></td><td>${design}</td>` +
        `<td class="num">${eff}<span class="ci">${civ}</span></td><td>${verdict}</td><td class="num">${volTxt}</td></tr>`;
    });
    const tb = $("#summary tbody");
    tb.innerHTML = rows.join("");
    tb.querySelectorAll("tr").forEach((tr) => tr.addEventListener("click", () => {
      select(events.find((e) => e.id === tr.dataset.id));
      $("#detail").scrollIntoView({ behavior: "smooth", block: "start" });
    }));
  }

  function select(e) {
    state.sel = e;
    history.replaceState(null, "", "#" + e.id);
    render();
  }
  function render() { drawMain(); renderDetail(); renderTable(); }

  document.querySelectorAll("[data-cmp]").forEach((b) => b.addEventListener("click", () => {
    state.cmp = b.dataset.cmp;
    document.querySelectorAll("[data-cmp]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    drawMain();
  }));
  const step = (d) => { const i = events.indexOf(state.sel); select(events[(i + d + events.length) % events.length]); };
  $("#prev").addEventListener("click", () => step(-1));
  $("#next").addEventListener("click", () => step(1));
  addEventListener("resize", () => render());
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => render());

  const fromHash = events.find((e) => e.id === location.hash.slice(1));
  state.sel = fromHash || events.filter((e) => e.did).at(-1) || events.at(-1);
  render();
})();
