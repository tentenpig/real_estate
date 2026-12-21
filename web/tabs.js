// 분석 페이지 안의 탭 전환 (이슈 분석 · 예측 검증). 주소의 #forecast 가 예측 검증 탭이다.
// 이슈 분석 탭은 #<이슈 id> 를 쓰므로 그 외의 해시는 모두 이슈 분석으로 본다.
(function () {
  const views = { issues: document.getElementById("view-issues"), forecast: document.getElementById("view-forecast") };
  const titles = { issues: "서울 아파트 가격 변동 요인 분석", forecast: "Claude의 사전 예측 검증" };
  let current = null;
  function show() {
    const v = location.hash === "#forecast" ? "forecast" : "issues";
    if (v === current) return;
    current = v;
    for (const [k, el] of Object.entries(views)) el.hidden = k !== v;
    document.querySelectorAll(".tabs [data-view]").forEach((a) =>
      a.dataset.view === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    document.title = titles[v];
    // 숨겨져 있던 차트는 폭을 몰라 다시 그려야 한다
    dispatchEvent(new Event("resize"));
    dispatchEvent(new CustomEvent("viewchange", { detail: v }));
  }
  document.querySelector('.tabs [data-view="issues"]').addEventListener("click", (ev) => {
    ev.preventDefault();
    history.pushState(null, "", location.pathname);
    show();
  });
  addEventListener("hashchange", show);
  addEventListener("popstate", show);
  show();
})();
