// 예측 검증 탭. 데이터: data/forecast.json (etl/forecast.py) + data/analysis.json (실제 경로)
(async function () {
  const $ = (s) => document.querySelector(s);
  const root = document.querySelector(".viz-root");
  const css = (v) => getComputedStyle(root).getPropertyValue(v).trim();
  const tip = $("#tip");
  const P = (logv) => (Math.exp(logv) - 1) * 100;
  const num = (v, d = 1) => (v == null ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d));
  const pctTxt = (v, unit = "%") => (v == null ? "–" : num(v) + unit);
  const ymText = (s) => `${s.slice(0, 4)}.${s.slice(4, 6)}`;
  const dText = (s) => s.replaceAll("-", ".");
  const KIND = { tighten: "규제 강화", loosen: "규제 완화", rate: "금리", supply: "공급", shock: "거시·사회 충격" };
  const TARGET = { seoul: "서울 가격지수", gap: "집단 격차" };
  const UNIT = { seoul: "%", gap: "%p" };
  const FLAT = 1.0;
  const WHO = { claude: "Claude", trend: "추세 기준선", avg: "단순 평균", calib: "보정 모델" };
  // 점 스타일: Claude 주황, 보정 모델 청록, 추세는 속 빈 회색, 단순 평균은 회색
  const mark = () => ({
    claude: { fill: css("--series-2"), stroke: css("--surface-1") },
    calib: { fill: css("--series-3"), stroke: css("--surface-1") },
    trend: { fill: css("--surface-1"), stroke: css("--series-ref") },
    avg: { fill: css("--series-ref"), stroke: css("--surface-1") },
  });
  const dir = (v) => (v == null ? null : Math.abs(v) < FLAT ? "보합" : v > 0 ? "상승" : "하락");

  let fc, an;
  try {
    const [r1, r2] = await Promise.all([
      fetch("data/forecast.json", { cache: "no-cache" }),
      fetch("data/analysis.json", { cache: "no-cache" }),
    ]);
    if (!r1.ok || !r2.ok) throw new Error("load");
    [fc, an] = await Promise.all([r1.json(), r2.json()]);
  } catch (e) {
    $("#fc-empty").hidden = false;
    $("#fc-meta").textContent = "";
    return;
  }
  $("#fc-app").hidden = false;

  const events = fc.events;
  const anById = Object.fromEntries(an.events.map((e) => [e.id, e]));
  const months = an.months;
  const lastFinal = fc.meta.last_final_month;
  const S = fc.summary;
  const state = { who: "claude", sel: events.find((e) => e.blind) || events.at(-1) };

  $("#fc-meta").textContent = `이슈 ${events.length}개 · 채점 ${S.all.claude.n}건 (확정 ${ymText(lastFinal)}까지) · 갱신 ${fc.meta.generated_at.slice(0, 10)}`;

  const nBlind = events.filter((e) => e.blind).length;
  $("#fc-caveat").innerHTML =
    `<b>이 비교의 한계.</b> Claude는 학습 과정에서 ${dText(fc.meta.knowledge_cutoff).slice(0, 7)}까지의 실제 집값 흐름을 이미 봤을 수 있습니다. ` +
    `시행 직전 지표만 보고 그 시점의 관점으로 썼어도 사후 지식이 섞였을 수 있으므로, 그 이전 이슈의 점수는 '<b>오염 가능</b>'으로 읽어야 합니다. ` +
    `그 뒤에 시행된 이슈 ${nBlind}개만 진짜 사전 예측(<b>블라인드</b>)이고, 결과가 확정되는 대로 이 탭에 채점됩니다.`;

  function showTip(ev, html) {
    tip.innerHTML = html;
    tip.hidden = false;
    tip.style.left = Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = ev.clientY + 14 + "px";
  }
  const hideTip = () => (tip.hidden = true);
  function frame(svg, h, m) {
    const w = svg.node().clientWidth || 600;
    svg.attr("viewBox", `0 0 ${w} ${h}`).selectAll("*").remove();
    return { w, h, m };
  }

  // ------------------------------------------------------------ 요약 타일
  function renderTiles() {
    const a = S.all;
    const pc = (v) => (v == null ? "–" : Math.round(v * 100) + "%");
    const best = Math.min(...fc.meta.methods.map((w) => a[w].mae));
    const sub = {
      claude: "시행 직전 지표만 보고 쓴 판단",
      trend: "직전 1년 추세를 그대로 연장",
      avg: "Claude와 추세를 반반",
      calib: "과거 성적으로 가중치를 다시 맞춤",
    };
    $("#fc-tiles").innerHTML = fc.meta.methods.map((w) =>
      `<div class="tile"><div class="k">${WHO[w]}${a[w].mae === best ? " · 가장 정확" : ""}</div>` +
      `<div class="v">${a[w].mae.toFixed(1)}%p <small>오차 · 방향 ${pc(a[w].hit)}</small></div>` +
      `<div class="s">${sub[w]}</div></div>`).join("");
  }

  // ------------------------------------------------------------ 방법별 표
  function renderBreak() {
    const pc = (v) => (v == null ? "–" : Math.round(v * 100) + "%");
    const groups = [S.all, S.by_target.seoul, S.by_target.gap, ...fc.meta.horizons.map((h) => S.by_horizon[h])];
    const bestMae = groups.map((g) => Math.min(...fc.meta.methods.map((w) => g[w].mae ?? Infinity)));
    const bestHit = groups.map((g) => Math.max(...fc.meta.methods.map((w) => g[w].hit ?? -1)));
    const rows = fc.meta.methods.map((w) => `<tr><td>${WHO[w]}</td>` + groups.map((g, i) => {
      const m = g[w].mae, h = g[w].hit;
      if (m == null) return `<td class="num">–</td>`;
      const mt = m === bestMae[i] ? `<b>${m.toFixed(1)}</b>` : m.toFixed(1);
      const ht = h === bestHit[i] ? `<b>${pc(h)}</b>` : pc(h);
      return `<td class="num">${mt} · ${ht}</td>`;
    }).join("") + "</tr>");
    rows.push(`<tr><td class="sub">채점 건수</td>${groups.map((g) => `<td class="num sub">${g.claude.n}</td>`).join("")}</tr>`);
    $("#fc-break tbody").innerHTML = rows.join("");
  }

  // ------------------------------------------------------------ 보정 가중치
  function drawCoef() {
    const svg = d3.select("#fc-coef");
    const f = frame(svg, 300, { t: 14, r: 40, b: 24, l: 36 });
    const pts = events.filter((e) => e.calib && e.calib.seoul).map((e) => ({ e, d: new Date(e.effective), ...e.calib.seoul }));
    const x = d3.scaleTime(d3.extent(pts, (p) => p.d), [f.m.l, f.w - f.m.r]);
    const y = d3.scaleLinear([Math.min(0, d3.min(pts, (p) => Math.min(p.a, p.b))), Math.max(1.6, d3.max(pts, (p) => Math.max(p.a, p.b)))], [f.h - f.m.b, f.m.t]).nice();
    svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line")
      .attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y).attr("y2", y);
    svg.append("g").attr("class", "axis").attr("transform", `translate(${f.m.l - 4},0)`).call(d3.axisLeft(y).ticks(5));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${f.h - f.m.b})`).call(d3.axisBottom(x).ticks(d3.timeYear.every(f.w < 500 ? 5 : 3)).tickFormat(d3.timeFormat("%Y")));
    svg.append("line").attr("class", "zero").attr("opacity", 0.35).attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y(1)).attr("y2", y(1));
    svg.append("text").attr("class", "k0").attr("x", f.m.l + 2).attr("y", y(1) - 4).text("1 = 그대로");
    const ser = [{ k: "a", name: "a (Claude 가중치)", col: css("--series-2") }, { k: "b", name: "b (추세 가중치)", col: css("--series-ref") }];
    for (const s_ of ser) {
      svg.append("path").attr("class", "line").attr("stroke", s_.col).attr("d", d3.line().curve(d3.curveStepAfter).x((p) => x(p.d)).y((p) => y(p[s_.k]))(pts));
      svg.append("g").selectAll("circle").data(pts).join("circle").attr("cx", (p) => x(p.d)).attr("cy", (p) => y(p[s_.k]))
        .attr("r", (p) => (p.e === state.sel ? 5 : 3)).attr("fill", s_.col).attr("stroke", css("--surface-1")).attr("stroke-width", 1.5);
      const l = pts.at(-1);
      svg.append("text").attr("class", "endlabel").attr("x", x(l.d) + 6).attr("y", y(l[s_.k]) + 4).text(l[s_.k].toFixed(2));
    }
    svg.append("g").selectAll("rect").data(pts).join("rect")
      .attr("x", (p) => x(p.d) - 6).attr("y", f.m.t).attr("width", 12).attr("height", f.h - f.m.t - f.m.b).attr("fill", "transparent")
      .style("cursor", "pointer")
      .on("mousemove", (ev, p) => showTip(ev, `<b>${p.e.title}</b>${dText(p.e.effective)}<br>a ${p.a.toFixed(2)} · b ${p.b.toFixed(2)}<br>과거 확정 예측 ${p.n}건으로 맞춤`))
      .on("mouseleave", hideTip)
      .on("click", (ev, p) => select(p.e, true));
    $("#fc-coef-legend").innerHTML = ser.map((s_) => `<span><i style="background:${s_.col}"></i>${s_.name}</span>`).join("");
  }

  // ------------------------------------------------------------ 산점도
  function drawScatter() {
    const svg = d3.select("#fc-scatter");
    const f = frame(svg, 360, { t: 12, r: 16, b: 36, l: 48 });
    const pts = [];
    for (const e of events) for (const t of e.targets) {
      if (t.status !== "final" || t.actual == null) continue;
      const who = state.who;
      if (t[who] != null) pts.push({ e, t, who, x: t.actual, y: t[who] });
    }
    const ext = d3.extent(pts.flatMap((p) => [p.x, p.y]).concat([-5, 5]));
    const lim = Math.max(Math.abs(ext[0]), Math.abs(ext[1])) * 1.05;
    const x = d3.scaleLinear([-lim, lim], [f.m.l, f.w - f.m.r]).nice();
    const y = d3.scaleLinear(x.domain(), [f.h - f.m.b, f.m.t]);
    const [d0, d1] = x.domain();
    // 방향 적중 영역 (같은 부호 사분면 + 보합 띠)
    const hz = svg.append("g");
    hz.append("rect").attr("class", "hitzone").attr("x", x(FLAT)).attr("y", y(d1)).attr("width", x(d1) - x(FLAT)).attr("height", y(FLAT) - y(d1));
    hz.append("rect").attr("class", "hitzone").attr("x", x(d0)).attr("y", y(-FLAT)).attr("width", x(-FLAT) - x(d0)).attr("height", y(d0) - y(-FLAT));
    hz.append("rect").attr("class", "hitzone").attr("x", x(-FLAT)).attr("y", y(FLAT)).attr("width", x(FLAT) - x(-FLAT)).attr("height", y(-FLAT) - y(FLAT));
    svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(6)).join("line")
      .attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y).attr("y2", y);
    svg.append("g").attr("class", "axis").attr("transform", `translate(${f.m.l - 4},0)`).call(d3.axisLeft(y).ticks(6).tickFormat((v) => v + "%"));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${f.h - f.m.b})`).call(d3.axisBottom(x).ticks(6).tickFormat((v) => v + "%"));
    svg.append("line").attr("class", "zero").attr("opacity", 0.35).attr("x1", x(0)).attr("x2", x(0)).attr("y1", f.m.t).attr("y2", f.h - f.m.b);
    svg.append("line").attr("class", "zero").attr("opacity", 0.35).attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y(0)).attr("y2", y(0));
    svg.append("line").attr("class", "diag").attr("x1", x(d0)).attr("y1", y(d0)).attr("x2", x(d1)).attr("y2", y(d1));
    svg.append("text").attr("class", "k0").attr("x", x(d1) - 4).attr("y", y(d1) + 12).attr("text-anchor", "end").text("예측 = 실제");
    svg.append("text").attr("class", "k0").attr("x", f.w - f.m.r).attr("y", f.h - 4).attr("text-anchor", "end").text("실제 →");
    svg.append("text").attr("class", "k0").attr("x", f.m.l).attr("y", f.m.t - 2).text("↑ 예측");

    const mk = mark();
    svg.append("g").selectAll("circle").data(pts).join("circle")
      .attr("cx", (p) => x(p.x)).attr("cy", (p) => y(p.y)).attr("r", (p) => (p.e === state.sel ? 6 : 4.5))
      .attr("fill", (p) => mk[p.who].fill).attr("stroke", (p) => mk[p.who].stroke).attr("stroke-width", 2)
      .attr("opacity", (p) => (p.e === state.sel ? 1 : 0.85))
      .style("cursor", "pointer")
      .on("mousemove", (ev, p) => showTip(ev,
        `<b>${p.e.title}</b>${dText(p.e.effective)} · ${TARGET[p.t.target]} ${p.t.h}개월 뒤<br>` +
        `${WHO[p.who]} ${pctTxt(p.y, UNIT[p.t.target])} · 실제 ${pctTxt(p.x, UNIT[p.t.target])}<br>` +
        `오차 ${num(p.y - p.x)}%p · 방향 ${dir(p.y) === dir(p.x) ? "적중" : "빗나감"}`))
      .on("mouseleave", hideTip)
      .on("click", (ev, p) => select(p.e, true));
    const sc = S.all[state.who];
    const leg = [`<span><i style="background:${mk[state.who].fill};border:2px solid ${mk[state.who].stroke};height:10px;width:10px;border-radius:50%"></i>${WHO[state.who]} (오차 ${sc.mae.toFixed(1)}%p · 방향 ${Math.round(sc.hit * 100)}%)</span>`];
    leg.push(`<span><i style="background:${css("--grid")};height:10px;width:12px"></i>방향 적중 영역</span>`);
    $("#fc-scatter-legend").innerHTML = leg.join("");
  }

  // ------------------------------------------------------------ 이슈 상세
  // 경로: 시행 직전 달(k = -1) = 0. 예측·기준선 점은 h개월 뒤 → k = h - 1.
  function seoulPath(ae) {
    const it = ae.its;
    const j0 = it.k.indexOf(-1), a0 = it.actual[j0];
    return it.k.map((k, i) => ({ k, v: it.actual[i] == null || a0 == null ? null : P(it.actual[i] - a0) }));
  }
  function gapPath(ae) {
    const d = ae.did;
    const ks = d.k.concat([-1]).sort((a, b) => a - b);
    return ks.map((k) => ({ k, v: k === -1 ? 0 : d.beta[d.k.indexOf(k)] * 100 }));
  }
  function pathChart(container, title, unit, path, targets, e) {
    const wrap = document.createElement("div");
    wrap.className = "fc-chart";
    wrap.innerHTML = `<h3>${title} <span class="unit">(시행 직전 달 = 0${unit})</span></h3><div class="chart-wrap"><svg></svg></div><div class="chart-legend"></div>`;
    container.appendChild(wrap);
    const svg = d3.select(wrap.querySelector("svg"));
    const f = frame(svg, 240, { t: 14, r: 16, b: 24, l: 44 });
    const m0 = months.indexOf(e.effective.slice(0, 4) + e.effective.slice(5, 7));
    const ks = d3.range(-12, 13);
    const x = d3.scalePoint(ks, [f.m.l, f.w - f.m.r]);
    const pts = (who) => [{ k: -1, v: 0 }].concat(targets.filter((t) => t[who] != null).map((t) => ({ k: t.h - 1, v: t[who], t })));
    const cl = pts("claude"), tr = pts("trend"), ca = pts("calib");
    const vals = path.map((d) => d.v).concat(cl.map((d) => d.v), tr.map((d) => d.v), ca.map((d) => d.v), [0]).filter((v) => v != null);
    const y = d3.scaleLinear(d3.extent(vals), [f.h - f.m.b, f.m.t]).nice();
    svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(5)).join("line")
      .attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y).attr("y2", y);
    // 미확정 구간
    const lfk = lastFinal ? months.indexOf(lastFinal) - m0 : 99;
    if (lfk < 12) {
      const x0 = lfk < -12 ? f.m.l : x(Math.max(lfk, -12)) + x.step() / 2;
      svg.append("rect").attr("x", x0).attr("y", f.m.t).attr("width", f.w - f.m.r - x0).attr("height", f.h - f.m.t - f.m.b)
        .attr("fill", css("--grid")).attr("opacity", 0.6);
      svg.append("text").attr("class", "k0").attr("x", f.w - f.m.r - 2).attr("y", f.m.t + 10).attr("text-anchor", "end").text("미확정");
    }
    svg.append("g").attr("class", "axis").attr("transform", `translate(${f.m.l - 4},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => v + unit));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${f.h - f.m.b})`)
      .call(d3.axisBottom(x).tickValues(ks.filter((k) => k % 6 === 0)).tickFormat((k) => (k === 0 ? "시행" : (k > 0 ? "+" : "") + k + "개월")));
    svg.append("line").attr("class", "zero").attr("opacity", 0.35).attr("x1", f.m.l).attr("x2", f.w - f.m.r).attr("y1", y(0)).attr("y2", y(0));
    svg.append("line").attr("class", "evline").attr("x1", x(0)).attr("x2", x(0)).attr("y1", f.m.t).attr("y2", f.h - f.m.b);

    const line = d3.line().defined((d) => d.v != null && x(d.k) != null).x((d) => x(d.k)).y((d) => y(d.v));
    const cA = css("--series-1"), cC = css("--series-2"), cT = css("--series-ref"), cK = css("--series-3"), surf = css("--surface-1");
    svg.append("path").attr("class", "line").attr("stroke", cA).attr("d", line(path));
    svg.append("path").attr("class", "trend").attr("d", line(tr));
    svg.append("path").attr("fill", "none").attr("stroke", cC).attr("stroke-width", 1.5).attr("opacity", 0.7).attr("d", line(cl));
    svg.append("g").selectAll("circle").data(tr.slice(1)).join("circle")
      .attr("cx", (d) => x(d.k)).attr("cy", (d) => y(d.v)).attr("r", 4).attr("fill", surf).attr("stroke", cT).attr("stroke-width", 2);
    svg.append("g").selectAll("rect").data(ca.slice(1)).join("rect")
      .attr("x", (d) => x(d.k) - 5).attr("y", (d) => y(d.v) - 5).attr("width", 10).attr("height", 10)
      .attr("transform", (d) => `rotate(45 ${x(d.k)} ${y(d.v)})`).attr("fill", cK).attr("stroke", surf).attr("stroke-width", 2);
    svg.append("g").selectAll("circle").data(cl.slice(1)).join("circle")
      .attr("cx", (d) => x(d.k)).attr("cy", (d) => y(d.v)).attr("r", 5).attr("fill", cC).attr("stroke", surf).attr("stroke-width", 2);
    // 끝 라벨 (Claude 12개월 예측)
    const last = cl.at(-1);
    if (last && last.k > -1) svg.append("text").attr("class", "endlabel").attr("x", x(last.k) + 8).attr("y", y(last.v) + 4).text(pctTxt(last.v, unit));

    const cross = svg.append("line").attr("class", "cross").attr("y1", f.m.t).attr("y2", f.h - f.m.b).style("opacity", 0);
    svg.insert("rect", ":first-child").attr("x", f.m.l).attr("y", f.m.t).attr("width", f.w - f.m.l - f.m.r).attr("height", f.h - f.m.t - f.m.b)
      .attr("fill", "transparent")
      .on("mousemove", (ev) => {
        const px = d3.pointer(ev)[0];
        const k = ks.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a));
        cross.attr("x1", x(k)).attr("x2", x(k)).style("opacity", 1);
        const a = path.find((d) => d.k === k);
        const c = cl.find((d) => d.k === k && d.t), t = tr.find((d) => d.k === k && d.t), q = ca.find((d) => d.k === k && d.t);
        const mm = months[m0 + k];
        showTip(ev, `<b>${k === 0 ? "시행 달" : (k > 0 ? "+" : "") + k + "개월"}${mm ? ` (${ymText(mm)}${lastFinal && mm > lastFinal ? ", 미확정" : ""})` : ""}</b>` +
          `<span style="color:${cA}">●</span> 실제 ${pctTxt(a && a.v, unit)}` +
          (c ? `<br><span style="color:${cC}">●</span> Claude 예측 (${c.t.h}개월 뒤) ${pctTxt(c.v, unit)}` : "") +
          (t ? `<br><span style="color:${cT}">○</span> 추세 기준선 ${pctTxt(t.v, unit)}` : "") +
          (q ? `<br><span style="color:${cK}">◆</span> 보정 모델 ${pctTxt(q.v, unit)}` : ""));
      })
      .on("mouseleave", () => { cross.style("opacity", 0); hideTip(); });
    wrap.querySelector(".chart-legend").innerHTML =
      `<span><i style="background:${cA}"></i>실제</span>` +
      `<span><i style="background:${cC};height:8px;width:8px;border-radius:50%"></i>Claude 예측</span>` +
      `<span><i style="background:none;border-top:2px dashed ${cT};height:0"></i>추세 기준선</span>` +
      `<span><i style="background:${cK};height:8px;width:8px;transform:rotate(45deg)"></i>보정 모델</span>`;
  }

  function hitCell(t, who) {
    if (t.actual == null || t[who] == null) return "–";
    const ok = dir(t[who]) === dir(t.actual);
    return `<span class="${ok ? "hit-y" : "hit-n"}">${dir(t[who])} / ${dir(t.actual)}</span>`;
  }

  function renderDetail() {
    const e = state.sel, ae = anById[e.id];
    $("#fc-date").textContent = `${dText(e.effective)} 시행 · ${KIND[e.kind]}`;
    $("#fc-title").textContent = e.title;
    const pills = [e.blind ? "블라인드 (학습 시점 이후)" : "오염 가능 (학습 시점 이전)", `확신도 ${e.confidence || "–"}`];
    if (e.design === "did") pills.push(`격차: ${e.treated_label} − ${e.control_label}`);
    $("#fc-pills").innerHTML = pills.map((p) => `<span class="pill">${p}</span>`).join("");
    $("#fc-reason").innerHTML = `<span class="who">Claude의 예측 근거 (시행 직전 시점 기준)</span>${e.reasoning}`;

    const box = $("#fc-charts");
    box.innerHTML = "";
    const tS = e.targets.filter((t) => t.target === "seoul"), tG = e.targets.filter((t) => t.target === "gap");
    if (ae && ae.its) pathChart(box, "서울 가격지수", "%", seoulPath(ae), tS, e);
    if (ae && ae.did && tG.length) pathChart(box, `격차: ${e.treated_label} − ${e.control_label}`, "%p", gapPath(ae), tG, e);

    $("#fc-calib-note").innerHTML = Object.entries(e.calib || {}).map(([tg, c]) =>
      `보정 모델 (${TARGET[tg]}): 실제 ≈ ${c.a.toFixed(2)} × Claude + ${c.b.toFixed(2)} × 추세 — ` +
      (c.n ? `이 이슈 직전까지 결과가 확정된 과거 예측 ${c.n}건으로 맞춤` : "확정된 과거 예측이 없어 반반으로 둠")).join("<br>");
    $("#fc-ev-table tbody").innerHTML = e.targets.map((t) => {
      const pv = t.status !== "final" && t.actual != null;
      return `<tr><td>${TARGET[t.target]}</td><td class="num">${t.h}개월 뒤</td>` +
        `<td class="num">${pctTxt(t.claude, UNIT[t.target])}</td><td class="num">${pctTxt(t.trend, UNIT[t.target])}</td>` +
        `<td class="num">${pctTxt(t.avg, UNIT[t.target])}</td><td class="num">${pctTxt(t.calib, UNIT[t.target])}</td>` +
        `<td class="num${pv ? " pv" : ""}">${t.actual == null ? (t.status === "none" ? "결과 없음" : "–") : pctTxt(t.actual, UNIT[t.target]) + (pv ? " 잠정" : "")}</td>` +
        `<td class="num">${t.claude_err == null ? "–" : num(t.claude_err) + "%p"}</td><td>${hitCell(t, "claude")}</td></tr>`;
    }).join("");
  }

  // ------------------------------------------------------------ 이슈 표
  function renderTable() {
    const cell = (t) => {
      if (!t) return "";
      const pv = t.status !== "final";
      const act = t.actual == null ? "–" : num(t.actual);
      const ok = t.actual != null && t.claude != null && dir(t.claude) === dir(t.actual);
      return `<span class="${t.actual == null ? "" : ok ? "hit-y" : "hit-n"}${pv && t.actual != null ? " pv" : ""}">${num(t.claude)} → ${act}</span>`;
    };
    const mae = (e, who) => {
      const xs = e.targets.filter((t) => t.status === "final" && t[who + "_err"] != null).map((t) => Math.abs(t[who + "_err"]));
      return xs.length ? d3.mean(xs) : null;
    };
    $("#fc-table tbody").innerHTML = events.map((e) => {
      const by = (tg, h) => e.targets.find((t) => t.target === tg && t.h === h);
      const hs = fc.meta.horizons.map((h) => {
        const g = by("gap", h);
        return `<td class="num">${cell(by("seoul", h))}${g ? `<span class="ci">격차 ${cell(g)}</span>` : ""}</td>`;
      }).join("");
      const mc = mae(e, "claude"), mt = mae(e, "trend"), mk_ = mae(e, "calib");
      const f1 = (v) => (v == null ? "–" : v.toFixed(1));
      return `<tr data-id="${e.id}" class="${state.sel === e ? "sel" : ""}"><td class="num" style="text-align:left">${dText(e.effective)}</td>` +
        `<td>${e.title}<span class="ci">${e.blind ? "블라인드" : KIND[e.kind]}</span></td>${hs}` +
        `<td class="num">${f1(mc)} · ${f1(mt)} · ${f1(mk_)}</td></tr>`;
    }).join("");
    document.querySelectorAll("#fc-table tbody tr").forEach((tr) => tr.addEventListener("click", () => {
      select(events.find((e) => e.id === tr.dataset.id), true);
    }));
  }

  function select(e, scroll) {
    state.sel = e;
    renderDetail(); drawScatter(); drawCoef(); renderTable();
    if (scroll) $("#fc-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const visible = () => !$("#view-forecast").hidden;
  function render() {
    if (!visible()) return;
    renderTiles(); renderBreak(); drawScatter(); drawCoef(); renderDetail(); renderTable();
  }

  document.querySelectorAll("[data-who]").forEach((b) => b.addEventListener("click", () => {
    state.who = b.dataset.who;
    document.querySelectorAll("[data-who]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    drawScatter();
  }));
  const step = (d) => { const i = events.indexOf(state.sel); select(events[(i + d + events.length) % events.length]); };
  $("#fc-prev").addEventListener("click", () => step(-1));
  $("#fc-next").addEventListener("click", () => step(1));
  addEventListener("resize", render);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", render);
  render();
})();
