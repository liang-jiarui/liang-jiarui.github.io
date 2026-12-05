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
  const stamp = (year, index) => `${year}-${String(index + 1).padStart(2, "0")}`;

  function difference(current, baseline) {
    return Number.isFinite(current) && Number.isFinite(baseline) ? Number((current - baseline).toFixed(6)) : undefined;
  }

  function quantile(sorted, fraction) {
    if (!sorted.length) return undefined;
    const position = (sorted.length - 1) * fraction;
    const lower = Math.floor(position);
    return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower);
  }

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

  window.createObservationReplay = ({metrics, networks, fetchJSON, preferredMetric, onPrepare, onFrame,
    stationsInScope, scope, linkedMode, linkedSpeed, onSettings, selectPair, downloadCsv}) => {
    const byId = id => document.getElementById(id);
    const panel = byId("month-replay");
    const metricSelect = byId("replay-metric");
    const yearSelect = byId("replay-year");
    const slider = byId("replay-month");
    const play = byId("replay-play");
    const previousMonth = byId("replay-prev");
    const nextMonth = byId("replay-next");
    const speed = byId("replay-speed");
    const date = byId("replay-date");
    const status = byId("replay-status");
    const legend = byId("replay-legend");
    const changeButton = byId("replay-change");
    const missingLabel = panel.querySelector(".replay-missing");
    const region = byId("replay-region");
    const regionStats = byId("region-stats");
    const regionViews = byId("region-views");
    const regionBins = byId("region-bins");
    const regionChart = byId("region-chart");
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
    let regionMode = ["trend", "coverage", "paired"].includes(linkedMode) ? linkedMode : "distribution";
    let plotKey;
    let yearSummary;
    region.open = regionMode !== "distribution";
    if (["0.5", "1", "2"].includes(linkedSpeed)) speed.value = linkedSpeed;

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

    function regionHistogram(frame, amounts) {
      const format = frame.baselineMonth ? signed.format : number.format;
      const counts = Array(frame.scale.colors.length).fill(0);
      for (const value of amounts) counts[binIndex(frame.scale, value)] += 1;
      const peak = Math.max(1, ...counts);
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
    }

    function summarizeYear(frame, sites) {
      const key = JSON.stringify([frame.metric.id, year, frame.baselineMonth, sites.map(([code]) => code)]);
      if (yearSummary?.key === key) return yearSummary;
      const contributors = new Set();
      const series = frames.map((observations, index) => {
        const values = [];
        for (const [code] of sites) {
          const value = frame.baselineMonth ? difference(observations[code], frame.baseline?.[code]) : observations[code];
          if (!Number.isFinite(value)) continue;
          values.push(value);
          contributors.add(code);
        }
        values.sort((a, b) => a - b);
        return {date: stamp(year, index), value: quantile(values, .5), low: quantile(values, .25),
          high: quantile(values, .75), count: values.length};
      });
      yearSummary = {key, series, contributors};
      return yearSummary;
    }

    function showRegionalChart(key, variable) {
      if (plotKey === key) return;
      plotKey = key;
      window.renderObservationCharts(regionChart, variable);
      if (!variable && !regionChart.hidden) {
        const note = document.createElement("p");
        note.textContent = "No observations for this selection.";
        regionChart.append(note);
      }
    }

    function updateRegion() {
      byId("region-summary").textContent = scope.isFixed() ? "Selected area" : "In view";
      if (!region.open || panel.hidden) return;
      const frame = currentFrame;
      if (!frame) {
        regionStats.textContent = "Waiting for monthly observations…";
        regionBins.replaceChildren();
        regionChart.hidden = true;
        showRegionalChart(null, null);
        regionCsv.disabled = true;
        return;
      }
      const sites = stationsInScope(frame.metric.network);
      const visible = sites.filter(([code]) => Number.isFinite(frame.values[code]));
      const amounts = visible.map(([code]) => frame.values[code]).sort((a, b) => a - b);
      const n = amounts.length;
      const format = frame.baselineMonth ? signed.format : number.format;
      const countLabel = frame.baselineMonth ? "paired" : "reporting";
      regionStats.textContent = `${number.format(n)} / ${number.format(sites.length)} ${countLabel}${n
        ? ` · Median ${format(quantile(amounts, .5))} ${frame.metric.unit}` : ""}`;
      byId("region-paired").hidden = !frame.baselineMonth;
      if (regionMode === "paired" && !frame.baselineMonth) regionMode = "distribution";
      for (const button of regionViews.children) button.setAttribute("aria-pressed", String(button.dataset.region === regionMode));
      const isHistogram = regionMode === "distribution";
      const isPaired = regionMode === "paired";
      regionBins.hidden = !isHistogram;
      regionChart.hidden = isHistogram;
      const yearly = !isHistogram && !isPaired;
      regionCsv.disabled = !(yearly ? sites.length : n) || downloading;
      regionCsv.title = yearly ? "Download yearly area statistics as CSV" : "Download station values as CSV";
      regionCsv.setAttribute("aria-label", regionCsv.title);
      if (isHistogram) {
        regionHistogram(frame, amounts);
        showRegionalChart(null, null);
      } else if (isPaired) {
        const points = visible.map(([id, site]) => ({id, label: `${id} · ${site.name}`, x: frame.baseline[id],
          y: frame.observed[id], change: frame.values[id], color: color(frame, frame.values[id]).fill}));
        const key = JSON.stringify([frame.metric.id, frame.month, frame.baselineMonth, visible.map(([id]) => id)]);
        showRegionalChart(key, points.length ? {
          unit: frame.metric.unit,
          paired: {points, base: labelMonth(frame.baselineMonth), current: labelMonth(frame.month),
            select: id => selectPair(frame.metric.network, id)},
        } : null);
      } else {
        const {key, series} = summarizeYear(frame, sites);
        const coverage = regionMode === "coverage";
        const points = coverage ? series.map(({date, count}) => ({date, value: count})) : series;
        const note = coverage ? `${number.format(sites.length)} stations in this selection.`
          : frame.baselineMonth ? `Change from ${labelMonth(frame.baselineMonth)}. The paired stations can vary by month.`
          : "The stations reporting can vary by month.";
        showRegionalChart(`${regionMode}:${key}`, points.some(point => Number.isFinite(point.value)) ? {
          unit: coverage ? "Stations" : frame.metric.unit,
          series: points, show_series: true, series_only: true, monthly_cursor: true, period_label: "Month",
          series_title: coverage ? (frame.baselineMonth ? "Paired stations by month" : "Reporting stations by month")
            : frame.baselineMonth ? "Monthly median change" : "Monthly regional median",
          series_note: note, band_label: "25th–75th percentile", observation_label: frame.baselineMonth ? "Paired station" : "Reporting station",
          count_series: coverage, zero_line: !coverage && Boolean(frame.baselineMonth),
        } : null);
        window.setObservationChartMonth(regionChart, frame.month);
      }
    }

    region.addEventListener("toggle", () => {
      if (!region.open) {
        regionChart.hidden = true;
        showRegionalChart(null, null);
      }
      updateRegion();
      onSettings();
    });
    regionViews.addEventListener("click", event => {
      const next = event.target.closest("button")?.dataset.region;
      if (!next || next === regionMode || !currentFrame) return;
      regionMode = next;
      stop();
      updateRegion();
      onSettings();
    });

    regionCsv.addEventListener("click", async () => {
      const frame = currentFrame;
      if (!frame) return;
      const allSites = stationsInScope(frame.metric.network);
      const sites = allSites.filter(([code]) => Number.isFinite(frame.values[code]));
      const summary = ["trend", "coverage"].includes(regionMode) ? summarizeYear(frame, allSites) : null;
      const bounds = scope.bounds();
      const coordinates = [bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()];
      const prefix = scope.isFixed() ? "area" : "view";
      const url = networks.find(network => network.id === frame.metric.network).monthly_credits;
      downloading = true;
      regionCsv.disabled = true;
      regionCsv.textContent = "Preparing CSV…";
      try {
        if (!credits.has(url)) credits.set(url, fetchJSON(url));
        const {stations, sources, citations} = await credits.get(url);
        if (summary) {
          const sourceIds = new Set([...summary.contributors].map(code => stations[code][frame.metric.variable]));
          const sourceUrls = [...new Set([...sourceIds].map(id => sources[id][1]))].join(" | ");
          const sourceCredits = [...new Set([...sourceIds].map(id => sources[id][2]))].join(" | ");
          const sourceCitations = [...new Set([...summary.contributors].flatMap(code => citations[code] || []))].join(" | ");
          downloadCsv(`obshub-${prefix}-${frame.metric.id}-${frame.month.slice(0, 4)}-trend.csv`, [
            "network", "variable", "month", "baseline_month", "unit", "median", "p25", "p75", "reporting_or_paired",
            "stations_in_selection", "south", "west", "north", "east", "source_urls", "credits", "citations",
          ], summary.series.map((row, index) => [frame.metric.network, frame.metric.variable, row.date,
            frame.baselineMonth, frame.metric.unit, row.value, row.low, row.high, row.count, allSites.length,
            ...coordinates, index === 0 ? sourceUrls : "", index === 0 ? sourceCredits : "", index === 0 ? sourceCitations : ""]));
        } else {
          const rows = sites.map(([code, site]) => {
            const [program, source, credit] = sources[stations[code][frame.metric.variable]];
            return [
              code, site.name, site.lat, site.lon, program, frame.metric.variable, frame.month,
              frame.observed[code], frame.metric.unit, frame.baselineMonth, frame.baseline?.[code],
              frame.baselineMonth ? frame.values[code] : "", source, credit, citations[code]?.join(" | "),
            ];
          });
          downloadCsv(`obshub-${prefix}-${frame.metric.id}-${frame.month}.csv`, [
            "station_id", "station_name", "lat", "lon", "network", "variable", "month", "value", "unit",
            "baseline_month", "baseline_value", "change", "source_url", "credit", "citations",
          ], rows);
        }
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
      const month = stamp(year, index);
      const observed = frames[index];
      const values = baselineMonth ? Object.fromEntries(Object.entries(observed)
        .filter(([code]) => Number.isFinite(baseline?.[code]))
        .map(([code, value]) => [code, difference(value, baseline[code])])) : observed;
      const label = labelMonth(month);
      date.textContent = label;
      slider.setAttribute("aria-valuetext", baselineMonth ? `${label}, compared with ${labelMonth(baselineMonth)}` : label);
      status.textContent = baselineMonth
        ? `${number.format(Object.keys(values).length)} paired · vs ${labelMonth(baselineMonth)} · ${metric.unit}`
        : `${number.format(Object.keys(values).length)} reporting · ${metric.unit}`;
      changeButton.disabled = !baselineMonth && !Object.keys(observed).length;
      previousMonth.disabled = index === 0;
      nextMonth.disabled = index === 11;
      currentFrame = {metric, month, values, observed, baselineMonth, baseline, scale: scale(metric, Boolean(baselineMonth))};
      if (regionMode === "paired" && !baselineMonth) regionMode = "distribution";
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
      slider.disabled = play.disabled = previousMonth.disabled = nextMonth.disabled = changeButton.disabled = true;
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
      regionChart.hidden = true;
      showRegionalChart(null, null);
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
    function start() {
      if (Number(slider.value) === 11) {
        slider.value = String(Math.max(0, frames.findIndex(values => Object.keys(values).length)));
        schedulePaint();
      }
      play.textContent = "Pause";
      timer = setInterval(() => {
        slider.value = String(Number(slider.value) + 1);
        schedulePaint();
        if (Number(slider.value) === 11) stop();
      }, 900 / Number(speed.value));
    }
    play.addEventListener("click", () => {
      if (timer === undefined) start();
      else stop();
    });
    for (const [button, delta] of [[previousMonth, -1], [nextMonth, 1]]) button.addEventListener("click", () => {
      stop();
      slider.value = String(Number(slider.value) + delta);
      paint();
    });
    speed.addEventListener("change", () => {
      if (timer !== undefined) {
        stop();
        start();
      }
      onSettings();
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });

    return {open, close, pause: stop, updateRegion, labelMonth, color, format: number.format, signed: signed.format,
      settings: () => ({region: region.open && regionMode !== "distribution" ? regionMode : "", speed: speed.value}),
      current: () => panel.hidden ? undefined : metric};
  };
})();
