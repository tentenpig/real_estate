/* 지도 어댑터: 카카오맵(JavaScript 키가 있고 이 주소가 등록돼 있을 때)을 쓰고,
 * 키가 없거나 불러오지 못하면 Leaflet + CARTO 지도로 대신한다.
 * app.js는 이 파일의 공통 인터페이스만 쓴다. 확대 단계는 Leaflet 줌 기준(카카오 레벨 ≈ 20 − 줌).
 *
 *   view.zoom()                        현재 줌
 *   view.fit([[s,w],[n,e]], {maxZoom}) 범위에 맞추기
 *   view.flyTo(lat, lng, zoom)
 *   view.inView(lat, lng, pad)         화면(+여유) 안에 있는가
 *   view.on("zoom" | "move", fn)       확대 변경 / 이동·확대가 끝났을 때
 *   view.polygon(rings, onClick)       → { style({fillColor, fillOpacity, color, weight, opacity}), tooltip(fn | null) }
 *   view.group(visible)                → { clear(), show(bool) }
 *   view.circle(group, lat, lng, {radius, fillColor, fillOpacity, color, weight}, tipFn, onClick)
 *   view.label(group, lat, lng, cls, html, bg, onClick)  onClick 을 주면 누를 수 있는 라벨
 *   view.point(lat, lng)               화면(지도 칸) 안의 픽셀 위치 {x, y}
 *   MapView.create(id, {dark, minZoom})
 *   view.resize()
 */
