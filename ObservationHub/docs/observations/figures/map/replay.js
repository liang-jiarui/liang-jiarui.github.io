(() => {
  "use strict";

  const palette = ["#fff2b1", "#fbd280", "#f4a453", "#e87445", "#be4144", "#802949"];
  const changePalette = ["#1b5084", "#3c82ad", "#a4cdea", "#ecebe3", "#f4bf7a", "#d66a43", "#8e2c3f"];
  const missing = "#899c99";
  const number = new Intl.NumberFormat("en", {maximumFractionDigits: 3});
  const signed = new Intl.NumberFormat("en", {maximumFractionDigits: 3, signDisplay: "exceptZero"});
  const monthText = new Intl.DateTimeFormat("en", {month: "short", year: "numeric", timeZone: "UTC"});
  const labelMonth = month => monthText.format(new Date(`${month}-01T00:00:00Z`));
  const validMonth = month => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month || "");
  const monthIndex = month => Number(month.slice(5)) - 1;

  function scale(metric, change) {
    if (!change) return {breaks: metric.breaks, colors: palette};
    const negative = metric.change_breaks.map(value => -value).reverse();
    return {breaks: [...negative, ...metric.change_breaks], colors: changePalette};
  }

  function binIndex({breaks}, value) {
    const index = breaks.findIndex(limit => value < limit);
    return index < 0 ? breaks.length : index;
  }

  function color(frame, value) {
    if (!Number.isFinite(value)) return {fill: missing, ink: "#172f2c"};
    const slot = binIndex(frame.scale, value);
    const light = frame.baselineMonth ? slot >= 2 && slot <= 4 : slot < 4;
    return {fill: frame.scale.colors[slot], ink: light ? "#352319" : "#fff"};
  }

  function rangeLabel(bounds, index, format) {
    if (index === 0) return `<${format(bounds[0])}`;
    if (index === bounds.length) return `≥${format(bounds[index - 1])}`;
    return `${format(bounds[index - 1])}…${format(bounds[index])}`;
  }

  function appendRange(element, bounds, index, format) {
    const full = document.createElement("span");
    const compact = document.createElement("span");
    full.textContent = rangeLabel(bounds, index, format);
    compact.textContent = index === 0 ? `<${format(bounds[0])}` : `≥${format(bounds[index - 1])}`;
    compact.className = "range-compact";
    element.title = full.textContent;
    element.append(full, compact);
  }

  window.createObservationReplay = ({metrics, networks, fetchJSON, preferredMetric, onPrepare, onFrame, inView, downloadCsv}) => {
    const byId = id => document.getElementById(id);
    const panel = byId("month-replay");
    const metricSelect = byId("replay-metric");
    const yearSelect = byId("replay-year");
    const slider = byId("replay-month");
    const play = byId("replay-play");
    const date = byId("replay-date");
    const status = byId("replay-status");
    const legend = byId("replay-legend");
    const changeButton = byId("replay-change");
    const missingLabel = panel.querySelector(".replay-missing");
    const region = byId("replay-region");
    const regionStats = byId("region-stats");
    const regionBins = byId("region-bins");
    const regionCsv = byId("region-csv");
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
    const credits = new Map();
    let metric;
    let year;
    let frames;
    let baselineMonth;
    let baseline;
    let currentFrame;
    let revision = 0;
    let timer;
    let renderRequest;
    let downloading = false;

    function stop() {
      clearInterval(timer);
      timer = undefined;
      play.textContent = "Play";
    }

    function renderLegend() {
      const diff = Boolean(baselineMonth);
      const {breaks, colors} = scale(metric, diff);
      panel.toggleAttribute("data-change", diff);
      changeButton.textContent = diff ? "Clear change" : "Compare months";
      changeButton.title = diff ? "Clear the baseline and show monthly values" : "Use the displayed month as a comparison baseline";
      changeButton.setAttribute("aria-pressed", String(diff));
      missingLabel.textContent = diff ? "Unpaired" : "Missing";
      legend.replaceChildren(...colors.map((fill, i) => {
        const swatch = document.createElement("span");
        swatch.style.setProperty("--bin", fill);
        appendRange(swatch, breaks, i, diff ? signed.format : number.format);
        return swatch;
      }));
    }

    function updateRegion() {
      if (!region.open) return;
      const frame = currentFrame;
      if (!frame) {
        regionStats.textContent = "Waiting for monthly observations…";
        regionBins.replaceChildren();
        regionCsv.disabled = true;
        return;
      }
      const sites = inView(frame.metric.network);
      const visible = sites.filter(([code]) => Number.isFinite(frame.values[code]));
      const amounts = visible.map(([code]) => frame.values[code]).sort((a, b) => a - b);
      const n = amounts.length;
      const median = (amounts[Math.floor((n - 1) / 2)] + amounts[Math.floor(n / 2)]) / 2;
      const format = frame.baselineMonth ? signed.format : number.format;
      const counts = Array(frame.scale.colors.length).fill(0);
      for (const value of amounts) counts[binIndex(frame.scale, value)] += 1;
      const peak = Math.max(1, ...counts);
      const countLabel = frame.baselineMonth ? "paired" : "reporting";
      regionStats.textContent = `${number.format(n)} / ${number.format(sites.length)} ${countLabel}${n
        ? ` · Median ${format(median)} ${frame.metric.unit}` : ""}`;
      regionBins.replaceChildren(...counts.map((count, i) => {
        const item = document.createElement("li");
        item.title = `${rangeLabel(frame.scale.breaks, i, format)}: ${count} stations`;
        const amount = document.createElement("span");
        amount.textContent = number.format(count);
        const bar = document.createElement("span");
        bar.className = "region-bar";
        bar.style.setProperty("--bin-height", `${count / peak * 100}%`);
        bar.style.setProperty("--bin", frame.scale.colors[i]);
        const range = document.createElement("span");
        range.className = "region-range";
        appendRange(range, frame.scale.breaks, i, format);
        item.append(amount, bar, range);
        return item;
      }));
      regionCsv.disabled = !n || downloading;
    }

    region.addEventListener("toggle", updateRegion);
    regionCsv.addEventListener("click", async () => {
      const frame = currentFrame;
      if (!frame) return;
      const sites = inView(frame.metric.network).filter(([code]) => Number.isFinite(frame.values[code]));
      const url = networks.find(network => network.id === frame.metric.network).monthly_credits;
      downloading = true;
      regionCsv.disabled = true;
      regionCsv.textContent = "Preparing CSV…";
      try {
        if (!credits.has(url)) credits.set(url, fetchJSON(url));
        const {stations, sources, citations} = await credits.get(url);
        const rows = sites.map(([code, site]) => {
          const [program, source, credit] = sources[stations[code][frame.metric.variable]];
          return [
            code, site.name, site.lat, site.lon, program, frame.metric.variable, frame.month,
            frame.observed[code], frame.metric.unit, frame.baselineMonth, frame.baseline?.[code],
            frame.baselineMonth ? frame.values[code] : "", source, credit, citations[code]?.join(" | "),
          ];
        });
        downloadCsv(`obshub-view-${frame.metric.id}-${frame.month}.csv`, [
          "station_id", "station_name", "lat", "lon", "network", "variable", "month", "value", "unit",
          "baseline_month", "baseline_value", "change", "source_url", "credit", "citations",
        ], rows);
        regionCsv.textContent = "CSV";
      } catch (error) {
        credits.delete(url);
        regionCsv.textContent = "CSV unavailable · Retry";
      } finally {
        downloading = false;
        updateRegion();
      }
    });

    function paint() {
      renderRequest = undefined;
      if (!frames || panel.hidden) return;
      const index = Number(slider.value);
      const month = `${year}-${String(index + 1).padStart(2, "0")}`;
      const observed = frames[index];
      const values = baselineMonth ? Object.fromEntries(Object.entries(observed)
        .filter(([code]) => Number.isFinite(baseline?.[code]))
        .map(([code, value]) => [code, Number((value - baseline[code]).toFixed(6))])) : observed;
      const label = labelMonth(month);
      date.textContent = label;
      slider.setAttribute("aria-valuetext", baselineMonth ? `${label}, compared with ${labelMonth(baselineMonth)}` : label);
      status.textContent = baselineMonth
        ? `${number.format(Object.keys(values).length)} paired · vs ${labelMonth(baselineMonth)} · ${metric.unit}`
        : `${number.format(Object.keys(values).length)} reporting · ${metric.unit}`;
      changeButton.disabled = !baselineMonth && !Object.keys(observed).length;
      currentFrame = {metric, month, values, observed, baselineMonth, baseline, scale: scale(metric, Boolean(baselineMonth))};
      onFrame(currentFrame);
      updateRegion();
    }

    function schedulePaint() {
      if (renderRequest === undefined) renderRequest = requestAnimationFrame(paint);
    }

    function fetchYear(targetYear) {
      const url = metric.years[targetYear];
      if (!files.has(url)) files.set(url, fetchJSON(url).catch(error => {
        files.delete(url);
        throw error;
      }));
      return files.get(url);
    }

    async function load(next, targetYear, targetMonth, keepStation = false) {
      const request = ++revision;
      const previous = metric;
      metric = next;
      frames = undefined;
      currentFrame = undefined;
      if (baselineMonth && !Object.hasOwn(metric.years, baselineMonth.slice(0, 4))) baselineMonth = undefined;
      baseline = undefined;
      stop();
      onFrame(null);
      slider.disabled = play.disabled = changeButton.disabled = true;
      date.textContent = "";
      slider.removeAttribute("aria-valuetext");
      metricSelect.value = metric.id;
      const years = Object.keys(metric.years).sort((a, b) => Number(b) - Number(a));
      year = years.includes(targetYear) ? targetYear : years[0];
      yearSelect.replaceChildren(...years.map(value => new Option(value, value, false, value === year)));
      yearSelect.hidden = years.length === 1;
      status.textContent = "Loading monthly observations…";
      renderLegend();
      updateRegion();
      try {
        const pinned = baselineMonth;
        const [data, ready, comparison] = await Promise.all([
          fetchYear(year), onPrepare(metric, previous, keepStation), pinned && fetchYear(pinned.slice(0, 4)),
        ]);
        if (request !== revision) return;
        if (!ready) throw new Error("Station network unavailable");
        frames = data;
        baseline = pinned ? comparison[monthIndex(pinned)] : undefined;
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

    function open(id, month, keepStation = false, linkedBaseline) {
      const requested = metrics.find(item => item.id === id);
      const next = requested || metric || metrics.find(item => item.id === preferredMetric()) || metrics[0];
      if (!next) return;
      const same = next === metric;
      const nextYear = validMonth(month) ? month.slice(0, 4) : same ? year : undefined;
      const nextMonth = validMonth(month) ? monthIndex(month) : same ? Number(slider.value) : undefined;
      if (validMonth(linkedBaseline)) baselineMonth = linkedBaseline;
      panel.hidden = false;
      button.setAttribute("aria-pressed", "true");
      load(next, nextYear, nextMonth, keepStation);
    }

    function close() {
      revision += 1;
      stop();
      panel.hidden = true;
      button.setAttribute("aria-pressed", "false");
      currentFrame = undefined;
      onFrame(null);
    }

    button.addEventListener("click", () => { if (panel.hidden) open(); else close(); });
    metricSelect.addEventListener("change", () => {
      const next = metrics.find(item => item.id === metricSelect.value);
      load(next, year, Number(slider.value));
    });
    yearSelect.addEventListener("change", () => load(metric, yearSelect.value, Number(slider.value)));
    changeButton.addEventListener("click", () => {
      if (!currentFrame) return;
      stop();
      const pin = !baselineMonth;
      baselineMonth = pin ? currentFrame.month : undefined;
      baseline = pin ? currentFrame.observed : undefined;
      renderLegend();
      paint();
    });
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

    return {open, close, pause: stop, updateRegion, labelMonth, color, format: number.format, signed: signed.format,
      current: () => panel.hidden ? undefined : metric};
  };
})();
