// 청약 공고: 날짜 계산·정렬 (화면과 무관한 부분). tests/test_subscriptions.py 가 node 로 검사한다.
(function (root) {
  const WEEK = "일월화수목금토";
  const pad = (n) => String(n).padStart(2, "0");
  const utc = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const weekday = (s) => new Date(utc(s)).getUTCDay();
  const formatDay = (s) => `${+s.slice(5, 7)}월 ${+s.slice(8, 10)}일 (${WEEK[weekday(s)]})`;

  /** 항목의 모든 일정(모집공고일 포함), 날짜순 */
  function eventsOf(item) {
    const ev = [...item.dates];
    if (item.noticeDate && !ev.some((d) => d.date === item.noticeDate && d.label.includes("공고"))) {
      ev.push({ label: "모집공고", date: item.noticeDate });
    }
    return ev.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** 오늘 이후(오늘 포함) 가장 가까운 일정. 없으면 null */
  const nextDate = (item, today) => eventsOf(item).find((d) => d.date >= today) ?? null;

  /** 목록: 다가오는 일정이 가까운 순, 일정 미정은 맨 뒤. 일정이 모두 지난 항목은 뺀다 */
  function upcoming(list, today) {
    return list.map((item) => ({ item, next: nextDate(item, today) }))
      .filter(({ item, next }) => next || eventsOf(item).length === 0)
      .sort((a, b) => (a.next?.date ?? "9999").localeCompare(b.next?.date ?? "9999") || a.item.title.localeCompare(b.item.title));
  }

  /** 스크랩: 다가오는 일정이 가까운 순, 나머지는 최근 스크랩 순. scraps = { id: 스크랩한 시각(ms) } */
  function scrapped(list, today, scraps) {
    return list.filter((x) => x.id in scraps).map((item) => ({ item, next: nextDate(item, today) }))
      .sort((a, b) => (a.next && b.next ? a.next.date.localeCompare(b.next.date)
        : a.next ? -1 : b.next ? 1 : scraps[b.item.id] - scraps[a.item.id]));
  }

  /** 달력: 날짜별 일정(지난 것 포함). 같은 날 한 항목의 일정이 여러 개면 한 번만 센다 */
  function eventsByDay(list) {
    const map = new Map();
    for (const item of list) {
      for (const d of eventsOf(item)) {
        if (!map.has(d.date)) map.set(d.date, []);
        const day = map.get(d.date);
        const hit = day.find((x) => x.item.id === item.id);
        if (hit) hit.labels.push(d.label);
        else day.push({ item, labels: [d.label] });
      }
    }
    return map;
  }

  function dDay(date, today) {
    const n = Math.round((utc(date) - utc(today)) / 86400000);
    return n === 0 ? "D-day" : n > 0 ? `D-${n}` : `D+${-n}`;
  }

  /** 'YYYY-MM' 을 n달 옮긴다 */
  function shiftMonth(month, n) {
    const d = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  }
  const daysInMonth = (month) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();

  /** 지도에 찍을 매물. places(subscription_places.json)가 없으면 공고의 주소 하나를 매물로 본다. 주소도 없으면 빈 목록 */
  function placesOf(item) {
    if (item.places) return item.places;
    return item.address ? [{ name: item.title, address: item.address, query: item.mapQuery, units: item.units }] : [];
  }
  /** 좌표 파일(subscription_geo.json)의 키. etl/subs_geo.py 의 place_key 와 같아야 한다 */
  const placeKey = (p) => `${p.address ?? ""}|${p.query ?? p.name}`;

  /** '8억 8,350만' → 88350(만원). 범위·월세가 섞인 문자열이면 보증금의 [최소, 최대]. 금액이 없으면 null */
  function deposits(price) {
    const text = (price ?? "").split("/")[0];
    const vals = [...text.matchAll(/(?:([\d,.]+)\s*억)?\s*(?:([\d,]+)\s*만)?/g)].filter((m) => m[1] || m[2])
      .map((m) => (m[1] ? parseFloat(m[1].replaceAll(",", "")) * 10000 : 0) + (m[2] ? +m[2].replaceAll(",", "") : 0));
    return vals.length ? [Math.min(...vals), Math.max(...vals)] : null;
  }
  const short = (v) => (v >= 10000 ? `${+(v / 10000).toFixed(1)}억` : `${v.toLocaleString("ko-KR")}만`);

  /** 지도 라벨용 짧은 가격: '8.8억~11.7억'. 금액이 하나도 없으면 null */
  function priceSpan(units) {
    const all = (units ?? []).map((u) => deposits(u.price)).filter(Boolean).flat();
    if (!all.length) return null;
    const lo = short(Math.min(...all)), hi = short(Math.max(...all));
    return lo === hi ? lo : `${lo}~${hi}`;
  }

  /** 공고들의 매물을 위치별로 묶는다. 같은 단지가 여러 공고에 나오면 한 묶음이 된다 */
  function groupPlaces(items, geo) {
    const map = new Map();
    for (const item of items) {
      for (const place of placesOf(item)) {
        const g = geo[placeKey(place)];
        if (!g || g.lat == null) continue;
        const key = `${g.lat.toFixed(5)},${g.lng.toFixed(5)}`;
        if (!map.has(key)) map.set(key, { key, lat: g.lat, lng: g.lng, approx: !!g.approx, entries: [] });
        map.get(key).entries.push({ item, place });
      }
    }
    return [...map.values()];
  }

  const api = { placesOf, placeKey, priceSpan, groupPlaces, toDateStr, weekday, formatDay, eventsOf, nextDate, upcoming, scrapped, eventsByDay, dDay, shiftMonth, daysInMonth };
  if (typeof module !== "undefined") module.exports = api;
  else root.SubCore = api;
})(this);
