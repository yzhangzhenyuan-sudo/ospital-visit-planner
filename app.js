(() => {
  const appointmentInput = document.querySelector("#appointment");
  const originInput = document.querySelector("#origin");
  const routeButtons = [...document.querySelectorAll(".route-card")];
  const bufferInput = document.querySelector("#buffer");
  const checklistInputs = [...document.querySelectorAll(".check-row input")];

  const departureTime = document.querySelector("#departure-time");
  const departureDate = document.querySelector("#departure-date");
  const originSummary = document.querySelector("#origin-summary");
  const formulaAppointment = document.querySelector("#formula-appointment");
  const formulaRouteLabel = document.querySelector("#formula-route-label");
  const formulaRoute = document.querySelector("#formula-route");
  const formulaBuffer = document.querySelector("#formula-buffer");
  const formulaDeparture = document.querySelector("#formula-departure");
  const bufferValue = document.querySelector("#buffer-value");
  const checkCount = document.querySelector("#check-count");
  const calculationStatus = document.querySelector("#calculation-status");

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
    const routeName = route.querySelector(".route-copy strong").textContent;

    departureTime.textContent = departureLabel;
    departureTime.dateTime = departure.toISOString().slice(0, 16);
    departureDate.textContent = dateFormatter.format(departure);
    originSummary.textContent = originInput.value.trim() || "出发地";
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

  routeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      routeButtons.forEach((routeButton) => {
        const isSelected = routeButton === button;
        routeButton.classList.toggle("is-selected", isSelected);
        routeButton.setAttribute("aria-pressed", String(isSelected));
      });
      calculateDeparture();
    });
  });

  appointmentInput.addEventListener("input", calculateDeparture);
  originInput.addEventListener("input", calculateDeparture);
  bufferInput.addEventListener("input", calculateDeparture);
  checklistInputs.forEach((input) => input.addEventListener("change", updateChecklistCount));

  calculateDeparture();
  updateChecklistCount();
})();
