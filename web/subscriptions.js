// 청약 공고 페이지. 내용은 data/subscriptions.json, 공고에 나온 단지는 data/subscription_places.json, 상세는 주소의 #<항목 id>.
// 스크랩·숨기기는 이 브라우저(localStorage)에만 저장한다.
(function () {
  const C = window.SubCore, SubMap = window.SubMap;
  const KIND = { subscription: "청약", rental: "임대", public: "공공사업", etc: "기타" };
  const root = document.getElementById("app");
  const today = C.toDateStr(new Date());
  const num = (n) => n.toLocaleString("ko-KR");

  // 저장이 막힌 브라우저에서는 이번 방문 동안만 유지된다
  const store = {
    get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    set(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 이번 방문에만 */ } },
  };
  const KEYS = { scraps: "subscriptions.scraps", hidden: "subscriptions.hidden", view: "subscriptions.view" };
  const state = {
    list: [], scraps: store.get(KEYS.scraps, {}), hidden: store.get(KEYS.hidden, {}), view: store.get(KEYS.view, "list"),
    showHidden: false, month: today.slice(0, 7), picked: today,
  };

  function el(tag, props = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "onclick") n.addEventListener("click", v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    n.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return n;
  }
  const ext = (href, cls, ...children) => el("a", { href, class: cls, target: "_blank", rel: "noopener noreferrer" }, ...children);
  const badge = (item) => el("span", { class: `s-kind s-${item.kind}` }, KIND[item.kind]);

  function toggle(kind, id) {
    // 다른 탭에서 바꾼 내용을 덮어쓰지 않도록 저장된 값을 다시 읽고 고친다
    const marks = store.get(KEYS[kind], state[kind]);
    if (id in marks) delete marks[id]; else marks[id] = Date.now();
    state[kind] = marks;
    store.set(KEYS[kind], marks);
    render();
  }

  function card(item, right, { sub = true, past = false } = {}) {
    const lines = [item.region, item.priceRange, sub && item.summary].filter(Boolean).join(" · ");
    return el("a", { href: `#${item.id}`, class: `s-card${past ? " past" : ""}` },
      el("div", { class: "s-card-head" }, badge(item), el("span", { class: "s-next" }, right)),
      el("h2", { class: "s-title" }, item.title, item.id in state.scraps && el("span", { class: "s-star", "aria-label": "스크랩" }, " ★")),
      lines && el("p", { class: "s-sub" }, lines));
  }
  const nextLabel = (item, next) => next
    ? [`${next.label} ${C.formatDay(next.date)} · `, el("strong", {}, C.dDay(next.date, today))]
    : [C.eventsOf(item).length ? "지난 공고" : "일정 미정"];
  const cards = (rows, empty) => rows.length
    ? el("div", { class: "s-list" }, rows.map(({ item, next }) => card(item, nextLabel(item, next))))
    : el("p", { class: "s-empty" }, empty);

  function calendar(list) {
    const { month } = state;
    const byDay = C.eventsByDay(list);
    // 다른 달로 옮기면 그 달 1일(이번 달이면 오늘)을 고른다
    const sel = state.picked.startsWith(month) ? state.picked : today.startsWith(month) ? today : `${month}-01`;
    const lead = C.weekday(`${month}-01`);
    const move = (n) => () => { state.month = C.shiftMonth(month, n); render(); };
    const days = Array.from({ length: C.daysInMonth(month) }, (_, i) => {
      const d = `${month}-${String(i + 1).padStart(2, "0")}`;
      const n = byDay.get(d)?.length ?? 0;
      const cls = ["s-day", (lead + i) % 7 === 0 && "sun", d < today && "past", d === today && "today"].filter(Boolean).join(" ");
      return el("button", { type: "button", class: cls, "aria-pressed": String(d === sel), "aria-label": `${C.formatDay(d)} 공고 ${n}건`,
        onclick: () => { state.picked = d; render(); } }, el("span", {}, String(i + 1)), n > 0 && el("small", {}, `${n}건`));
    });
    const rows = byDay.get(sel) ?? [];
    return [
      el("section", { class: "s-cal" },
        el("div", { class: "s-cal-nav" },
          el("button", { type: "button", class: "s-btn", "aria-label": "이전 달", onclick: move(-1) }, "‹"),
          el("strong", {}, `${month.slice(0, 4)}년 ${+month.slice(5)}월`),
          el("button", { type: "button", class: "s-btn", "aria-label": "다음 달", onclick: move(1) }, "›")),
        el("div", { class: "s-cal-grid" }, [..."일월화수목금토"].map((w) => el("span", { class: "s-wd" }, w)),
          Array.from({ length: lead }, () => el("span")), days)),
      el("h3", {}, C.formatDay(sel)),
      rows.length ? el("div", { class: "s-list" }, rows.map(({ item, labels }) =>
        card(item, [el("strong", {}, labels.join(" · "))], { sub: false, past: sel < today })))
        : el("p", { class: "s-empty" }, "일정이 없습니다."),
    ];
  }

  function listPage() {
    const { list, scraps, hidden } = state;
    const visible = list.filter((x) => !(x.id in hidden));
    const hiddenItems = list.filter((x) => x.id in hidden).sort((a, b) => a.title.localeCompare(b.title));
    if (state.showHidden) {
      return [
        el("button", { type: "button", class: "linkbtn s-back", onclick: () => { state.showHidden = false; render(); } }, "‹ 돌아가기"),
        el("h1", {}, `숨긴 공고 ${hiddenItems.length}개`),
        hiddenItems.length ? el("div", { class: "s-list" }, hiddenItems.map((item) => el("div", { class: "s-hidden-row" },
          card(item, nextLabel(item, C.nextDate(item, today))),
          el("button", { type: "button", class: "s-btn", onclick: () => toggle("hidden", item.id) }, "다시 보이기"))))
          : el("p", { class: "s-empty" }, "숨긴 공고가 없습니다."),
      ];
    }
    const nScrap = list.filter((x) => x.id in scraps).length;
    const tabs = { list: "목록", calendar: "달력", scrap: `스크랩 ${nScrap}` };
    const view = state.view in tabs ? state.view : "list";
    return [
      el("header", { class: "top" }, el("h1", {}, "청약 공고"),
        el("div", { class: "controls", role: "group", "aria-label": "보기 선택" }, Object.entries(tabs).map(([k, label]) =>
          el("button", { type: "button", class: "seg", "aria-pressed": String(k === view),
            onclick: () => { state.view = k; store.set(KEYS.view, k); render(); } }, label)))),
      view === "calendar" ? calendar(visible)
        : view === "scrap" ? cards(C.scrapped(list, today, scraps), "스크랩한 공고가 없습니다.")
        : cards(C.upcoming(visible, today), "다가오는 일정이 없습니다."),
      view !== "scrap" && hiddenItems.length > 0 && el("button", { type: "button", class: "linkbtn s-more",
        onclick: () => { state.showHidden = true; render(); scrollTo(0, 0); } }, `숨긴 공고 ${hiddenItems.length}개 보기`),
    ].flat();
  }

  const naver = (q) => `https://map.naver.com/p/search/${encodeURIComponent(q)}`;
  const fact = (k, v) => el("div", {}, el("dt", {}, k), el("dd", {}, v));

  function detailPage(item) {
    const back = el("a", { href: "#", class: "s-back" }, "‹ 청약 공고");
    if (!item) return [back, el("p", { class: "s-empty" }, "공고를 찾을 수 없습니다.")];
    const events = C.eventsOf(item);
    const next = C.nextDate(item, today);
    const isScrap = item.id in state.scraps, isHidden = item.id in state.hidden;
    const units = item.units ?? [];
    const total = units.reduce((s, u) => s + (u.count ?? 0), 0);
    const hasArea = units.some((u) => u.area !== undefined), hasPrice = units.some((u) => u.price !== undefined);
    return [
      back,
      el("div", { class: "s-detail-head" },
        el("div", {}, badge(item), isHidden && el("span", { class: "s-kind" }, "숨김"), el("h1", {}, item.title)),
        el("button", { type: "button", class: "s-btn", "aria-pressed": String(isScrap), onclick: () => toggle("scraps", item.id) },
          isScrap ? "★ 스크랩됨" : "☆ 스크랩")),
      (item.address || item.region) && el("p", { class: "sub" }, item.address ?? item.region),
      item.summary && el("p", { class: "s-text" }, item.summary),
      el("section", {},
        el("dl", { class: "s-facts" },
          fact("모집공고일", item.noticeDate ? `${item.noticeDate.slice(0, 4)}년 ${C.formatDay(item.noticeDate)}` : "미정"),
          fact("다음 일정", next ? `${next.label} ${C.dDay(next.date, today)}` : events.length ? "모두 지남" : "미정"),
          fact("가격대", item.priceRange ?? "미정")),
        item.noticeUrl ? ext(item.noticeUrl, "s-btn primary", "공고문 보기 ↗") : el("p", { class: "sub" }, "공고문 링크가 아직 없습니다.")),
      events.length > 0 && el("section", {}, el("h3", {}, "일정"),
        el("ul", { class: "s-dates" }, events.map((d) =>
          el("li", { class: d.date < today ? "past" : next && d.date === next.date && d.label === next.label ? "next" : null },
            el("span", {}, d.label),
            el("span", {}, C.formatDay(d.date) + (d.date.slice(0, 4) !== today.slice(0, 4) ? ` ${d.date.slice(0, 4)}` : "")))))),
      units.length > 0 && el("section", {}, el("h3", {}, "주택형", total > 0 && ` ${num(total)}세대`),
        el("div", { class: "s-scroll" }, el("table", {},
          el("thead", {}, el("tr", {}, el("th", {}, "주택형"), hasArea && el("th", { class: "num" }, "전용"),
            el("th", { class: "num" }, "세대"), hasPrice && el("th", { class: "num" }, "가격"))),
          el("tbody", {}, units.map((u) => el("tr", {}, el("td", {}, u.type),
            hasArea && el("td", { class: "num" }, u.area !== undefined ? `${u.area}㎡` : "-"),
            el("td", { class: "num" }, u.count !== undefined ? num(u.count) : "-"),
            hasPrice && el("td", { class: "num" }, u.price ?? "-"))))))),
      item.places?.length > 1 && el("section", {}, el("h3", {}, `매물 ${item.places.length}곳`),
        el("ul", { class: "s-places" }, item.places.map((p) => el("li", {},
          el("button", { type: "button", disabled: !SubMap.located(p), title: SubMap.located(p) ? null : "위치 미확인", onclick: () => SubMap.focus(p) },
            el("span", {}, p.name),
            el("span", {}, [C.priceSpan(p.units), p.units?.some((u) => u.count) && `${num(p.units.reduce((s, u) => s + (u.count ?? 0), 0))}세대`].filter(Boolean).join(" · "))))))),
      item.facts?.length > 0 && el("section", {}, el("h3", {}, "요약"), el("dl", { class: "s-facts" }, item.facts.map((f) => fact(f.label, f.value)))),
      item.memo && el("section", {}, el("h3", {}, "메모"), el("p", { class: "s-text" }, item.memo)),
      el("div", { class: "s-links" },
        (item.address || item.mapQuery) && ext(naver(item.mapQuery ?? item.title), "s-btn", "네이버 지도에서 위치 보기 ↗"),
        item.address && ext(naver(item.address), "s-btn", "주소로 찾기 ↗"),
        item.links.map((l) => ext(l.url, "s-btn", `${l.label} ↗`))),
      el("div", { class: "s-foot" },
        el("button", { type: "button", class: "s-btn", onclick: () => toggle("hidden", item.id) }, isHidden ? "다시 보이기" : "목록에서 숨기기"),
        item.updated && el("span", { class: "sub" }, `정리한 날 ${item.updated}`)),
    ];
  }

  /** 지도에 보일 공고: 지금 목록에 보이는 것 (달력은 그 달에 일정이 있는 것) */
  function mapItems() {
    const { list, scraps, hidden } = state;
    if (state.showHidden) return list.filter((x) => x.id in hidden);
    if (state.view === "scrap") return C.scrapped(list, today, scraps).map((r) => r.item);
    const visible = list.filter((x) => !(x.id in hidden));
    if (state.view === "calendar") return visible.filter((x) => C.eventsOf(x).some((d) => d.date.startsWith(state.month)));
    return C.upcoming(visible, today).map((r) => r.item);
  }

  const currentId = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ""; } };
  function render() {
    const id = currentId();
    const item = state.list.find((x) => x.id === id);
    document.title = item ? `${item.title} · 청약 공고` : "청약 공고";
    root.replaceChildren(...(id ? detailPage(item) : listPage()).filter(Boolean));
    if (item) SubMap.show([item], { solo: true }); else SubMap.show(mapItems());
  }

  let listScroll = 0, shownId = currentId();
  history.scrollRestoration = "manual";
  addEventListener("scroll", () => { if (!currentId() && !shownId) listScroll = scrollY; }, { passive: true });
  addEventListener("hashchange", () => {
    shownId = currentId();
    const y = shownId ? 0 : listScroll;
    render();
    scrollTo(0, y);
  });
  addEventListener("storage", (ev) => {
    if (ev.key === KEYS.scraps || ev.key === KEYS.hidden) {
      state.scraps = store.get(KEYS.scraps, {});
      state.hidden = store.get(KEYS.hidden, {});
      render();
    }
  });

  const load = (name) => fetch(`data/${name}.json`, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  Promise.all([load("subscriptions"), load("subscription_places").catch(() => ({}))])
    .then(([list, places]) => list.map((x) => (places[x.id] ? { ...x, places: places[x.id] } : x)))
    .then(async (list) => { state.list = list; render(); await SubMap.ready; if (currentId()) render(); })
    .catch(() => root.replaceChildren(el("p", { class: "s-empty" }, "공고를 불러오지 못했습니다. 새로고침해 주세요.")));
})();
