// 홈 화면 앱(PWA): 서비스 워커 등록과 오프라인 안내. 모든 페이지가 함께 쓴다.
(function () {
  if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => { /* 없어도 페이지는 동작 */ }));
  const note = document.createElement("p");
  note.className = "offline";
  note.setAttribute("role", "status");
  note.textContent = "오프라인입니다. 마지막으로 받은 내용을 보여 줍니다.";
  document.querySelector(".tabs").after(note);
  const sync = () => { note.hidden = navigator.onLine; };
  addEventListener("online", sync);
  addEventListener("offline", sync);
  sync();
})();
