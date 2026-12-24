(() => {
  const appointmentInput = document.querySelector("#appointment");
  const originInput = document.querySelector("#origin");
  const destinationInput = document.querySelector("#destination");
  const routeButtons = [...document.querySelectorAll(".route-card")];
  const bufferInput = document.querySelector("#buffer");
  const checklistInputs = [...document.querySelectorAll(".check-row input")];
  const locationButton = document.querySelector("#use-location");
  const nearbyButton = document.querySelector("#nearby-hospitals");
  const queryRoutesButton = document.querySelector("#query-routes");
  const serviceStatus = document.querySelector("#service-status");
  const nearbyResults = document.querySelector("#nearby-results");
  const nearbyList = document.querySelector("#nearby-list");
  const nearbyMeta = document.querySelector("#nearby-meta");
  const routeSourceNote = document.querySelector("#route-source-note");
  const navigationAction = document.querySelector("#navigation-action");
  const navigationLink = document.querySelector("#amap-navigation");

  const departureTime = document.querySelector("#departure-time");
  const departureDate = document.querySelector("#departure-date");
  const originSummary = document.querySelector("#origin-summary");
  const destinationSummary = document.querySelector("#destination-summary");
  const formulaAppointment = document.querySelector("#formula-appointment");
  const formulaRouteLabel = document.querySelector("#formula-route-label");
  const formulaRoute = document.querySelector("#formula-route");
  const formulaBuffer = document.querySelector("#formula-buffer");
  const formulaDeparture = document.querySelector("#formula-departure");
  const bufferValue = document.querySelector("#buffer-value");
  const checkCount = document.querySelector("#check-count");
  const calculationStatus = document.querySelector("#calculation-status");

  const demoRoutes = new Map(routeButtons.map((button) => [button.dataset.mode, Number(button.dataset.minutes)]));
  const routeLabels = new Map(routeButtons.map((button) => [button.dataset.mode, button.querySelector(".route-copy strong").textContent]));
  const navigationModes = new Map([["drive", "car"], ["transit", "bus"], ["walk", "walk"]]);
  const state = {
    serviceAvailable: false,
    amapConfigured: false,
    originCoordinates: null,
    selectedHospital: null,
    routePoints: null,
    liveRoutes: false
  };

  const timeFormatter = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  });
  const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long"
  });
  const queryTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  });

  function selectedRoute() {
    return routeButtons.find((button) => button.getAttribute("aria-pressed") === "true");
  }

  function calculateDeparture() {
    const appointment = new Date(appointmentInput.value);
    if (!appointmentInput.value || Number.isNaN(appointment.getTime())) {
      calculationStatus.textContent = "请输入有效的预约时间。";
      departureTime.textContent = "请选择时间";
      departureDate.textContent = "";
      return;
    }

    const route = selectedRoute();
    const routeMinutes = Number(route.dataset.minutes);
    const bufferMinutes = Number(bufferInput.value);
    const departure = new Date(appointment.getTime() - (routeMinutes + bufferMinutes) * 60_000);
    const appointmentLabel = timeFormatter.format(appointment);
    const departureLabel = timeFormatter.format(departure);
    const routeName = routeLabels.get(route.dataset.mode);

    departureTime.textContent = departureLabel;
    departureTime.dateTime = departure.toISOString().slice(0, 16);
    departureDate.textContent = dateFormatter.format(departure);
    originSummary.textContent = state.originCoordinates ? "当前位置（本次查询）" : originInput.value.trim() || "出发地";
    destinationSummary.textContent = `前往${destinationInput.value.trim() || "医院 / 院区"}`;
    formulaAppointment.textContent = appointmentLabel;
    formulaRoute.textContent = `${routeMinutes} 分钟`;
    formulaBuffer.textContent = `${bufferMinutes} 分钟`;
    formulaDeparture.textContent = departureLabel;
    bufferValue.textContent = `${bufferMinutes} 分钟`;
    formulaRouteLabel.textContent = `${routeName}路程`;
    calculationStatus.textContent = `已重新计算。${appointmentLabel}预约，${routeName}约${routeMinutes}分钟，到院缓冲${bufferMinutes}分钟，建议${dateFormatter.format(departure)} ${departureLabel}出发。`;
  }

  function updateChecklistCount() {
    const checked = checklistInputs.filter((input) => input.checked).length;
    checkCount.textContent = `${checked} / ${checklistInputs.length} 已核对`;
  }

  function formatDistance(distanceMeters) {
    return distanceMeters >= 1000
      ? `${(distanceMeters / 1000).toFixed(1)} 公里`
      : `${Math.round(distanceMeters)} 米`;
  }

  function resetRoutes(message = "当前使用固定虚构耗时。路线卡片用于演示选择和计算，不是地图导航。") {
    state.routePoints = null;
    state.liveRoutes = false;
    navigationAction.hidden = true;
    routeButtons.forEach((button) => {
      const minutes = demoRoutes.get(button.dataset.mode);
      button.dataset.minutes = String(minutes);
      button.querySelector(".route-time strong").textContent = String(minutes);
      button.querySelector(".route-copy small").textContent = "演示耗时 · 非实时";
    });
    routeSourceNote.textContent = message;
    calculateDeparture();
  }

  function updateLocationAvailability() {
    const disabled = !state.serviceAvailable || !state.amapConfigured;
    locationButton.disabled = disabled;
    nearbyButton.disabled = disabled;
    queryRoutesButton.disabled = disabled;
  }

  async function requestJson(url, body, timeoutMs = 28_000) {
    const response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(timeoutMs)
    });

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("无法读取本机服务响应");
    }
    if (!response.ok) throw new Error(result.message || "本机服务暂不可用");
    return result;
  }

  async function checkLocalService() {
    try {
      const result = await requestJson("/api/status", null, 2500);
      state.serviceAvailable = true;
      state.amapConfigured = result.amapConfigured === true;
      serviceStatus.textContent = state.amapConfigured
        ? "本机服务已连接，高德 Web 服务 Key 已配置。输入地址后可主动查询真实路线。"
        : "本机服务已连接，尚未配置高德 Key。当前完整使用演示数据，附近医院搜索不可用。";
      serviceStatus.classList.toggle("is-ready", state.amapConfigured);
      serviceStatus.classList.toggle("is-unavailable", !state.amapConfigured);
    } catch {
      state.serviceAvailable = false;
      state.amapConfigured = false;
      serviceStatus.textContent = "未连接本机高德服务。预约计划仍可离线体验，路线使用演示数据。";
      serviceStatus.classList.add("is-unavailable");
    }
    updateLocationAvailability();
  }

  function getCurrentPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("当前浏览器不支持定位，请手动输入出发地。"));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude
        }),
        (error) => {
          const message = error.code === 1
            ? "定位权限未授予。你可以继续手动输入出发地。"
            : "暂时无法获取位置。你可以继续手动输入出发地。";
          reject(new Error(message));
        },
        { enableHighAccuracy: false, maximumAge: 0, timeout: 12_000 }
      );
    });
  }

  function setBusy(button, busy, busyLabel) {
    if (busy) {
      button.dataset.originalLabel = button.textContent;
      button.textContent = busyLabel;
      button.disabled = true;
      return;
    }
    button.textContent = button.dataset.originalLabel || button.textContent;
    delete button.dataset.originalLabel;
    updateLocationAvailability();
  }

  function updateNearbyResults(hospitals, queriedAt, source) {
    nearbyResults.hidden = false;
    nearbyList.replaceChildren();
    nearbyMeta.textContent = `${source} · ${queryTimeFormatter.format(new Date(queriedAt))} · 中心点距离`;

    if (hospitals.length === 0) {
      const empty = document.createElement("p");
      empty.className = "field-note";
      empty.textContent = "本次高德查询没有返回医院候选。请手动填写医院 / 院区。";
      nearbyList.append(empty);
      return;
    }

    hospitals.forEach((hospital) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "poi-option";
      option.setAttribute("aria-pressed", "false");

      const name = document.createElement("strong");
      name.textContent = hospital.name;
      const place = document.createElement("span");
      place.textContent = [hospital.area, hospital.address].filter(Boolean).join(" · ") || "地点详情待核对";
      const distance = document.createElement("span");
      distance.className = "poi-distance";
      distance.textContent = formatDistance(hospital.distanceMeters);
      option.append(name, place, distance);

      option.addEventListener("click", () => {
        nearbyList.querySelectorAll(".poi-option").forEach((candidate) => candidate.setAttribute("aria-pressed", "false"));
        option.setAttribute("aria-pressed", "true");
        state.selectedHospital = hospital;
        destinationInput.value = hospital.name;
        resetRoutes("已选择你确认的医院候选。请点击“查询高德路线”获取路线。");
      });
      nearbyList.append(option);
    });
  }

  function currentRouteQuery() {
    return {
      origin: state.originCoordinates
        ? { type: "gps", coordinates: state.originCoordinates }
        : { type: "address", address: originInput.value.trim() },
      destination: state.selectedHospital
        ? {
            type: "poi",
            id: state.selectedHospital.id,
            name: state.selectedHospital.name,
            location: state.selectedHospital.location,
            city: state.selectedHospital.city,
            citycode: state.selectedHospital.citycode
          }
        : { type: "address", address: destinationInput.value.trim() }
    };
  }

  function updateNavigationLink() {
    if (!state.routePoints) return;
    const params = new URLSearchParams({
      from: `${state.routePoints.origin.location},${state.routePoints.origin.label || "出发地"}`,
      to: `${state.routePoints.destination.location},${state.routePoints.destination.name || "医院"}`,
      mode: navigationModes.get(selectedRoute().dataset.mode),
      callnative: "1"
    });
    navigationLink.href = `https://uri.amap.com/navigation?${params.toString()}`;
  }

  function showLiveRoutes(result) {
    const routes = new Map(result.routes.map((route) => [route.mode, route]));
    routeButtons.forEach((button) => {
      const route = routes.get(button.dataset.mode);
      if (!route) return;
      button.dataset.minutes = String(route.minutes);
      button.querySelector(".route-time strong").textContent = String(route.minutes);
      button.querySelector(".route-copy small").textContent = `高德路径规划 · ${formatDistance(route.distanceMeters)}`;
    });
    state.routePoints = result;
    state.liveRoutes = true;
    navigationAction.hidden = false;
    routeSourceNote.textContent = `${result.source} · 查询时间 ${queryTimeFormatter.format(new Date(result.queriedAt))}。耗时为路线估算，不保证实际到达时间。`;
    updateNavigationLink();
    calculateDeparture();
  }

  routeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      routeButtons.forEach((routeButton) => {
        const isSelected = routeButton === button;
        routeButton.classList.toggle("is-selected", isSelected);
        routeButton.setAttribute("aria-pressed", String(isSelected));
      });
      if (state.liveRoutes) updateNavigationLink();
      calculateDeparture();
    });
  });

  originInput.addEventListener("input", () => {
    state.originCoordinates = null;
    resetRoutes("出发地已修改。路线已切回演示数据，请重新查询高德路线。");
  });
  destinationInput.addEventListener("input", () => {
    state.selectedHospital = null;
    nearbyList.querySelectorAll(".poi-option").forEach((candidate) => candidate.setAttribute("aria-pressed", "false"));
    resetRoutes("医院 / 院区已修改。路线已切回演示数据，请重新查询高德路线。");
  });
  appointmentInput.addEventListener("input", calculateDeparture);
  bufferInput.addEventListener("input", calculateDeparture);
  checklistInputs.forEach((input) => input.addEventListener("change", updateChecklistCount));

  locationButton.addEventListener("click", async () => {
    setBusy(locationButton, true, "正在获取位置…");
    try {
      state.originCoordinates = await getCurrentPosition();
      state.selectedHospital = null;
      originInput.value = "当前位置（本次查询）";
      nearbyResults.hidden = true;
      resetRoutes("已在本页临时使用当前位置。选择医院后再查询路线。");
    } catch (error) {
      serviceStatus.textContent = error.message;
      serviceStatus.classList.add("is-unavailable");
      state.originCoordinates = null;
    } finally {
      setBusy(locationButton, false);
    }
  });

  nearbyButton.addEventListener("click", async () => {
    setBusy(nearbyButton, true, "正在搜索…");
    try {
      if (!state.originCoordinates) {
        state.originCoordinates = await getCurrentPosition();
        originInput.value = "当前位置（本次查询）";
      }
      state.selectedHospital = null;
      const result = await requestJson("/api/amap/nearby", { coordinates: state.originCoordinates });
      updateNearbyResults(result.hospitals, result.queriedAt, result.source);
      serviceStatus.textContent = "已显示高德返回的地点候选。请选择医院 / 院区后再查询路线。";
      serviceStatus.classList.add("is-ready");
      resetRoutes("附近地点候选已载入。请自行选择并确认医院 / 院区。");
    } catch (error) {
      state.originCoordinates = null;
      resetRoutes("附近医院查询未完成，当前仍使用演示路线。请手动输入出发地和医院 / 院区。");
      serviceStatus.textContent = error.message;
      serviceStatus.classList.add("is-unavailable");
      nearbyResults.hidden = true;
    } finally {
      setBusy(nearbyButton, false);
    }
  });

  queryRoutesButton.addEventListener("click", async () => {
    const demoOrigin = originInput.value.trim() === "示例市·云桥小区" && !state.originCoordinates;
    const demoDestination = destinationInput.value.trim() === "示例市中心医院（东院区）" && !state.selectedHospital;
    if (demoOrigin || demoDestination) {
      routeSourceNote.textContent = "示例地点是虚构内容。请先替换为真实出发地和医院 / 院区，再查询高德路线。";
      return;
    }

    setBusy(queryRoutesButton, true, "正在查询路线…");
    routeSourceNote.textContent = "正在向高德查询驾车、公交和步行路线…";
    try {
      const result = await requestJson("/api/amap/routes", currentRouteQuery());
      showLiveRoutes(result);
      serviceStatus.textContent = "已收到高德路线结果。请核对医院 / 院区，路线耗时仅为估算。";
      serviceStatus.classList.add("is-ready");
    } catch (error) {
      resetRoutes(`${error.message} 固定耗时已恢复并标记为演示数据。`);
      serviceStatus.textContent = "高德查询未完成。你仍可继续使用演示出发计划。";
      serviceStatus.classList.add("is-unavailable");
    } finally {
      setBusy(queryRoutesButton, false);
    }
  });

  calculateDeparture();
  updateChecklistCount();
  checkLocalService();
})();
