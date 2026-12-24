(() => {
  const $ = (selector) => document.querySelector(selector);
  const originInput = $("#origin");
  const hospitalQuery = $("#hospital-query");
  const appointmentInput = $("#appointment");
  const bufferInput = $("#buffer");
  const searchButton = $("#search-hospitals");
  const loadDemoButton = $("#load-demo");
  const locationButton = $("#use-location");
  const nearbyButton = $("#nearby-hospitals");
  const queryRoutesButton = $("#query-routes");
  const searchStatus = $("#search-status");
  const searchResults = $("#search-results");
  const selectedHospitalCard = $("#selected-hospital");
  const routeStatus = $("#route-status");
  const routeCards = [...document.querySelectorAll(".route-card")];
  const checklistInputs = [...document.querySelectorAll(".check-row input")];
  const navigationLink = $("#amap-navigation");
  const state = {
    serviceAvailable: false,
    amapConfigured: false,
    origin: null,
    selectedHospital: null,
    routes: new Map(),
    routeQueryAt: null,
    searching: false,
    routing: false
  };

  const fallbackMinutes = new Map([["drive", 35], ["transit", 50], ["walk", 130]]);
  const modeNames = new Map([["drive", "驾车"], ["transit", "公交"], ["walk", "步行"]]);
  const amapModes = new Map([["drive", "car"], ["transit", "bus"], ["walk", "walk"]]);
  const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const shortDateFormatter = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" });
  const queryTimeFormatter = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const miniCanvas = $("#mini-3d-canvas");
  const miniIsochroneToggle = $("#toggle-isochrone");
  const miniScene = { yaw: 0, zoom: 1, dragging: false, lastX: 0, lastY: 0, showIsochrone: true, frame: 0 };

  function setDefaultAppointment() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 30, 0, 0);
    const localValue = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    appointmentInput.value = localValue;
  }

  function selectedRoute() {
    return routeCards.find((card) => card.getAttribute("aria-pressed") === "true") || routeCards[0];
  }

  function setStatus(element, message, kind = "") {
    element.textContent = message;
    element.classList.remove("is-loading", "is-error", "is-success");
    if (kind) element.classList.add(`is-${kind}`);
  }

  function setSourcePill(kind, label) {
    const pill = $("#origin-source");
    pill.className = `source-pill ${kind === "location" ? "source-location" : "source-manual"}`;
    pill.textContent = label;
  }

  async function requestJson(url, timeoutMs = 12_000) {
    let response;
    try {
      response = await fetch(url, {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      if (error.name === "TimeoutError" || error.name === "AbortError") throw new Error("请求超时，请稍后重试。当前路线仍标记为演示数据。");
      throw new Error("无法连接本机高德服务。当前路线仍标记为演示数据。");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("无法读取本机服务响应。当前路线仍标记为演示数据。");
    }
    if (!response.ok) throw new Error(result.message || "高德查询未完成。当前路线仍标记为演示数据。");
    return result;
  }

  function formatCoordinate(location) {
    return location.split(",").map((part) => Number(part).toFixed(6)).join(", ");
  }

  function formatDistance(distanceMeters) {
    if (!Number.isFinite(Number(distanceMeters))) return "距离未返回";
    const distance = Number(distanceMeters);
    return distance >= 1000 ? `${(distance / 1000).toFixed(1)} 公里` : `${Math.round(distance)} 米`;
  }

  function normalizedHospitalName(value) {
    return value.replace(/[\s·（）()【】\[\]，,。]/g, "").toLowerCase();
  }

  function isHospitalMatch(hospital) { const n = normalizedHospitalName(hospital.name || ""); return (hospital.typecode?.startsWith("0901") || /医院|医疗|门诊/.test(n)) && !/停车|车场|入口|科室/.test(n); }

  function localTimeLabel(date) {
    return dateTimeFormatter.format(date);
  }

  function calculateDeparture() {
    const appointment = new Date(appointmentInput.value);
    const route = selectedRoute();
    const routeData = state.routes.get(route.dataset.mode);
    const routeMinutes = routeData?.minutes ?? fallbackMinutes.get(route.dataset.mode);
    const bufferMinutes = Number(bufferInput.value);
    const warning = $("#calculation-warning");
    $("#buffer-value").textContent = `${bufferMinutes} 分钟`;
    $("#formula-appointment").textContent = appointmentInput.value && !Number.isNaN(appointment.getTime()) ? localTimeLabel(appointment) : "待选择";
    $("#formula-route-label").textContent = `${modeNames.get(route.dataset.mode)}路程${routeData?.source === "amap" ? " · 高德" : " · 演示"}`;
    $("#formula-route").textContent = `${routeMinutes} 分钟`;
    $("#formula-buffer").textContent = `${bufferMinutes} 分钟`;

    if (!appointmentInput.value || Number.isNaN(appointment.getTime())) {
      $("#departure-time").textContent = "--:--";
      $("#departure-day").textContent = "请设置预约时间";
      $("#formula-departure").textContent = "待计算";
      warning.hidden = false;
      warning.textContent = "请选择有效的预约日期和时间。";
      return;
    }

    const departure = new Date(appointment.getTime() - (routeMinutes + bufferMinutes) * 60_000);
    $("#departure-time").textContent = localTimeLabel(departure);
    $("#departure-day").textContent = shortDateFormatter.format(departure);
    $("#formula-departure").textContent = localTimeLabel(departure);
    const departureAlreadyPassed = departure.getTime() < Date.now();
    warning.hidden = !departureAlreadyPassed;
    warning.textContent = departureAlreadyPassed
      ? "按当前路线和缓冲计算出的建议出发时间已经过去。请调整预约时间、路线或缓冲。"
      : "";
  }

  function updateDepartureLabels() {
    const appointment = new Date(appointmentInput.value);
    if (!appointmentInput.value || Number.isNaN(appointment.getTime())) return;
    const departure = new Date(appointment.getTime() - ((state.routes.get(selectedRoute().dataset.mode)?.minutes ?? fallbackMinutes.get(selectedRoute().dataset.mode)) + Number(bufferInput.value)) * 60_000);
    $("#departure-day").textContent = shortDateFormatter.format(departure);
  }

  function refreshAppointmentDisplay() {
    calculateDeparture();
    updateDepartureLabels();
  }

  function invalidateRoutes(message) {
    state.routes.clear();
    state.routeQueryAt = null;
    navigationLink.hidden = true;
    $("#transit-itinerary").hidden = true;
    routeCards.forEach((card) => {
      card.classList.remove("is-pending");
      card.querySelector(".route-minutes").textContent = String(fallbackMinutes.get(card.dataset.mode));
      card.querySelector(".route-distance").textContent = "—";
      card.querySelector(".route-data-label").textContent = "演示数据 · 非实时";
      card.querySelector(".route-detail").textContent = "虚构路线耗时，仅用于体验计算";
    });
    $("#plan-source").className = "plan-source demo-source";
    $("#plan-source").innerHTML = '<span class="status-dot"></span>演示数据 · 非实时';
    $("#route-origin-detail").textContent = "等待路线查询";
    $("#route-destination-detail").textContent = state.selectedHospital?.address || "地址以高德 POI 为准";
    setStatus(routeStatus, message || "确认出发地和医院后，可查询高德路线。");
    refreshAppointmentDisplay();
  }

  function updateOriginDisplay() {
    const label = state.origin?.label || originInput.value.trim() || "尚未填写出发地";
    $("#origin-summary").textContent = label;
    $("#route-origin-name").textContent = label;
    $("#route-origin-detail").textContent = state.origin?.location ? `坐标 ${formatCoordinate(state.origin.location)}` : "等待路线查询";
  }

  function renderHospitalSelection(hospital) {
    state.selectedHospital = hospital;
    $("#hospital-name").textContent = hospital.name;
    $("#hospital-address").textContent = hospital.address || "高德未返回地址，请向医院核实院区。";
    $("#hospital-coordinates").textContent = `高德坐标 ${formatCoordinate(hospital.location)}`;
    $("#hospital-query-time").textContent = hospital.queriedAt ? queryTimeFormatter.format(new Date(hospital.queriedAt)) : "本次搜索";
    selectedHospitalCard.hidden = false;
    $("#destination-summary").textContent = `前往 ${hospital.name}`;
    $("#route-destination-name").textContent = hospital.name;
    $("#route-destination-detail").textContent = hospital.address || "高德未返回地址，请核实院区";
    searchResults.querySelectorAll(".poi-result button").forEach((button) => {
      button.disabled = button.dataset.id !== hospital.id;
      if (button.dataset.id === hospital.id) button.textContent = "已选择";
    });
    queryRoutesButton.disabled = false;
    invalidateRoutes("医院已确认。查询驾车、公交和步行路线后，可查看本次实际规划结果。");
  }

  function renderSearchResults(hospitals, queriedAt) {
    searchResults.replaceChildren();
    searchResults.hidden = false;
    if (hospitals.length === 0) {
      const empty = document.createElement("p");
      empty.className = "field-help";
      empty.textContent = "高德本次没有返回匹配医院。请修改关键词后重新搜索，或检查医院名称和院区。";
      searchResults.append(empty);
      return;
    }

    hospitals.forEach((hospital) => {
      const article = document.createElement("article");
      article.className = "poi-result";
      const title = document.createElement("strong");
      title.textContent = hospital.name;
      const address = document.createElement("p");
      address.textContent = [hospital.area, hospital.address].filter(Boolean).join(" · ") || "高德未返回地址，请向医院核实院区。";
      const coordinates = document.createElement("p");
      coordinates.className = "result-coordinates";
      coordinates.textContent = `${formatCoordinate(hospital.location)} · ${hospital.type || "高德 POI"}`;
      const choose = document.createElement("button");
      choose.type = "button";
      choose.dataset.id = hospital.id;
      choose.textContent = "选择院区";
      choose.setAttribute("aria-label", `选择 ${hospital.name}，${hospital.address || "地址待确认"}`);
      choose.addEventListener("click", () => renderHospitalSelection({ ...hospital, queriedAt }));
      article.append(title, address, coordinates, choose);
      searchResults.append(article);
    });
  }

  function buildSearchUrl({ keyword, location }) {
    const params = new URLSearchParams();
    params.set("keywords", keyword);
    if (location) {
      params.set("location", location);
      params.set("radius", "5000");
    } else {
      
    }
    return `/api/amap/place/search?${params.toString()}`;
  }

  async function searchHospitals({ autoSelectExact = false, nearbyLocation = null } = {}) {
    const keyword = hospitalQuery.value.trim();
    if (!keyword) {
      setStatus(searchStatus, "请先输入医院名称或关键词。", "error");
      hospitalQuery.focus();
      return null;
    }

    state.searching = true;
    searchButton.disabled = true;
    searchButton.classList.add("is-loading");
    searchResults.hidden = true;
    selectedHospitalCard.hidden = true;
    state.selectedHospital = null;
    queryRoutesButton.disabled = true;
    invalidateRoutes("正在搜索医院，路线暂显示演示数据。");
    setStatus(searchStatus, nearbyLocation ? "正在搜索当前位置附近的医院…" : "正在高德搜索医院…", "loading");
    try {
      const result = await requestJson(buildSearchUrl({ keyword, location: nearbyLocation }));
      renderSearchResults(result.hospitals, result.queriedAt);
      setStatus(searchStatus, `高德返回 ${result.hospitals.length} 条医院候选。请核对名称和院区后再选择。`, "success");

      if (autoSelectExact) {
        const exact = result.hospitals.find(isHospitalMatch) || result.hospitals[0];
        if (!exact) {
          setStatus(searchStatus, "高德结果中没有可确认的医院 POI。请重新搜索或从真实返回结果中选择医院。", "error");
          return result;
        }
        renderHospitalSelection({ ...exact, queriedAt: result.queriedAt });
        setStatus(searchStatus, `已确认高德返回的“${exact.name}”。请核对院区地址，再查询路线。`, "success");
        await queryRoutes();
      }
      return result;
    } catch (error) {
      setStatus(searchStatus, error.message, "error");
      searchResults.hidden = false;
      searchResults.replaceChildren();
      const empty = document.createElement("p");
      empty.className = "field-help";
      empty.textContent = "真实医院搜索不可用。你可以重新搜索，或继续查看已标记为非实时的演示路线。";
      searchResults.append(empty);
      return null;
    } finally {
      state.searching = false;
      searchButton.disabled = false;
      searchButton.classList.remove("is-loading");
    }
  }

  function getCurrentPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("当前浏览器不支持定位。请手动输入出发地。"));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
        (error) => {
          const message = error.code === 1 ? "定位权限未授予。你可以继续手动输入出发地。" : "暂时无法获取位置。你可以继续手动输入出发地。";
          reject(new Error(message));
        },
        { enableHighAccuracy: false, maximumAge: 0, timeout: 12_000 }
      );
    });
  }

  async function useCurrentLocation() {
    locationButton.disabled = true;
    const oldLabel = locationButton.innerHTML;
    locationButton.textContent = "正在请求定位…";
    try {
      const coordinates = await getCurrentPosition();
      state.origin = { type: "gps", ...coordinates };
      originInput.value = "当前位置（本次查询）";
      setSourcePill("location", "本次定位");
      updateOriginDisplay();
      invalidateRoutes("已在本页临时使用当前位置。请搜索并确认医院后查询路线。");
      setStatus(searchStatus, "定位仅用于本次医院搜索和路线规划，页面不会保存坐标。", "success");
    } catch (error) {
      state.origin = null;
      setStatus(searchStatus, error.message, "error");
    } finally {
      locationButton.innerHTML = oldLabel;
      locationButton.disabled = false;
    }
  }

  async function searchNearbyHospitals() {
    let currentLocation = state.origin;
    if (!currentLocation || currentLocation.type !== "gps") {
      try {
        locationButton.disabled = true;
        currentLocation = { type: "gps", ...(await getCurrentPosition()) };
        state.origin = currentLocation;
        originInput.value = "当前位置（本次查询）";
        setSourcePill("location", "本次定位");
        updateOriginDisplay();
      } catch (error) {
        setStatus(searchStatus, error.message, "error");
        return;
      } finally {
        locationButton.disabled = false;
      }
    }
    const gpsCoordinates = `${currentLocation.longitude},${currentLocation.latitude}`;
    let gcjCoordinates = gpsCoordinates;
    try {
      const converted = await requestJson(`/api/amap/place/geocode?${new URLSearchParams({ coordinates: gpsCoordinates, coordsys: "gps" })}`);
      if (converted.location) gcjCoordinates = converted.location;
    } catch (error) {
      setStatus(searchStatus, `坐标转换未完成，无法安全搜索附近医院。${error.message}`, "error");
      return;
    }
    hospitalQuery.value = "医院";
    await searchHospitals({ nearbyLocation: gcjCoordinates });
  }

  async function resolveOrigin() {
    let url;
    if (state.origin?.type === "gps") {
      const params = new URLSearchParams({ coordinates: `${state.origin.longitude},${state.origin.latitude}`, coordsys: "gps" });
      url = `/api/amap/place/geocode?${params.toString()}`;
    } else {
      const address = originInput.value.trim();
      if (!address) throw new Error("请输入出发地，或点击“使用当前位置”。");
      url = `/api/amap/place/geocode?${new URLSearchParams({ address })}`;
    }
    const result = await requestJson(url);
    state.origin = { type: "resolved", location: result.location, label: result.formattedAddress || result.city || originInput.value.trim() };
    updateOriginDisplay();
    return result;
  }

  function routeUrl(mode, origin, destination) {
    const params = new URLSearchParams({ origin: origin.location, destination: destination.location });
    if (origin.id) params.set("originid", origin.id);
    if (destination.id) params.set("destinationid", destination.id);
    if (mode === "transit") {
      const city = destination.city || origin.city;
      if (city) params.set("city", city);
      if (origin.citycode && destination.citycode && origin.citycode !== destination.citycode) params.set("cityd", destination.citycode);
    }
    return `/api/amap/route/${mode}?${params.toString()}`;
  }

  function routeCard(mode) {
    return routeCards.find((card) => card.dataset.mode === mode);
  }

  function renderRoute(mode, data) {
    state.routes.set(mode, data);
    if (data.geojson) state.routes.get(mode).geojson = data.geojson;
    drawMiniScene();
    const card = routeCard(mode);
    card.classList.remove("is-pending");
    card.querySelector(".route-minutes").textContent = String(data.minutes);
    card.querySelector(".route-distance").textContent = data.distanceMeters !== null && data.distanceMeters !== undefined
      ? formatDistance(data.distanceMeters)
      : data.walkingDistanceMeters !== null && data.walkingDistanceMeters !== undefined
        ? `步行 ${formatDistance(data.walkingDistanceMeters)}`
        : "距离未返回";
    card.querySelector(".route-data-label").textContent = data.source === "amap" ? "高德真实查询" : "演示数据 · 非实时";
    card.querySelector(".route-detail").textContent = data.summary || (data.source === "amap" ? "高德路径规划估算" : "虚构路线耗时，仅用于体验计算");
  }

  function sceneCoordinates() {
    const route = state.routes.get(selectedRoute().dataset.mode)?.geojson?.geometry?.coordinates;
    if (Array.isArray(route) && route.length >= 2) return route;
    return [[121.385, 31.215], [121.395, 31.218], [121.407, 31.222], [121.419, 31.228]];
  }

  function drawMiniScene(timestamp = 0) {
    if (!miniCanvas) return;
    const context = miniCanvas.getContext("2d");
    if (!context) return;
    const bounds = miniCanvas.getBoundingClientRect();
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (miniCanvas.width !== width || miniCanvas.height !== height) { miniCanvas.width = width; miniCanvas.height = height; }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const w = bounds.width, h = bounds.height;
    context.clearRect(0, 0, w, h);
    const gradient = context.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, "#f8fbf8"); gradient.addColorStop(1, "#d7e9df");
    context.fillStyle = gradient; context.fillRect(0, 0, w, h);
    context.save(); context.translate(w / 2, h * 0.56); context.rotate(miniScene.yaw * 0.18);
    const points = sceneCoordinates();
    const longs = points.map((p) => p[0]), lats = points.map((p) => p[1]);
    const minLon = Math.min(...longs), maxLon = Math.max(...longs), minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const scale = Math.min((w * 0.68) / Math.max(maxLon - minLon, 0.001), (h * 0.58) / Math.max(maxLat - minLat, 0.001)) * miniScene.zoom;
    const project = ([lon, lat]) => [(lon - (minLon + maxLon) / 2) * scale, -(lat - (minLat + maxLat) / 2) * scale * 0.72];
    context.strokeStyle = "rgba(104, 155, 132, .16)"; context.lineWidth = 1;
    for (let i = -5; i <= 5; i += 1) { context.beginPath(); context.moveTo(-w, i * 18); context.lineTo(w, i * 18); context.stroke(); context.beginPath(); context.moveTo(i * 34, -h); context.lineTo(i * 34, h); context.stroke(); }
    if (miniScene.showIsochrone) { const radius = 30 * miniScene.zoom; context.fillStyle = "rgba(91, 190, 157, .16)"; context.strokeStyle = "rgba(45, 152, 119, .55)"; context.beginPath(); context.ellipse(0, 0, radius * 1.65, radius, 0, 0, Math.PI * 2); context.fill(); context.stroke(); }
    const projected = points.map(project);
    context.beginPath(); projected.forEach(([x,y], i) => i ? context.lineTo(x,y) : context.moveTo(x,y)); context.strokeStyle = "#2e9c7d"; context.lineWidth = 4; context.lineCap = "round"; context.shadowColor = "rgba(46,156,125,.4)"; context.shadowBlur = 12; context.stroke(); context.shadowBlur = 0;
    const marker = (point, color, label, symbol) => { const [x,y] = project(point); context.fillStyle = "rgba(255,255,255,.9)"; context.fillRect(x-18,y-26,36,24); context.fillStyle = color; context.font = "bold 16px system-ui"; context.textAlign = "center"; context.fillText(symbol,x,y-8); context.fillStyle = "#31554a"; context.font = "11px system-ui"; context.fillText(label,x,y+14); };
    marker(points[0], "#d78d4a", "出发地", "⌂"); marker(points[points.length - 1], "#16866a", "医院", "✚");
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) { const t = (timestamp % 5000) / 5000 * (projected.length - 1); const index = Math.min(projected.length - 2, Math.floor(t)); const ratio = t - index; const x = projected[index][0] + (projected[index+1][0] - projected[index][0]) * ratio; const y = projected[index][1] + (projected[index+1][1] - projected[index][1]) * ratio; context.fillStyle = "#164d40"; context.beginPath(); context.arc(x,y,7,0,Math.PI*2); context.fill(); context.fillStyle = "#fff"; context.beginPath(); context.arc(x,y,3,0,Math.PI*2); context.fill(); }
    context.restore();
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) miniScene.frame = requestAnimationFrame(drawMiniScene);
  }

  function setupMiniScene() {
    if (!miniCanvas) return;
    const container = miniCanvas.closest(".mini-3d");
    const redraw = () => { cancelAnimationFrame(miniScene.frame); drawMiniScene(performance.now()); };
    miniCanvas.addEventListener("pointerdown", (event) => { miniScene.dragging = true; miniScene.lastX = event.clientX; miniScene.lastY = event.clientY; miniCanvas.setPointerCapture(event.pointerId); });
    miniCanvas.addEventListener("pointermove", (event) => { if (!miniScene.dragging) return; miniScene.yaw += (event.clientX - miniScene.lastX) / 120; miniScene.lastX = event.clientX; miniScene.lastY = event.clientY; redraw(); });
    miniCanvas.addEventListener("pointerup", () => { miniScene.dragging = false; });
    miniCanvas.addEventListener("wheel", (event) => { event.preventDefault(); miniScene.zoom = Math.max(.7, Math.min(2.2, miniScene.zoom - event.deltaY * .001)); redraw(); }, { passive: false });
    miniIsochroneToggle?.addEventListener("click", () => { miniScene.showIsochrone = !miniScene.showIsochrone; miniIsochroneToggle.setAttribute("aria-pressed", String(miniScene.showIsochrone)); miniIsochroneToggle.textContent = miniScene.showIsochrone ? "隐藏等时圈" : "显示等时圈"; redraw(); });
    new ResizeObserver(redraw).observe(container); redraw();
  }

  function updatePlanSource() {
    const liveCount = [...state.routes.values()].filter((route) => route.source === "amap").length;
    const pill = $("#plan-source");
    if (liveCount === routeCards.length) {
      pill.className = "plan-source live-source";
      pill.innerHTML = '<span class="status-dot"></span>高德真实查询';
      return;
    }
    if (liveCount > 0) {
      pill.className = "plan-source mixed-source";
      pill.innerHTML = '<span class="status-dot"></span>部分真实 · 部分演示';
      return;
    }
    pill.className = "plan-source demo-source";
    pill.innerHTML = '<span class="status-dot"></span>演示数据 · 非实时';
  }

  function updateTransitItinerary(route) {
    const box = $("#transit-itinerary");
    if (!route || route.source !== "amap" || !route.summary) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    box.textContent = route.summary;
    box.hidden = false;
  }

  function updateNavigation() {
    const mode = selectedRoute().dataset.mode;
    const route = state.routes.get(mode);
    if (!route || route.source !== "amap" || !state.origin?.location || !state.selectedHospital) {
      navigationLink.hidden = true;
      return;
    }
    const from = `${state.origin.location},${state.origin.label || "出发地"}`;
    const to = `${state.selectedHospital.location},${state.selectedHospital.name}`;
    const params = new URLSearchParams({ from, to, mode: amapModes.get(mode), callnative: "1" });
    navigationLink.href = `https://uri.amap.com/navigation?${params.toString()}`;
    navigationLink.hidden = false;
  }

  async function queryRoutes() {
    if (!state.selectedHospital) {
      setStatus(routeStatus, "请先搜索并从高德结果中选择已确认的医院 / 院区。", "error");
      return;
    }
    if (state.routing) return;
    state.routing = true;
    queryRoutesButton.disabled = true;
    queryRoutesButton.classList.add("is-loading");
    queryRoutesButton.querySelector("span:last-child").textContent = "正在查询";
    navigationLink.hidden = true;
    $("#transit-itinerary").hidden = true;
    routeCards.forEach((card) => {
      card.classList.add("is-pending");
      card.querySelector(".route-minutes").textContent = "…";
      card.querySelector(".route-data-label").textContent = "正在查询高德";
      card.querySelector(".route-detail").textContent = "请稍候";
    });
    setStatus(routeStatus, "正在解析出发地，并查询驾车、公交和步行路线…", "loading");
    try {
      const origin = await resolveOrigin();
      const destination = state.selectedHospital;
      $("#route-origin-detail").textContent = `${origin.formattedAddress || origin.city || "高德解析地点"} · ${formatCoordinate(origin.location)}`;
      $("#route-destination-detail").textContent = destination.address || "高德 POI 地址未返回";
      const modes = ["driving", "transit", "walking"];
      const outcomes = await Promise.allSettled(modes.map(async (mode) => {
        const data = await requestJson(routeUrl(mode, origin, destination));
        return { mode, data };
      }));
      const failed = [];
      for (let index = 0; index < outcomes.length; index += 1) {
        const mode = ["drive", "transit", "walk"][index];
        const outcome = outcomes[index];
        if (outcome.status === "fulfilled") renderRoute(mode, { ...outcome.value.data, source: "amap" });
        else {
          failed.push(modeNames.get(mode));
          renderRoute(mode, { minutes: fallbackMinutes.get(mode), source: "demo", summary: "API 查询失败，虚构路线仅用于体验计算" });
        }
      }
      state.routeQueryAt = new Date().toISOString();
      updatePlanSource();
      updateTransitItinerary(state.routes.get("transit"));
      calculateDeparture();
      updateNavigation();
      const timestamp = queryTimeFormatter.format(new Date(state.routeQueryAt));
      if (failed.length) {
        setStatus(routeStatus, `查询时间 ${timestamp}。${failed.join("、")}路线未返回，卡片已标注“演示数据 · 非实时”。`, "error");
      } else {
        setStatus(routeStatus, `高德三种路线已返回 · 查询时间 ${timestamp}。耗时为路径规划估算，不保证实际到达时间。`, "success");
      }
    } catch (error) {
      routeCards.forEach((card) => {
        const mode = card.dataset.mode;
        renderRoute(mode, { minutes: fallbackMinutes.get(mode), source: "demo", summary: "API 查询失败，虚构路线仅用于体验计算" });
      });
      state.routeQueryAt = null;
      updatePlanSource();
      calculateDeparture();
      setStatus(routeStatus, `${error.message} 所有固定耗时均已恢复并标为演示数据。`, "error");
    } finally {
      state.routing = false;
      queryRoutesButton.disabled = !state.selectedHospital;
      queryRoutesButton.classList.remove("is-loading");
      queryRoutesButton.querySelector("span:last-child").textContent = "查询路线";
    }
  }

  function setDemoInputs() {
    originInput.value = "上海市长宁区中山公园附近";
    hospitalQuery.value = "上海市同仁医院";
    setDefaultAppointment();
    bufferInput.value = "30";
    state.origin = null;
    state.selectedHospital = null;
    setSourcePill("manual", "手动输入");
    searchResults.hidden = true;
    selectedHospitalCard.hidden = true;
    $("#destination-summary").textContent = "目的医院尚未确认";
    $("#route-origin-name").textContent = originInput.value;
    $("#route-origin-detail").textContent = "等待路线查询";
    $("#route-destination-name").textContent = "等待确认医院";
    $("#route-destination-detail").textContent = "地址以高德 POI 为准";
    queryRoutesButton.disabled = true;
    invalidateRoutes("示例信息已填入。正在用高德搜索上海市同仁医院，找到明确 POI 后再查询路线。");
    refreshAppointmentDisplay();
  }

  async function loadDemo() {
    setDemoInputs();
    await searchHospitals({ autoSelectExact: true });
  }

  function updateChecklist() {
    const completed = checklistInputs.filter((input) => input.checked).length;
    $("#check-count").textContent = `${completed} / ${checklistInputs.length} 已核对`;
  }

  async function checkService() {
    try {
      const result = await requestJson("/api/status", 2500);
      state.serviceAvailable = true;
      state.amapConfigured = result.amapConfigured === true;
      setStatus(searchStatus, state.amapConfigured
        ? "本机代理已连接。高德 Web 服务 Key 已配置，搜索与路线将在你主动操作后请求。"
        : "本机代理已连接，但未配置高德 Web 服务 Key。仍可使用演示数据。", state.amapConfigured ? "success" : "");
      if (!state.amapConfigured) setStatus(routeStatus, "未配置高德 Key。路线卡片中的固定耗时为演示数据 · 非实时。", "error");
    } catch {
      state.serviceAvailable = false;
      state.amapConfigured = false;
      setStatus(searchStatus, "本机代理未连接。医院搜索不可用，演示路线仍可使用。", "error");
      setStatus(routeStatus, "本机代理未连接。固定耗时为演示数据 · 非实时。", "error");
    }
  }

  loadDemoButton.addEventListener("click", loadDemo);
  searchButton.addEventListener("click", () => searchHospitals());
  hospitalQuery.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchHospitals();
    }
  });
  locationButton.addEventListener("click", useCurrentLocation);
  nearbyButton.addEventListener("click", searchNearbyHospitals);
  queryRoutesButton.addEventListener("click", queryRoutes);
  originInput.addEventListener("input", () => {
    state.origin = null;
    setSourcePill("manual", "手动输入");
    updateOriginDisplay();
    invalidateRoutes("出发地已修改。请重新查询路线，演示耗时会继续明确标注。");
  });
  hospitalQuery.addEventListener("input", () => {
    state.selectedHospital = null;
    selectedHospitalCard.hidden = true;
    searchResults.hidden = true;
    queryRoutesButton.disabled = true;
    $("#destination-summary").textContent = "目的医院尚未确认";
    $("#route-destination-name").textContent = "等待确认医院";
    $("#route-destination-detail").textContent = "地址以高德 POI 为准";
    invalidateRoutes("医院搜索内容已修改。请重新搜索并确认院区。");
  });
  appointmentInput.addEventListener("input", refreshAppointmentDisplay);
  bufferInput.addEventListener("input", refreshAppointmentDisplay);
  routeCards.forEach((card) => {
    card.addEventListener("click", () => {
      routeCards.forEach((candidate) => {
        const selected = candidate === card;
        candidate.classList.toggle("is-selected", selected);
        candidate.setAttribute("aria-pressed", String(selected));
      });
      calculateDeparture();
      updateNavigation();
      drawMiniScene();
    });
  });
  checklistInputs.forEach((input) => input.addEventListener("change", updateChecklist));

  setDefaultAppointment();
  updateOriginDisplay();
  refreshAppointmentDisplay();
  updateChecklist();
  setupMiniScene();
  checkService();
})();

