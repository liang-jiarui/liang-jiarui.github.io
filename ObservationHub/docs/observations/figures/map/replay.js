(() => {
  "use strict";

  const palette = ["#fff2b1", "#fbd280", "#f4a453", "#e87445", "#be4144", "#802949"];
  const missing = "#899c99";
  const number = new Intl.NumberFormat("en", {maximumFractionDigits: 3});
  const monthText = new Intl.DateTimeFormat("en", {month: "short", year: "numeric", timeZone: "UTC"});
  const labelMonth = month => monthText.format(new Date(`${month}-01T00:00:00Z`));

  function color(metric, value) {
    if (!Number.isFinite(value)) return {fill: missing, ink: "#172f2c"};
    const index = metric.breaks.findIndex(limit => value < limit);
    const slot = index < 0 ? palette.length - 1 : index;
    return {fill: palette[slot], ink: slot < 4 ? "#352319" : "#fff"};
  }

  window.createObservationReplay = ({metrics, networks, fetchJSON, preferredMetric, onPrepare, onFrame}) => {
    const byId = id => document.getElementById(id);
    const panel = byId("month-replay");
    const metricSelect = byId("replay-metric");
    const yearSelect = byId("replay-year");
    const slider = byId("replay-month");
    const play = byId("replay-play");
    const date = byId("replay-date");
    const status = byId("replay-status");
    const legend = byId("replay-legend");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "monthly-toggle";
    button.textContent = "Monthly map";
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-controls", panel.id);
    byId("network-switch").append(button);

    for (const network of networks) {
      const choices = metrics.filter(metric => metric.network === network.id);
      if (!choices.length) continue;
      const group = document.createElement("optgroup");
      group.label = network.label;
      group.append(...choices.map(metric => new Option(metric.label, metric.id)));
      metricSelect.append(group);
    }

    const files = new Map();
    let metric;
    let year;
    let frames;
    let revision = 0;
    let timer;
    let renderRequest;

    function stop() {
      clearInterval(timer);
      timer = undefined;
      play.textContent = "Play";
    }

    function renderLegend() {
      const bounds = metric.breaks;
      legend.replaceChildren(...palette.map((fill, i) => {
        const swatch = document.createElement("span");
        swatch.style.setProperty("--bin", fill);
        swatch.textContent = i === 0 ? `<${number.format(bounds[0])}`
          : i === bounds.length ? `≥${number.format(bounds[i - 1])}`
          : `${number.format(bounds[i - 1])}–${number.format(bounds[i])}`;
        return swatch;
      }));
    }

    function paint() {
      renderRequest = undefined;
      if (!frames || panel.hidden) return;
      const index = Number(slider.value);
      const month = `${year}-${String(index + 1).padStart(2, "0")}`;
      const values = frames[index];
      const label = labelMonth(month);
      date.textContent = label;
      slider.setAttribute("aria-valuetext", label);
      status.textContent = `${number.format(Object.keys(values).length)} reporting · ${metric.unit}`;
      onFrame({metric, month, values});
    }

    function schedulePaint() {
      if (renderRequest === undefined) renderRequest = requestAnimationFrame(paint);
    }

    async function load(next, targetYear, targetMonth, keepStation = false) {
      const request = ++revision;
      const previous = metric;
      metric = next;
      frames = undefined;
      stop();
      onFrame(null);
      slider.disabled = play.disabled = true;
      date.textContent = "";
      slider.removeAttribute("aria-valuetext");
      metricSelect.value = metric.id;
      const years = Object.keys(metric.years).sort((a, b) => Number(b) - Number(a));
      year = years.includes(targetYear) ? targetYear : years[0];
      yearSelect.replaceChildren(...years.map(value => new Option(value, value, false, value === year)));
      yearSelect.hidden = years.length === 1;
      status.textContent = "Loading monthly observations…";
      renderLegend();
      const url = metric.years[year];
      try {
        if (!files.has(url)) files.set(url, fetchJSON(url).catch(error => {
          files.delete(url);
          throw error;
        }));
        const [data, ready] = await Promise.all([files.get(url), onPrepare(metric, previous, keepStation)]);
        if (request !== revision) return;
        if (!ready) throw new Error("Station network unavailable");
        frames = data;
        const first = frames.findIndex(values => Object.keys(values).length);
        slider.value = String(Number.isInteger(targetMonth) && targetMonth >= 0 && targetMonth < 12
          ? targetMonth : Math.max(0, first));
        slider.disabled = play.disabled = false;
        paint();
      } catch (error) {
        if (request !== revision) return;
        status.textContent = "Monthly observations unavailable. Reopen the monthly map to retry.";
      }
    }

    function open(id, month, keepStation = false) {
      const requested = metrics.find(item => item.id === id);
      const next = requested || metric || metrics.find(item => item.id === preferredMetric()) || metrics[0];
      if (!next) return;
      const validMonth = /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month || "");
      const same = next === metric;
      const nextYear = validMonth ? month.slice(0, 4) : same ? year : undefined;
      const nextMonth = validMonth ? Number(month.slice(5)) - 1 : same ? Number(slider.value) : undefined;
      panel.hidden = false;
      button.setAttribute("aria-pressed", "true");
      load(next, nextYear, nextMonth, keepStation);
    }

    function close() {
      revision += 1;
      stop();
      panel.hidden = true;
      button.setAttribute("aria-pressed", "false");
      onFrame(null);
    }

    button.addEventListener("click", () => { if (panel.hidden) open(); else close(); });
    metricSelect.addEventListener("change", () => {
      const next = metrics.find(item => item.id === metricSelect.value);
      load(next, year, Number(slider.value));
    });
    yearSelect.addEventListener("change", () => load(metric, yearSelect.value, Number(slider.value)));
    slider.addEventListener("input", () => { stop(); schedulePaint(); });
    play.addEventListener("click", () => {
      if (timer !== undefined) {
        stop();
        return;
      }
      if (Number(slider.value) === 11) {
        slider.value = String(Math.max(0, frames.findIndex(values => Object.keys(values).length)));
        schedulePaint();
      }
      play.textContent = "Pause";
      timer = setInterval(() => {
        slider.value = String(Number(slider.value) + 1);
        schedulePaint();
        if (Number(slider.value) === 11) stop();
      }, 900);
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });

    return {open, close, pause: stop, labelMonth, color, format: number.format,
      current: () => panel.hidden ? undefined : metric};
  };
})();