(function () {
  const KAKAO_LEVEL = (z) => Math.max(1, Math.min(14, Math.round(20 - z)));

  function loadKakao(key, timeout = 8000) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false`;
      const t = setTimeout(() => reject(new Error("timeout")), timeout);
      s.onload = () => {
        if (!window.kakao || !kakao.maps || !kakao.maps.load) { clearTimeout(t); return reject(new Error("sdk")); }
        kakao.maps.load(() => { clearTimeout(t); resolve(); });
      };
      s.onerror = () => { clearTimeout(t); reject(new Error("load")); };
      document.head.appendChild(s);
    });
  }

  // 마우스를 따라다니는 설명 상자 (카카오맵용; Leaflet은 자체 툴팁을 쓴다)
  function hoverTip(container) {
    const tip = document.getElementById("tip");
    let cur = null, x = 0, y = 0;
    const place = () => {
      tip.style.left = Math.min(x + 14, innerWidth - tip.offsetWidth - 8) + "px";
      tip.style.top = y + 14 + "px";
    };
    container.addEventListener("mousemove", (ev) => { x = ev.clientX; y = ev.clientY; if (cur) place(); });
    container.addEventListener("mouseleave", () => { cur = null; tip.hidden = true; });
    // 손가락으로 볼 때는 '벗어남'이 없으므로 다시 만지거나 스크롤하면 닫는다
    const close = () => { cur = null; tip.hidden = true; };
    addEventListener("touchstart", close, { passive: true });
    addEventListener("scroll", close, { passive: true });
    return {
      show(fn) { cur = fn; tip.innerHTML = fn(); tip.hidden = false; place(); },
      hide(fn) { if (!fn || cur === fn) { cur = null; tip.hidden = true; } },
    };
  }

  const rgba = (c, a) => { const k = d3.color(c); if (!k) return c; k.opacity = a ?? 1; return k.formatRgb(); };

  // 라벨 속 요소. onClick 이 있으면 누를 수 있게 한다
  function labelNode(html, bg, onClick) {
    const d = document.createElement("div");
    if (bg) d.style.cssText = `background:${bg};color:${d3.lab(bg).l < 58 ? "#ffffff" : "#191919"}`;
    d.innerHTML = html;
    if (onClick) {
      d.style.pointerEvents = "auto";
      d.addEventListener("click", (ev) => { ev.stopPropagation(); onClick(); });
    }
    return d;
  }

  function kakaoView(el, minZoom) {
    const K = kakao.maps;
    const LL = (lat, lng) => new K.LatLng(lat, lng);
    const map = new K.Map(el, { center: LL(37.5563, 126.9910), level: 8 });
    map.setMaxLevel(KAKAO_LEVEL(minZoom));
    map.setMinLevel(2);
    map.addControl(new K.ZoomControl(), K.ControlPosition.RIGHT);
    const tip = hoverTip(el);

    function overlay(group, lat, lng, node, z, clickable) {
      const o = new K.CustomOverlay({ position: LL(lat, lng), content: node, xAnchor: 0, yAnchor: 0, zIndex: z, clickable });
      group.items.push(o);
      if (group.visible) o.setMap(map);
      return o;
    }
    return {
      kind: "kakao",
      zoom: () => 20 - map.getLevel(),
      fit([[s, w], [n, e]], opt = {}) {
        map.setBounds(new K.LatLngBounds(LL(s, w), LL(n, e)), 10, 10, 10, 10);
        if (opt.maxZoom != null && 20 - map.getLevel() > opt.maxZoom) map.setLevel(KAKAO_LEVEL(opt.maxZoom));
      },
      flyTo(lat, lng, z) {
        const p = LL(lat, lng);
        map.setLevel(KAKAO_LEVEL(z), { anchor: p, animate: { duration: 300 } });
        map.panTo(p);
      },
      inView(lat, lng, pad = 0) {
        const b = map.getBounds(), sw = b.getSouthWest(), ne = b.getNorthEast();
        const dy = (ne.getLat() - sw.getLat()) * pad, dx = (ne.getLng() - sw.getLng()) * pad;
        return lat >= sw.getLat() - dy && lat <= ne.getLat() + dy && lng >= sw.getLng() - dx && lng <= ne.getLng() + dx;
      },
      on(ev, fn) { K.event.addListener(map, ev === "zoom" ? "zoom_changed" : "idle", fn); },
      polygon(rings, onClick) {
        const pg = new K.Polygon({ map, path: rings.map((r) => r.map(([x, y]) => LL(y, x))), strokeWeight: 1.5 });
        let tipFn = null;
        K.event.addListener(pg, "mouseover", () => tipFn && tip.show(tipFn));
        K.event.addListener(pg, "mouseout", () => tip.hide(tipFn));
        K.event.addListener(pg, "click", onClick);
        return {
          style: (o) => pg.setOptions({ fillColor: o.fillColor, fillOpacity: o.fillOpacity, strokeColor: o.color, strokeWeight: o.weight, strokeOpacity: o.opacity ?? 1 }),
          tooltip: (fn) => { if (!fn) tip.hide(tipFn); tipFn = fn; },
        };
      },
      group(visible = true) {
        const g = { items: [], visible };
        g.clear = () => { g.items.forEach((o) => o.setMap(null)); g.items = []; };
        g.show = (b) => { if (b === g.visible) return; g.visible = b; g.items.forEach((o) => o.setMap(b ? map : null)); };
        return g;
      },
      circle(group, lat, lng, st, tipFn, onClick) {
        const w = document.createElement("div");
        w.className = "kdot";
        const d = document.createElement("div");
        const r = st.radius;
        d.style.cssText = `width:${2 * r}px;height:${2 * r}px;margin:${-r}px 0 0 ${-r}px;background:${rgba(st.fillColor, st.fillOpacity)};border:${st.weight}px solid ${st.color}`;
        w.appendChild(d);
        d.addEventListener("mouseenter", () => tip.show(tipFn));
        d.addEventListener("mouseleave", () => tip.hide(tipFn));
        d.addEventListener("click", (ev) => { ev.stopPropagation(); tip.hide(tipFn); onClick(); });
        overlay(group, lat, lng, w, 3, true);
      },
      label(group, lat, lng, cls, html, bg, onClick) {
        const w = document.createElement("div");
        w.className = `${cls} kov`;
        w.appendChild(labelNode(html, bg, onClick));
        overlay(group, lat, lng, w, 5, !!onClick);
      },
      point(lat, lng) { const p = map.getProjection().containerPointFromCoords(LL(lat, lng)); return { x: p.x, y: p.y }; },
      resize: () => map.relayout(),
    };
  }

  function leafletView(el, dark, minZoom) {
    const map = L.map(el, { preferCanvas: true, minZoom, maxZoom: 18, zoomSnap: 0.5 });
    const tiles = dark ? "dark_all" : "light_all";
    L.tileLayer(`https://{s}.basemaps.cartocdn.com/${tiles}/{z}/{x}/{y}{r}.png`, {
      subdomains: "abcd", maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(map);
    map.createPane("labels").style.zIndex = 650;
    map.getPane("labels").style.pointerEvents = "none";
    map.setView([37.5563, 126.991], 11);
    return {
      kind: "leaflet",
      zoom: () => map.getZoom(),
      fit(b, opt = {}) { map.flyToBounds(b, { maxZoom: opt.maxZoom ?? 18, duration: 0.6, padding: [10, 10] }); },
      flyTo(lat, lng, z) { map.flyTo([lat, lng], z, { duration: 0.6 }); },
      inView(lat, lng, pad = 0) { return map.getBounds().pad(pad).contains([lat, lng]); },
      on(ev, fn) { map.on(ev === "zoom" ? "zoomend" : "moveend", fn); },
      polygon(rings, onClick) {
        const pg = L.polygon(rings.map((r) => r.map(([x, y]) => [y, x])), { weight: 1.5 }).addTo(map).on("click", onClick);
        return {
          style: (o) => pg.setStyle(o),
          tooltip: (fn) => { if (fn && !pg.getTooltip()) pg.bindTooltip(fn, { sticky: true }); if (!fn && pg.getTooltip()) pg.unbindTooltip(); },
        };
      },
      group(visible = true) {
        const g = L.layerGroup();
        if (visible) g.addTo(map);
        return { layer: g, clear: () => g.clearLayers(), show: (b) => (b ? g.addTo(map) : g.remove()) };
      },
      circle(group, lat, lng, st, tipFn, onClick) {
        L.circleMarker([lat, lng], st).bindTooltip(tipFn, { sticky: true }).on("click", onClick).addTo(group.layer);
      },
      label(group, lat, lng, cls, html, bg, onClick) {
        const node = labelNode(html, bg, onClick);
        if (onClick) L.DomEvent.disableClickPropagation(node);
        const icon = L.divIcon({ className: cls, html: node, iconSize: [0, 0] });
        L.marker([lat, lng], { icon, interactive: false, pane: "labels" }).addTo(group.layer);
      },
      point(lat, lng) { const p = map.latLngToContainerPoint([lat, lng]); return { x: p.x, y: p.y }; },
      resize: () => map.invalidateSize(),
    };
  }

  window.MapView = {
    async create(id, { dark, minZoom = 10 }) {
      const el = document.getElementById(id);
      const key = window.KAKAO_JS_KEY;
      if (key) {
        try {
          await loadKakao(key);
          el.closest(".map-wrap")?.classList.add("light-map");
          return kakaoView(el, minZoom);
        } catch (e) {
          console.warn("카카오맵을 불러오지 못해 기본 지도로 표시합니다:", e.message);
        }
      }
      if (!window.L) {
        await new Promise((res, rej) => {
          const s = document.createElement("script");
          s.src = "vendor/leaflet/leaflet.js"; s.onload = res; s.onerror = rej;
          document.head.appendChild(s);
        });
      }
      return leafletView(el, dark, minZoom);
    },
  };
})();
