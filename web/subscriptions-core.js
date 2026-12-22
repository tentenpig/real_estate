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

  const api = { toDateStr, weekday, formatDay, eventsOf, nextDate, upcoming, scrapped, eventsByDay, dDay, shiftMonth, daysInMonth };
  if (typeof module !== "undefined") module.exports = api;
  else root.SubCore = api;
})(this);
