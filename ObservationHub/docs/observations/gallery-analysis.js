(() => {
  "use strict";

  const ink = "#385149";
  const accent = "#0f6b54";
  const referenceAccent = "#a75d28";
  const monthAccent = "#246987";
  const line = "#d5e0d6";
  const band = "#0f6b5427";
  const palette = [[228, 208, 143], [82, 157, 128], [14, 84, 76]];
  const number = new Intl.NumberFormat("en", {maximumSignificantDigits: 5});
  const tickNumber = new Intl.NumberFormat("en", {maximumSignificantDigits: 4});
  const monthName = new Intl.DateTimeFormat("en", {month: "short", timeZone: "UTC"});
  const dayName = new Intl.DateTimeFormat("en", {month: "short", day: "numeric", timeZone: "UTC"});
  const active = new WeakMap();
  const hour = 3600000;
  const day = 24 * hour;
  const resolutions = ["hour", "day", "month", "year", "decade"];
  const periodNames = {hour: "Hour", day: "Day", month: "Month", year: "Year", decade: "Decade"};
  const periodLengths = {hour, day, month: 31 * day, year: 366 * day, decade: 3660 * day};

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function format(value, unit = "") {
    return Number.isFinite(value) ? number.format(value) + (unit ? " " + unit : "") : "—";
  }

  function countLabel(variable) {
    return variable.observation_label ? `${variable.observation_label} count` : "Record count";
  }

  function extent(values, minimumSpread) {
    let low = Infinity;
    let high = -Infinity;
    for (const value of values) {
      if (!Number.isFinite(value)) continue;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    if (low === high) {
      const spread = minimumSpread || Math.abs(low) * .02 || 1;
      return [low - spread / 2, high + spread / 2];
    }
    return [low, high];
  }

  function ticks([min, max], count, {extend = false, minimumStep = 0} = {}) {
    const approximate = Math.max(minimumStep, (max - min) / count);
    const magnitude = 10 ** Math.floor(Math.log10(approximate));
    const factor = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= approximate);
    const step = factor * magnitude;
    const first = (extend ? Math.floor : Math.ceil)(min / step);
    const last = (extend ? Math.ceil : Math.floor)(max / step);
    return Array.from({length: last - first + 1}, (_, index) => (first + index) * step);
  }

  function scale([a, b], [start, end]) {
    return value => start + ((value - a) / (b - a)) * (end - start);
  }

  function drawAxes(ctx, width, height, {xValues, yValues, xDomain, yDomain, xLabel, yLabel,
    geographic = false, xText = value => tickNumber.format(value), yText = value => tickNumber.format(value)}) {
    ctx.font = "12px system-ui, sans-serif";
    let left = Math.max(37, ...yValues.map(value => ctx.measureText(yText(value)).width + 12));
    let right = width - 15;
    let top = yLabel ? 27 : 13;
    let bottom = height - (xLabel ? 45 : 28);
    if (geographic) {
      const midLatitude = (yDomain[0] + yDomain[1]) / 2 * Math.PI / 180;
      const aspect = (xDomain[1] - xDomain[0]) * Math.cos(midLatitude) / (yDomain[1] - yDomain[0]);
      const plotWidth = Math.min(right - left, (bottom - top) * aspect);
      const plotHeight = plotWidth / aspect;
      left += (right - left - plotWidth) / 2;
      top += (bottom - top - plotHeight) / 2;
      right = left + plotWidth;
      bottom = top + plotHeight;
    }
    const x = scale(xDomain, [left, right]);
    const y = scale(yDomain, [bottom, top]);

    ctx.strokeStyle = line;
    ctx.fillStyle = ink;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    let previousY = Infinity;
    for (const value of yValues) {
      const at = y(value);
      if (previousY - at < 15) continue;
      previousY = at;
      ctx.beginPath();
      ctx.moveTo(left, at);
      ctx.lineTo(right, at);
      ctx.stroke();
      ctx.fillText(yText(value), left - 7, at);
    }
    ctx.textBaseline = "top";
    let previousRight = -Infinity;
    for (const value of xValues) {
      const at = x(value);
      const label = xText(value);
      const halfLabel = ctx.measureText(label).width / 2;
      const center = Math.max(halfLabel + 1, Math.min(width - halfLabel - 1, at));
      if (center - halfLabel < previousRight + 4) continue;
      previousRight = center + halfLabel;
      ctx.beginPath();
      ctx.moveTo(at, top);
      ctx.lineTo(at, bottom + 4);
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillText(label, center, bottom + 8);
    }
    if (xLabel) ctx.fillText(xLabel, (left + right) / 2, bottom + 28);
    if (yLabel) {
      ctx.textAlign = "left";
      ctx.fillText(yLabel, left, 3);
    }
    return {x, y, left, right, top, bottom};
  }

  function dataTable(headers, rows) {
    const table = element("table");
    const head = element("thead");
    const headings = element("tr");
    for (const label of headers) {
      const cell = element("th", label);
      cell.scope = "col";
      headings.append(cell);
    }
    head.append(headings);
    const body = element("tbody");
    for (const row of rows) {
      const tr = element("tr");
      for (const value of row) tr.append(element("td", value));
      body.append(tr);
    }
    table.append(head, body);
    return table;
  }

  function chart(config) {
    const figure = element("figure", null, "analysis-chart" + (config.wide ? " chart-wide" : ""));
    const stage = element("div", null, "chart-stage");
    const canvas = element("canvas", null, "chart-canvas");
    const tooltip = element("div", null, "chart-tooltip");
    stage.style.position = "relative";
    canvas.style.cssText = "display:block;width:100%;height:var(--chart-height, 16rem)";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `${config.title}. Numerical values follow in the data table.`);
    tooltip.style.cssText = "position:absolute;pointer-events:none;z-index:1";
    tooltip.setAttribute("aria-hidden", "true");
    tooltip.hidden = true;
    stage.append(canvas, tooltip);
    const monthPicker = config.months ? element("div", null, "chart-month-picker") : null;
    if (monthPicker) {
      monthPicker.setAttribute("role", "group");
      monthPicker.setAttribute("aria-label", "Select a month on the map");
      monthPicker.style.gridTemplateColumns = `repeat(${config.months.length}, minmax(0, 1fr))`;
      for (const {id, name} of config.months) {
        const button = element("button", name);
        button.type = "button";
        button.dataset.month = id;
        button.setAttribute("aria-label", `Show ${name} ${id.slice(0, 4)} on the map`);
        button.setAttribute("aria-pressed", "false");
        button.addEventListener("click", () => config.select(id));
        monthPicker.append(button);
      }
      stage.append(monthPicker);
    }
    figure.append(element("h4", config.title), stage);
    if (config.legend) figure.append(config.legend);
    if (config.note) figure.append(element("p", config.note, "chart-note"));
    const details = element("details", null, "chart-data");
    const summary = element("summary", "View chart data");
    summary.setAttribute("aria-label", `View chart data for ${config.title}`);
    details.append(summary);
    details.addEventListener("toggle", () => {
      if (!details.open || details.children.length > 1) return;
      const wrap = element("div", null, "chart-tablewrap");
      wrap.style.overflow = "auto";
      wrap.append(dataTable(config.headers, typeof config.rows === "function" ? config.rows() : config.rows));
      details.append(wrap);
    });
    figure.append(details);
    const saver = window.observationChartSaver?.attach(figure, config.title);

    let drawing;
    let selectedMonth;
    let baselineMonth;
    function paint() {
      const {width, height} = canvas.getBoundingClientRect();
      if (width < 100 || height < 100) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(ratio, ratio);
      drawing = config.draw(ctx, width, height, selectedMonth, baselineMonth);
      if (monthPicker) {
        const {left, right, bottom} = drawing.frame;
        monthPicker.style.left = `${left}px`;
        monthPicker.style.right = `${width - right}px`;
        monthPicker.style.top = `${bottom + 5}px`;
        for (const button of monthPicker.children) {
          button.setAttribute("aria-pressed", String(button.dataset.month === selectedMonth));
        }
      }
      tooltip.hidden = true;
    }

    function showTooltip(event) {
      if (!drawing) return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const {frame, marks} = drawing;
      let closest;
      let distance = Infinity;
      if (x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom) {
        for (const mark of marks) {
          const gap = mark.span != null
            ? Math.abs(mark.x - x)
            : Math.hypot(mark.x - x, mark.y - y);
          if (gap <= (mark.span ?? 12) && gap < distance) {
            closest = mark;
            distance = gap;
          }
        }
      }
      tooltip.hidden = !closest;
      if (!closest) return;
      tooltip.replaceChildren(...closest.text.map((text, index) => element(index ? "div" : "strong", text)));
      const left = Math.max(0, Math.min(rect.width - tooltip.offsetWidth, x + 12));
      const top = y > tooltip.offsetHeight + 8 ? y - tooltip.offsetHeight - 8 : y + 12;
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
      return closest;
    }

    canvas.addEventListener("pointermove", showTooltip);
    canvas.addEventListener("pointerdown", showTooltip);
    canvas.addEventListener("pointerleave", () => { tooltip.hidden = true; });
    if (config.select) {
      canvas.style.cursor = "crosshair";
      canvas.addEventListener("click", event => {
        const mark = showTooltip(event);
        if (mark) config.select(mark.id);
      });
    }
    return {figure, saver, setMonth(month, baseline) {
      if (!config.monthlyCursor || (selectedMonth === month && baselineMonth === baseline)) return;
      selectedMonth = month;
      baselineMonth = baseline;
      paint();
    }, mount() {
      paint();
      if (typeof ResizeObserver === "function") {
        const observer = new ResizeObserver(paint);
        observer.observe(stage);
        return () => observer.disconnect();
      }
      window.addEventListener("resize", paint);
      return () => window.removeEventListener("resize", paint);
    }};
  }

  function seriesData(values) {
    return (values || [])
      .map(row => {
        const utc = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(row.date) ? row.date + "Z" : row.date;
        return {...row, time: Date.parse(utc)};
      })
      .filter(row => Number.isFinite(row.time))
      .sort((a, b) => a.time - b.time);
  }

  function nativeResolution(rows, label = "") {
    if (/\bdecad(e|al)\b/i.test(label)) return "decade";
    if (/\b(year|annual|yearly)\b/i.test(label)) return "year";
    if (/\bmonth(ly)?\b/i.test(label)) return "month";
    if (/\bhour(ly)?\b/i.test(label)) return "hour";
    if (/^date\b|\bday\b|\bdaily\b/i.test(label)) return "day";
    if (rows.every(row => /^\d{4}$/.test(row.date))) return "year";
    if (rows.every(row => /^\d{4}-\d{2}$/.test(row.date))) return "month";
    if (rows.some((row, i) => i && row.time > rows[i - 1].time && row.time - rows[i - 1].time < day)) return "hour";
    if (rows.some(row => /[T ]\d{2}:/.test(row.date))) return "hour";
    return "day";
  }

  function bucket(time, resolution) {
    const date = new Date(time);
    if (resolution === "hour") {
      date.setUTCMinutes(0, 0, 0);
    } else {
      date.setUTCHours(0, 0, 0, 0);
      if (resolution !== "day") date.setUTCDate(1);
      if (resolution === "year" || resolution === "decade") date.setUTCMonth(0);
      if (resolution === "decade") date.setUTCFullYear(Math.floor(date.getUTCFullYear() / 10) * 10);
    }
    return date;
  }

  function periodDate(date, resolution) {
    const iso = date.toISOString();
    if (resolution === "hour") return iso.slice(0, 13) + ":00Z";
    return iso.slice(0, {day: 10, month: 7, year: 4, decade: 4}[resolution]);
  }

  function selectTimeline(rows, selection, native) {
    const {from, through, resolution} = selection;
    if (resolution && resolutions.indexOf(resolution) < resolutions.indexOf(native)) return [];
    const selected = rows.filter(row => row.time >= from && row.time < through);
    if (!resolution) return selected;
    const groups = new Map();
    for (const row of selected) {
      if (!Number.isFinite(row.value)) continue;
      const anchor = bucket(row.time, resolution);
      const key = `${+anchor}/${Boolean(row.reference)}`;
      if (!groups.has(key)) groups.set(key, {
        date: periodDate(anchor, resolution), time: +anchor, reference: row.reference, total: 0, count: 0,
      });
      const group = groups.get(key);
      group.total += row.value;
      group.count++;
    }
    return [...groups.values()].map(({total, count, ...group}) => ({
      ...group, value: total / count, count,
    }));
  }

  function timeFilterDisclosure(fields, filters, status) {
    const panel = element("details", null, "chart-time-controls chart-wide");
    const summary = element("summary", fields.length ? "Filter time series (UTC)" : "Chart filters");
    const body = element("div", null, "chart-time-body");
    const form = element("div", null, "chart-time-fields");
    for (const {label, value, options, change} of filters) {
      const select = element("select");
      select.dataset.chartFilter = label;
      select.append(...options);
      select.value = value;
      select.addEventListener("change", () => change(select.value, select));
      fields.push([label, select]);
    }
    for (const [label, input] of fields) {
      const wrapper = element("label", label);
      wrapper.append(input);
      form.append(wrapper);
    }
    body.append(form);
    if (status) body.append(status);
    panel.append(summary, body);
    let preview = false;
    let closeTimer;
    panel.addEventListener("pointerenter", event => {
      if (event.pointerType !== "mouse" || event.buttons) return;
      clearTimeout(closeTimer);
      if (panel.open) return;
      preview = true;
      panel.open = true;
    });
    function closePreview() {
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (preview && !panel.matches(":hover") && !panel.contains(document.activeElement)) panel.open = false;
      }, 160);
    }
    panel.addEventListener("pointerleave", closePreview);
    panel.addEventListener("focusout", closePreview);
    summary.addEventListener("click", event => {
      clearTimeout(closeTimer);
      if (preview && panel.open) event.preventDefault();
      preview = false;
    });
    panel.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !panel.open) return;
      event.preventDefault();
      event.stopPropagation();
      preview = false;
      panel.open = false;
      summary.focus({preventScroll: true});
    });
    return panel;
  }

  function timelineControls(descriptors, update, filters) {
    const available = descriptors.filter(({rows}) => rows.length);
    function bounds(resolution) {
      const limit = resolution ? resolutions.indexOf(resolution) : resolutions.length;
      const selected = available.filter(({native}) => resolutions.indexOf(native) <= limit);
      return [Math.min(...selected.map(({rows}) => rows[0].time)), Math.max(...selected.map(({rows}) => rows.at(-1).time))];
    }
    const [earliest, latest] = bounds();
    if (!(earliest < latest)) return;
    const finest = Math.min(...available.map(({native}) => resolutions.indexOf(native)));
    const resolution = element("select");
    resolution.add(new Option("Original", ""));
    for (const id of resolutions) {
      const option = new Option(periodNames[id], id);
      option.disabled = resolutions.indexOf(id) < finest;
      resolution.add(option);
    }
    const from = element("input");
    const through = element("input");
    const precision = resolutions[finest];
    from.type = through.type = ({hour: "datetime-local", day: "date", month: "month"})[precision] || "number";
    const range = element("select");
    for (const [label, value] of [
      ["All available", "all"], ["Last 24 hours", "1"], ["Last 7 days", "7"], ["Last 30 days", "30"],
      ["Last year", "year"], ["Last decade", "decade"], ["Custom", "custom"],
    ]) {
      if (value === "1" && finest > 0) continue;
      if (["7", "30"].includes(value) && finest > 1) continue;
      range.add(new Option(label, value));
    }
    const status = element("p", null, "chart-time-status");
    status.setAttribute("role", "status");
    const fields = [["Resolution", resolution], ["Range", range], ["From", from], ["Through", through]];

    const toValue = time => new Date(time).toISOString().slice(0, {hour: 16, day: 10, month: 7, year: 4, decade: 4}[precision]);
    const read = input => Date.parse(precision === "hour" ? input.value + "Z" : input.value);
    function apply() {
      const start = read(from);
      const end = read(through);
      const valid = Number.isFinite(start) && Number.isFinite(end) && start <= end;
      through.setCustomValidity(valid ? "" : "Enter a valid end time on or after the start time.");
      if (!valid) {
        status.textContent = "Enter a valid time range.";
        return;
      }
      const nativeBounds = range.value === "all";
      const boundary = new Date(end);
      if (precision === "month") boundary.setUTCMonth(boundary.getUTCMonth() + 1);
      if (precision === "year" || precision === "decade") boundary.setUTCFullYear(boundary.getUTCFullYear() + 1);
      const throughTime = +boundary + (precision === "hour" ? 60_000 : precision === "day" ? day : 0);
      status.textContent = resolution.value ? "Each point is the mean of available source values in that period." : "";
      update({resolution: resolution.value, from: nativeBounds ? -Infinity : start,
        through: nativeBounds ? Infinity : throughTime});
    }
    function applyPreset() {
      if (range.value === "custom") return;
      const [earliest, latest] = bounds(resolution.value);
      const start = new Date(latest);
      if (range.value === "all") start.setTime(earliest);
      else if (range.value === "year" || range.value === "decade") {
        const years = range.value === "year" ? 1 : 10;
        if (precision === "month") {
          start.setUTCDate(1);
          start.setUTCMonth(start.getUTCMonth() + 1 - 12 * years);
        } else if (finest >= resolutions.indexOf("year")) {
          start.setUTCFullYear(start.getUTCFullYear() + 1 - years, 0, 1);
        } else {
          const date = start.getUTCDate();
          start.setUTCFullYear(start.getUTCFullYear() - years, start.getUTCMonth(), 1);
          const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
          start.setUTCDate(Math.min(date, last.getUTCDate()));
          start.setTime(+start + (precision === "day" ? day : 60_000));
        }
      } else {
        const duration = Number(range.value);
        start.setTime(latest - duration * day + (precision === "day" ? day : 60_000));
      }
      from.value = toValue(Math.max(earliest, +start));
      through.value = toValue(latest);
      apply();
    }
    from.min = through.min = from.value = toValue(earliest);
    from.max = through.max = through.value = toValue(latest);
    resolution.addEventListener("change", () => {
      if (range.value === "custom") apply();
      else applyPreset();
    });
    range.addEventListener("change", () => {
      if (range.value === "custom") from.focus();
      else applyPreset();
    });
    for (const input of [from, through]) input.addEventListener("change", () => {
      range.value = "custom";
      apply();
    });
    return {
      panel: timeFilterDisclosure(fields, filters, status),
      state: () => ({chartResolution: resolution.value, chartRange: range.value, chartFrom: from.value, chartThrough: through.value}),
      restore(params) {
        const snapshot = params.get("chartResolution") || "";
        if ([...resolution.options].some(option => option.value === snapshot && !option.disabled)) resolution.value = snapshot;
        const period = params.get("chartRange") || "all";
        range.value = [...range.options].some(option => option.value === period) ? period : "all";
        if (range.value === "custom" && params.has("chartFrom") && params.has("chartThrough")) {
          from.value = params.get("chartFrom");
          through.value = params.get("chartThrough");
          if (Number.isFinite(read(from)) && Number.isFinite(read(through)) && read(from) <= read(through)) {
            apply();
            return;
          }
          range.value = "all";
        }
        applyPreset();
      },
    };
  }

  function timeAxis(series, label, width) {
    const native = nativeResolution(series, label);
    const monthly = native === "month";
    const hourly = native === "hour" && series[series.length - 1].time - series[0].time <= 2 * day;
    const step = periodLengths[native];
    const years = new Set(series.map(row => new Date(row.time).getUTCFullYear()));
    const spacing = hourly || years.size > 1 ? 86 : 54;
    const count = Math.min(series.length, Math.max(2, Math.floor((width - 50) / spacing)));
    const domain = extent(series.map(row => row.time), step);
    const selected = [];
    for (const row of series) {
      if (!selected.length || row.time - selected[selected.length - 1] >= (domain[1] - domain[0]) / Math.max(count - 1, 1)) selected.push(row.time);
    }
    return {
      extent: domain,
      ticks: [...new Set(selected)],
      maxGap: step * (resolutions.indexOf(native) >= 2 ? 1.5 : 2),
      text(value) {
        const year = new Date(value).getUTCFullYear();
        if (native === "decade") return `${year}s`;
        if (native === "year") return String(year);
        if (hourly) return dayName.format(value) + " " + new Date(value).toISOString().slice(11, 16);
        const month = monthly ? monthName.format(value) : dayName.format(value);
        return years.size > 1 ? month + " ’" + String(year).slice(-2) : month;
      },
    };
  }

  function segments(rows, valid, maxGap) {
    const groups = [];
    let previous;
    for (const row of rows) {
      if (!valid(row)) {
        previous = null;
        continue;
      }
      if (!previous || row.time - previous.time > maxGap) groups.push([]);
      groups[groups.length - 1].push(row);
      previous = row;
    }
    return groups;
  }

  function drawMonthCursor(ctx, frame, cursor, fill) {
    if (cursor < frame.left || cursor > frame.right) return;
    ctx.fillStyle = fill;
    const left = Math.max(frame.left, cursor - 2.5);
    ctx.fillRect(left, frame.top, Math.min(frame.right, cursor + 2.5) - left, frame.bottom - frame.top);
  }

  function drawRangeBand(ctx, frame, groups, color) {
    const {x, y} = frame;
    ctx.fillStyle = color;
    for (const group of groups) {
      if (group.length === 1) {
        const row = group[0];
        ctx.fillRect(x(row.time) - 2, y(row.high), 4, y(row.low) - y(row.high));
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(x(group[0].time), y(group[0].high));
      for (const row of group.slice(1)) ctx.lineTo(x(row.time), y(row.high));
      for (let i = group.length - 1; i >= 0; i--) ctx.lineTo(x(group[i].time), y(group[i].low));
      ctx.closePath();
      ctx.fill();
    }
  }

  function timeSeries(variable, rows, raw = false) {
    const unit = variable.unit;
    const period = (raw && variable.raw_period_label) || variable.period_label || "Period";
    const aggregated = variable.aggregated;
    const hasRange = row => Number.isFinite(row.value) && Number.isFinite(row.low) && Number.isFinite(row.high);
    const showRange = rows.some(hasRange);
    const showCount = !raw && rows.some(row => Number.isFinite(row.count));
    const bandLabel = variable.band_label || "Reported range";
    const legend = showRange ? element("div", null, "chart-legend") : null;
    if (legend) {
      const swatch = element("span", null, "chart-swatch");
      swatch.style.cssText = `display:inline-block;width:1rem;height:.65rem;margin-right:.4rem;background:${band};border:1px solid ${accent}`;
      legend.append(swatch, document.createTextNode(bandLabel));
    }
    return chart({title: raw ? variable.raw_title || "Individual values over time" : (variable.series_title || "Time series"), wide: true, legend,
      monthlyCursor: variable.monthly_cursor || (raw && variable.raw_timeline),
      note: raw ? variable.raw_note || (rows.length + " source records shown. Repeated values can overlap.") : variable.series_note,
      headers: [period, `Value (${unit})`, ...(showRange ? [`${bandLabel} lower`, `${bandLabel} upper`] : []),
        ...(aggregated ? ["Source values"] : raw ? ["Source label"] : showCount ? [countLabel(variable)] : [])],
      rows: rows.map(row => [row.date, raw ? String(row.value) : format(row.value),
        ...(showRange ? [format(row.low), format(row.high)] : []),
        ...(aggregated ? [row.count] : raw ? [row.label || "—"] : showCount ? [format(row.count)] : [])]),
      draw(ctx, width, height, selectedMonth, baselineMonth) {
        const axis = timeAxis(rows, period, width);
        const observed = rows.flatMap(row => hasRange(row) ? [row.value, row.low, row.high] : [row.value]);
        if (variable.zero_line) observed.push(0);
        const bounds = extent(observed);
        const domain = variable.count_series ? [0, Math.max(1, bounds[1])] : bounds;
        const yt = ticks(domain, 5, {extend: true, minimumStep: variable.count_series ? 1 : 0});
        const frame = drawAxes(ctx, width, height, {
          xValues: axis.ticks, yValues: yt, xDomain: axis.extent,
          yDomain: [yt[0], yt[yt.length - 1]], xText: axis.text, yLabel: unit,
        });
        const {x, y} = frame;
        if (variable.zero_line) {
          ctx.strokeStyle = "#738d83";
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(frame.left, y(0));
          ctx.lineTo(frame.right, y(0));
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (baselineMonth && baselineMonth !== selectedMonth) {
          drawMonthCursor(ctx, frame, x(Date.parse(`${baselineMonth}-01T00:00:00Z`)), "#a75d2840");
        }
        if (selectedMonth) {
          drawMonthCursor(ctx, frame, x(Date.parse(`${selectedMonth}-01T00:00:00Z`)), "#3182a64d");
        }
        drawRangeBand(ctx, frame, segments(rows, hasRange, axis.maxGap), band);
        const traceGroups = raw
          ? (variable.raw_connect ? [false, true].flatMap(ref =>
            segments(rows.filter(row => Boolean(row.reference) === ref), row => Number.isFinite(row.value), axis.maxGap)) : [])
          : segments(rows, row => Number.isFinite(row.value), axis.maxGap);
        ctx.lineWidth = 2;
        for (const group of traceGroups) {
          ctx.strokeStyle = raw && group[0].reference ? referenceAccent : accent;
          ctx.beginPath();
          ctx.moveTo(x(group[0].time), y(group[0].value));
          for (const row of group.slice(1)) ctx.lineTo(x(row.time), y(row.value));
          ctx.stroke();
        }
        const marks = rows.filter(row => Number.isFinite(row.value)).map(row => {
          const px = x(row.time);
          const py = y(row.value);
          ctx.beginPath();
          ctx.arc(px, py, 2.75, 0, Math.PI * 2);
          ctx.fillStyle = raw && row.reference ? referenceAccent : accent;
          ctx.fill();
          const selected = selectedMonth && row.date.startsWith(selectedMonth);
          const baseline = baselineMonth && row.date.startsWith(baselineMonth);
          if (selected || baseline) {
            ctx.beginPath();
            ctx.arc(px, py, 4.75, 0, Math.PI * 2);
            ctx.strokeStyle = selected ? monthAccent : referenceAccent;
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
          return {x: px, y: py, text: [row.date, format(row.value, unit), ...(row.label ? [row.label] : []),
            ...(hasRange(row) ? [`${bandLabel} ${format(row.low)}–${format(row.high, unit)}`] : []),
            ...(Number.isFinite(row.count) ? [`${aggregated ? "Source values" : countLabel(variable)} ${format(row.count)}`] : [])]};
        });
        return {frame, marks};
      },
    });
  }

  function seasonalChart({unit, seasonal_traces: traces, seasonal_title: title, seasonal_note: note}) {
    const months = Array.from({length: 12}, (_, index) => index + 1);
    const labelMonth = month => monthName.format(new Date(Date.UTC(2000, month - 1)));
    const legend = traces.length > 1 ? areaLegend(traces.map((trace, index) => ({
      ...trace, color: trace.color || (index ? referenceAccent : accent),
    }))) : undefined;
    return chart({title, note, legend, wide: true, monthlyCursor: true,
      headers: ["Station", "Month", `Mean (${unit})`, "Min", "Max", "Observations", "First", "Last"],
      rows: traces.flatMap(({label, bins}) => bins.map(bin => [
        label, labelMonth(bin.month), format(bin.value), format(bin.low), format(bin.high), bin.count, bin.start, bin.end,
      ])),
      draw(ctx, width, height, selectedMonth, baselineMonth) {
        const observed = traces.flatMap(({bins}) => bins.flatMap(bin => [bin.low, bin.high]));
        const yt = ticks(extent(observed), 5, {extend: true});
        const frame = drawAxes(ctx, width, height, {
          xValues: months, yValues: yt, xDomain: [0.65, 12.35],
          yDomain: [yt[0], yt[yt.length - 1]], xText: labelMonth, yLabel: unit,
        });
        const month = selectedMonth ? Number(selectedMonth.slice(5)) : undefined;
        const baseline = baselineMonth ? Number(baselineMonth.slice(5)) : undefined;
        const {x, y} = frame;
        if (baseline && baseline !== month) drawMonthCursor(ctx, frame, x(baseline), "#a75d2840");
        if (month) drawMonthCursor(ctx, frame, x(month), "#3182a64d");
        const marks = [];
        for (const [index, {label, bins, color, dashed}] of traces.entries()) {
          const offset = traces.length > 1 ? (index - (traces.length - 1) / 2) * Math.min(6, 18 / (traces.length - 1)) : 0;
          const tone = color || (index ? referenceAccent : accent);
          ctx.strokeStyle = tone;
          ctx.fillStyle = tone;
          ctx.lineWidth = 2;
          ctx.setLineDash(dashed ? [4, 3] : []);
          ctx.beginPath();
          for (const [i, bin] of bins.entries()) {
            const px = x(bin.month) + offset;
            if (bins[i - 1]?.month === bin.month - 1) ctx.lineTo(px, y(bin.value));
            else ctx.moveTo(px, y(bin.value));
          }
          ctx.stroke();
          ctx.setLineDash([]);
          for (const bin of bins) {
            const px = x(bin.month) + offset;
            const py = y(bin.value);
            if (bin.low !== bin.high) {
              const top = y(bin.high);
              const bottom = y(bin.low);
              ctx.globalAlpha = .5;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(px - 3, top);
              ctx.lineTo(px + 3, top);
              ctx.moveTo(px, top);
              ctx.lineTo(px, bottom);
              ctx.moveTo(px - 3, bottom);
              ctx.lineTo(px + 3, bottom);
              ctx.stroke();
              ctx.globalAlpha = 1;
            }
            ctx.beginPath();
            ctx.arc(px, py, 3, 0, Math.PI * 2);
            ctx.fill();
            marks.push({x: px, y: py, text: [
              `${label} · ${labelMonth(bin.month)}`, `Mean ${format(bin.value, unit)}`,
              `Min–max ${format(bin.low)}–${format(bin.high, unit)}`, `Observations ${bin.count}`,
            ]});
          }
        }
        return {frame, marks};
      },
    });
  }

  function stationHistogram({unit, histogram_traces: traces, histogram_title: title, histogram_note: note}) {
    const bins = traces[0].bins;
    const domain = [bins[0].min, bins[bins.length - 1].max];
    const percent = (bin, trace) => bin.count / trace.count * 100;
    const shares = traces.flatMap(trace => trace.bins.map(bin => percent(bin, trace)));
    return chart({title, note, wide: true,
      headers: ["Station", `Lower edge (${unit})`, `Upper edge (${unit})`, "Count", "Share (%)"],
      rows: traces.flatMap(trace => trace.bins.map(bin => [
        trace.label, format(bin.min), format(bin.max), bin.count, format(percent(bin, trace)),
      ])),
      draw(ctx, width, height) {
        const yt = ticks([0, Math.max(...shares)], 4, {extend: true});
        const frame = drawAxes(ctx, width, height, {
          xValues: ticks(domain, Math.max(3, Math.floor(width / 75))), yValues: yt,
          xDomain: domain, yDomain: [0, yt[yt.length - 1]], yLabel: "Share (%)",
          xText: value => tickNumber.format(value),
        });
        const colors = [accent, referenceAccent];
        const marks = bins.map(({min, max}, i) => {
          const start = frame.x(min);
          const end = frame.x(max);
          const slot = (end - start - 2) / traces.length;
          const text = [`${format(min)}–${format(max, unit)}`];
          for (const [index, trace] of traces.entries()) {
            const bin = trace.bins[i];
            const share = percent(bin, trace);
            const top = frame.y(share);
            ctx.fillStyle = colors[index];
            ctx.fillRect(start + 1 + slot * index, top, Math.max(1, slot - 1), frame.bottom - top);
            text.push(`${trace.label} · ${bin.count} / ${trace.count} · ${format(share)}%`);
          }
          return {x: (start + end) / 2, span: Math.max(2, (end - start) / 2), text};
        });
        return {frame, marks};
      },
    });
  }

  function barChart({title, headers, rows, ranges, xAxis, xLabel, yLabel, text, note, integer = true}) {
    return chart({title, headers, rows, note,
      draw(ctx, width, height) {
        const axis = xAxis(width);
        const yt = ticks(extent([0, ...ranges.map(row => row.amount)]), 5,
          {extend: true, minimumStep: integer ? 1 : 0});
        const frame = drawAxes(ctx, width, height, {xValues: axis.ticks, yValues: yt,
          xDomain: axis.extent, yDomain: [yt[0], yt[yt.length - 1]], xText: axis.text, xLabel, yLabel});
        const marks = [];
        const baseline = frame.y(0);
        for (const row of ranges) {
          const left = frame.x(row.start);
          const right = frame.x(row.end);
          const px = (left + right) / 2;
          const py = frame.y(row.amount);
          ctx.fillStyle = row.amount < 0 ? "#a36b33" : "#438875";
          ctx.fillRect(left + 1, Math.min(py, baseline), Math.max(1, right - left - 2), Math.abs(baseline - py));
          marks.push({x: px, y: py, span: Math.max(3, (right - left) / 2), text: text(row)});
        }
        return {frame, marks};
      },
    });
  }

  function distribution(variable, bins) {
    const unit = variable.unit;
    const logarithmic = variable.distribution.scale === "log" && bins.every(row => row.min > 0);
    const position = value => logarithmic ? Math.log10(value) : value;
    const ranges = bins.map(row => ({...row, start: position(row.min), end: position(row.max), amount: row.count}));
    return barChart({title: "Distribution", headers: [`Lower edge (${unit})`, `Upper edge (${unit})`, "Count"],
      rows: bins.map(row => [format(row.min), format(row.max), format(row.count)]), ranges,
      xAxis(width) {
        const domain = extent(ranges.flatMap(row => [row.start, row.end]));
        if (logarithmic) {
          const labels = [];
          for (let decade = Math.floor(domain[0]); decade <= Math.ceil(domain[1]); decade++) {
            for (const multiplier of [1, 2, 5]) {
              const value = decade + Math.log10(multiplier);
              if (value >= domain[0] && value <= domain[1]) labels.push(value);
            }
          }
          return {extent: domain, ticks: labels, text: value => tickNumber.format(10 ** value)};
        }
        return {extent: domain, ticks: ticks(domain, Math.max(3, Math.floor(width / 75)))};
      },
      xLabel: logarithmic ? unit + " (log scale)" : unit, yLabel: "Count",
      note: [variable.distribution.label, variable.distribution.notes].filter(Boolean).join(". "),
      text: row => [`${format(row.min)}–${format(row.max, unit)}`, `Count ${format(row.count)}`],
    });
  }

  function periodBars(variable, series) {
    const period = variable.period_label || "Period";
    const annual = /annual|year/i.test(period);
    const label = annual ? `Change (${variable.unit})` : countLabel(variable);
    const title = annual ? "Year-over-year change" : "Coverage over time";
    const elapsed = series.slice(1).map((row, index) => row.time - series[index].time).filter(value => value > 0);
    const halfWidth = elapsed.length ? Math.min(...elapsed) * .36 : 86400000 * 4;
    const entries = series.map((row, index) => {
      const prev = series[index - 1];
      const adjacent = prev && row.time - prev.time >= 365 * 86400000 && row.time - prev.time <= 366 * 86400000;
      const change = adjacent && Number.isFinite(row.value) && Number.isFinite(prev.value) ? row.value - prev.value : null;
      return {...row, amount: annual ? change : row.count};
    });
    const ranges = entries.filter(row => Number.isFinite(row.amount)).map(row => ({...row,
      start: row.time - halfWidth, end: row.time + halfWidth}));
    if (!ranges.length) return null;
    return barChart({title, headers: [period, label],
      rows: entries.map(row => [row.date, format(row.amount)]), ranges,
      xAxis(width) {
        const axis = timeAxis(series, period, width);
        axis.extent = [series[0].time - halfWidth, series[series.length - 1].time + halfWidth];
        return axis;
      },
      yLabel: annual ? variable.unit : "Count", integer: !annual,
      text: row => [row.date, `${annual ? "Change" : label} ${format(row.amount, annual ? variable.unit : "")}`],
    });
  }

  function mapColor(fraction) {
    const step = Math.min(1, Math.floor(fraction * 2));
    const mix = fraction * 2 - step;
    return `rgb(${palette[step].map((value, index) => Math.round(value + (palette[step + 1][index] - value) * mix)).join(",")})`;
  }

  function spatial(variable, points, coastline) {
    const unit = variable.unit;
    const min = Math.min(...points.map(point => point.value));
    const max = Math.max(...points.map(point => point.value));
    const legend = element("div", null, "chart-legend chart-color-legend");
    if (min === max) legend.textContent = format(min, unit);
    else {
      const ramp = element("span", null, "chart-ramp");
      ramp.style.cssText = `display:inline-block;width:5rem;height:.65rem;background:linear-gradient(90deg,${mapColor(0)},${mapColor(.5)},${mapColor(1)})`;
      legend.append(element("span", format(min, unit)), ramp, element("span", format(max, unit)));
    }
    const title = variable.spatial.title || "Spatial distribution";
    const longitude = value => value === 0 ? "0°" : `${tickNumber.format(Math.abs(value))}°${value < 0 ? "W" : "E"}`;
    const latitude = value => value === 0 ? "0°" : `${tickNumber.format(Math.abs(value))}°${value < 0 ? "S" : "N"}`;
    const note = [variable.spatial.notes, coastline.length ? "Coastline from Natural Earth." : ""].filter(Boolean).join(" ");
    return chart({title, legend, note, select: variable.spatial.select,
      headers: ["Location", "Longitude", "Latitude", `Value (${unit})`, variable.spatial.count_label || "Count"],
      rows: points.map(point => [point.label || "—", String(point.lon), String(point.lat), String(point.value), format(point.count)]),
      draw(ctx, width, height) {
        const world = variable.spatial.world;
        const xt = world ? [-180, -120, -60, 0, 60, 120, 180]
          : ticks(extent(points.map(point => point.lon), 4), Math.max(3, Math.floor(width / 63)), {extend: true});
        const yt = world ? [-90, -60, -30, 0, 30, 60, 90]
          : ticks(extent(points.map(point => point.lat), 4), 5, {extend: true});
        const frame = drawAxes(ctx, width, height, {xValues: xt.filter(v => Math.abs(v) <= 180), yValues: yt.filter(v => Math.abs(v) <= 90),
          xDomain: [Math.max(-180, xt[0] - .25), Math.min(180, xt[xt.length - 1] + .25)],
          yDomain: [Math.max(-90, yt[0] - .25), Math.min(90, yt[yt.length - 1] + .25)],
          xLabel: "Longitude", yLabel: "Latitude", geographic: true, xText: longitude, yText: latitude});
        if (coastline.length) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(frame.left, frame.top, frame.right - frame.left, frame.bottom - frame.top);
          ctx.clip();
          ctx.strokeStyle = "#a7b9b0";
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (const path of coastline) {
            if (!path.length) continue;
            const [[lon, lat], ...rest] = path;
            ctx.moveTo(frame.x(lon), frame.y(lat));
            for (const [nextLon, nextLat] of rest) ctx.lineTo(frame.x(nextLon), frame.y(nextLat));
          }
          ctx.stroke();
          ctx.restore();
        }
        const marks = [];
        const radius = Math.max(2, Math.min(4, Math.abs(frame.x(1) - frame.x(0)) * .85,
          Math.abs(frame.y(1) - frame.y(0)) * .85));
        for (const point of points) {
          const px = frame.x(point.lon);
          const py = frame.y(point.lat);
          ctx.fillStyle = mapColor(min === max ? .5 : (point.value - min) / (max - min));
          ctx.strokeStyle = "#294c43";
          ctx.lineWidth = .55;
          ctx.beginPath();
          ctx.arc(px, py, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          const coords = `${point.lat}°, ${point.lon}°`;
          marks.push({id: point.id, x: px, y: py, text: [point.label || coords, ...(point.label ? [coords] : []), format(point.value, unit),
            ...(Number.isFinite(point.count) ? [`${variable.spatial.count_label || "Count"} ${format(point.count)}`] : [])]});
        }
        return {frame, marks};
      },
    });
  }

  function areaLegend(traces) {
    const legend = element("div", null, "chart-legend area-chart-legend");
    for (const trace of traces) {
      const entry = element("span");
      const swatch = element("i");
      swatch.style.borderTop = `2px ${trace.dashed ? "dashed" : "solid"} ${trace.color}`;
      swatch.setAttribute("aria-hidden", "true");
      entry.append(swatch, document.createTextNode(trace.label));
      legend.append(entry);
    }
    return legend;
  }

  function areaComparison({unit, area_comparison: {title, traces, coverage, percent, countLabel, zero, note,
    period = "Month", valueLabel = "Median", range = true, mapped = true, traceLabel = "Area", uncertaintyLabel,
    aggregated, select}}) {
    const data = traces.map(trace => ({...trace, rows: aggregated ? trace.series : seriesData(trace.series.map(row => ({
      ...row, value: coverage ? percent ? row.coverage : row.count : row.value,
    })))}));
    for (const trace of data) trace.byDate = new Map(trace.rows.map(row => [row.date, row]));
    const hasRange = row => Number.isFinite(row.low) && Number.isFinite(row.high);
    const series = [...new Map(data.flatMap(trace => trace.rows.map(row => [row.date, row]))).values()]
      .sort((a, b) => a.time - b.time);
    const values = data.flatMap(trace => trace.rows.flatMap(row => !coverage && hasRange(row)
      ? [row.value, row.low, row.high] : [row.value])).filter(Number.isFinite);
    if (zero && !coverage && values.length) values.push(0);
    const bounds = values.length ? extent(values) : [0, 1];
    const limits = percent ? [0, 100] : coverage ? [0, Math.max(1, bounds[1])] : bounds;
    const yt = ticks(limits, 4, {extend: true, minimumStep: coverage && !percent ? 1 : 0});
    const legend = areaLegend(traces);
    return chart({title, legend, note, select, monthlyCursor: period === "Month", wide: true,
      headers: [traceLabel, period, ...(!coverage || aggregated ? [`${valueLabel} (${unit})`, ...(range ? ["P25", "P75"] : [])] : []),
        ...(uncertaintyLabel ? [uncertaintyLabel] : []), ...(countLabel ? [countLabel] : []), ...(mapped ? ["Mapped", "Coverage (%)"] : [])],
      rows: data.flatMap(trace => trace.rows.map(row => [trace.label, row.date,
        ...(!coverage || aggregated ? [format(row.value), ...(range ? [format(row.low), format(row.high)] : [])] : []),
        ...(uncertaintyLabel ? [format(row.unc)] : []), ...(countLabel ? [row.count] : []),
        ...(mapped ? [trace.total, format(row.coverage)] : [])])),
      draw(ctx, width, height, selected) {
        const axis = timeAxis(series, period, width);
        const frame = drawAxes(ctx, width, height, {xValues: axis.ticks, yValues: yt,
          xDomain: axis.extent, yDomain: [yt[0], yt[yt.length - 1]], xText: axis.text, yLabel: unit});
        const {x, y} = frame;
        if (selected) drawMonthCursor(ctx, frame, x(Date.parse(selected + "-01T00:00:00Z")), "#3182a64d");
        if (zero && !coverage && values.length) {
          ctx.strokeStyle = "#738d83";
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(frame.left, y(0));
          ctx.lineTo(frame.right, y(0));
          ctx.stroke();
          ctx.setLineDash([]);
        }
        for (const trace of data) {
          if (!coverage) drawRangeBand(ctx, frame, segments(trace.rows, hasRange, axis.maxGap), trace.color + "26");
        }
        for (const trace of data) {
          ctx.strokeStyle = ctx.fillStyle = trace.color;
          ctx.lineWidth = 2;
          ctx.setLineDash(trace.dashed ? [4, 3] : []);
          for (const group of segments(trace.rows, row => Number.isFinite(row.value), axis.maxGap)) {
            ctx.beginPath();
            ctx.moveTo(x(group[0].time), y(group[0].value));
            for (const row of group.slice(1)) ctx.lineTo(x(row.time), y(row.value));
            ctx.stroke();
          }
          ctx.setLineDash([]);
          for (const row of trace.rows) {
            if (!Number.isFinite(row.value)) continue;
            ctx.beginPath();
            ctx.arc(x(row.time), y(row.value), 2.25, 0, 2 * Math.PI);
            ctx.fill();
          }
        }
        const marks = series.map(({time, date}) => ({
          id: date, x: x(time), span: (frame.right - frame.left) / series.length,
          text: [date, ...data.map(trace => {
            const row = trace.byDate.get(date);
            if (!row) return `${trace.label} · No observations`;
            const amount = Number.isFinite(row.unc) ? `${format(row.value)} ± ${format(row.unc, unit)}` : format(row.value, unit);
            const displayed = coverage && !aggregated ? `${row.count} / ${trace.total} · ${format(row.coverage, "%")}`
              : `${amount}${countLabel && Number.isFinite(row.count) ? ` · ${row.count} ${countLabel.toLowerCase()}` : ""}`;
            return `${trace.label} · ${displayed}`;
          })],
        }));
        return {frame, marks};
      },
    });
  }

  function areaDifference({unit, area_difference: {rows, coverage, colors, note, select}}) {
    const gap = row => coverage ? row.coverageGap : row.medianGap;
    const measured = coverage ? "Coverage difference" : "Median difference";
    const side = row => coverage ? row.coverage : row.value;
    const sideUnit = coverage ? "%" : unit;
    const signed = new Intl.NumberFormat("en", {maximumSignificantDigits: 5, signDisplay: "exceptZero"});
    const deltaText = value => Number.isFinite(value) ? signed.format(value) : "—";
    const values = rows.map(gap).filter(Number.isFinite);
    const peak = Math.max(0, ...values.map(Math.abs)) || 1;
    const yt = ticks([-peak, peak], 4, {extend: true});
    const months = rows.map(({date}) => ({id: date, name: monthName.format(Date.parse(date + "-01T00:00:00Z"))}));
    return chart({title: `Monthly ${measured.toLowerCase()} (A − B)`, note, select, months, monthlyCursor: true, wide: true,
      headers: ["Month", `Area A (${sideUnit})`, `Area B (${sideUnit})`, `A − B (${unit})`],
      rows: rows.map(row => [row.date, format(side(row.a)), format(side(row.b)), deltaText(gap(row))]),
      draw(ctx, width, height, selected) {
        const frame = drawAxes(ctx, width, height, {xValues: rows.map((_, index) => index + .5),
          yValues: yt, xDomain: [0, rows.length], yDomain: [yt[0], yt[yt.length - 1]], xText: () => "", yLabel: unit});
        const {x, y} = frame;
        const zero = y(0);
        const barWidth = Math.max(1, (x(1) - x(0)) * .65);
        const activeMonth = rows.findIndex(row => row.date === selected);
        if (activeMonth >= 0) {
          ctx.fillStyle = "#3182a626";
          ctx.fillRect(x(activeMonth), frame.top, x(1) - x(0), frame.bottom - frame.top);
        }
        ctx.strokeStyle = "#536b62";
        ctx.beginPath();
        ctx.moveTo(frame.left, zero);
        ctx.lineTo(frame.right, zero);
        ctx.stroke();
        const marks = rows.map((row, index) => {
          const center = x(index + .5);
          const value = gap(row);
          if (Number.isFinite(value)) {
            const position = y(value);
            ctx.fillStyle = value < 0 ? colors[1] : value > 0 ? colors[0] : "#536b62";
            ctx.fillRect(center - barWidth / 2, Math.min(position, zero), barWidth, Math.max(1, Math.abs(position - zero)));
          }
          return {id: row.date, x: center, span: (x(1) - x(0)) / 2, text: [
            `${months[index].name} ${row.date.slice(0, 4)}`,
            `Area A · ${format(side(row.a), sideUnit)}`,
            `Area B · ${format(side(row.b), sideUnit)}`,
            Number.isFinite(value) ? `A − B · ${deltaText(value)} ${unit}` : "A − B · Unavailable",
          ]};
        });
        return {frame, marks};
      },
    });
  }

  function pairedChart({unit, paired: {points, base, current, select, title = "Paired stations",
    note = "The dashed line shows equal values. Select a point to open its station.",
    independentAxes = false, baseUnit = unit}}) {
    const ends = values => ticks(extent(values), 4, {extend: true});
    const xValues = ends(independentAxes ? points.map(point => point.x) : points.flatMap(point => [point.x, point.y]));
    const yValues = independentAxes ? ends(points.map(point => point.y)) : xValues;
    const domain = values => [values[0], values.at(-1)];
    const signed = new Intl.NumberFormat("en", {maximumSignificantDigits: 5, signDisplay: "exceptZero"});
    return chart({
      title, select, note,
      headers: [independentAxes ? "Region and month" : "Station", `${base} (${baseUnit})`, `${current} (${unit})`,
        ...(independentAxes ? [] : ["Change"])],
      rows: points.map(point => [point.label, format(point.x), format(point.y), ...(independentAxes ? [] : [signed.format(point.change)])]),
      draw(ctx, width, height) {
        const frame = drawAxes(ctx, width, height, {xValues, yValues, xDomain: domain(xValues), yDomain: domain(yValues),
          xLabel: independentAxes ? `${base} · ${baseUnit}` : base, yLabel: `${current} · ${unit}`});
        if (!independentAxes) {
          ctx.strokeStyle = "#617b72";
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(frame.left, frame.bottom);
          ctx.lineTo(frame.right, frame.top);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        const marks = [];
        ctx.strokeStyle = "#3d565073";
        const radius = points.length > 250 ? 2.15 : 3.3;
        for (const point of points) {
          const x = frame.x(point.x);
          const y = frame.y(point.y);
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, 2 * Math.PI);
          ctx.fillStyle = point.color;
          ctx.fill();
          ctx.stroke();
          marks.push({id: point.id, x, y, text: [point.label, `${base} · ${format(point.x, baseUnit)}`,
            `${current} · ${format(point.y, unit)}`, ...(independentAxes ? [] : [`Change ${signed.format(point.change)} ${unit}`])]});
        }
        return {frame, marks};
      },
    });
  }

  window.observationMonthPeriods = months => {
    const seasons = ["DJF", "MAM", "JJA", "SON"];
    const periods = new Map();
    for (const row of months) {
      const [date] = row;
      const year = date.slice(0, 4);
      const month = Number(date.slice(5));
      const season = seasons[Math.floor(month % 12 / 3)];
      const seasonYear = month === 12 ? String(Number(year) + 1) : year;
      for (const key of [year, `${seasonYear}-${season}`]) {
        if (!periods.has(key)) periods.set(key, []);
        periods.get(key).push(row);
      }
    }
    return periods;
  };

  const comparisonColors = ["#176d59", "#285d91", "#aa432c", "#754592", "#8d610d", "#a02b68", "#146d93", "#54652a"];
  const comparisonDashes = [[], [6, 3], [2, 3]];

  function comparisonActions(collection, choices) {
    const actions = element("div", null, "comparison-actions chart-wide");
    const picker = element("select");
    picker.setAttribute("aria-label", "Time series to add");
    picker.dataset.chartFilter = "Series to add";
    if (choices.length > 1) {
      picker.add(new Option(`All displayed series (${choices.length})`, "all"));
      for (const [index, trace] of choices.entries()) picker.add(new Option(trace.label, index));
      actions.append(picker);
    }
    const add = element("button", "Add to time comparison");
    const open = element("button", "View time comparison");
    const status = element("span");
    status.setAttribute("role", "status");
    add.type = open.type = "button";
    open.setAttribute("aria-controls", "time-comparison");
    open.setAttribute("aria-haspopup", "dialog");
    open.hidden = !collection.size();
    add.addEventListener("click", () => {
      const selected = picker.value && picker.value !== "all" ? [choices[Number(picker.value)]] : choices;
      const count = collection.add(selected);
      status.textContent = count ? `Added ${count} series.` : "Already in the comparison.";
      open.hidden = false;
    });
    open.addEventListener("click", () => collection.open());
    actions.append(add, open, status);
    return actions;
  }

  function comparisonPlot(unit, series, dates) {
    const name = trace => `${trace.label} · ${periodNames[trace.resolution || trace.native]}`;
    const title = unit ? `Time series (${unit})` : "Time series";
    const unitValues = series.flatMap(trace => trace.values.map(row => row.value));
    const yt = ticks(extent(unitValues), 5, {extend: true});
    const elapsed = dates.at(-1).time - dates[0].time;
    const axisPeriod = elapsed >= 4 * periodLengths.year ? "Year" : elapsed >= 60 * day ? "Month" : elapsed >= 2 * day ? "Day" : "Hour";
    return chart({title, wide: true,
      legend: areaLegend(series.map(trace => ({label: name(trace), color: trace.color, dashed: trace.dashes.length > 0}))),
      headers: ["Series", "Period (UTC)", "Resolution", `Value${unit ? ` (${unit})` : ""}`],
      rows: () => series.flatMap(trace => trace.values.map(row => [trace.label, row.date,
        periodNames[trace.resolution || trace.native], String(row.value)])),
      draw(ctx, width, height) {
        const axis = timeAxis(dates, axisPeriod, width);
        const frame = drawAxes(ctx, width, height, {xValues: axis.ticks, yValues: yt, xDomain: axis.extent,
          yDomain: [yt[0], yt.at(-1)], xText: axis.text, yLabel: unit});
        const marks = [];
        for (const trace of series) {
          const {values, color} = trace;
          const step = periodLengths[trace.resolution || trace.native];
          ctx.strokeStyle = ctx.fillStyle = color;
          ctx.lineWidth = 1.8;
          ctx.setLineDash(trace.dashes);
          if (trace.connect || trace.resolution) {
            for (const group of segments(values, row => Number.isFinite(row.value), step * 1.5)) {
              ctx.beginPath();
              ctx.moveTo(frame.x(group[0].time), frame.y(group[0].value));
              for (const row of group.slice(1)) ctx.lineTo(frame.x(row.time), frame.y(row.value));
              ctx.stroke();
            }
          }
          ctx.setLineDash([]);
          for (const row of values) {
            const x = frame.x(row.time);
            const y = frame.y(row.value);
            ctx.beginPath();
            ctx.arc(x, y, values.length > 1500 ? 1.2 : 2.4, 0, Math.PI * 2);
            ctx.fill();
            marks.push({x, y, text: [row.date, name(trace), format(row.value, unit)]});
          }
        }
        return {frame, marks};
      },
    });
  }

  window.createObservationComparison = opener => {
    const traces = [];
    let sequence = 0;
    let cleanups = [];
    const dialog = element("dialog", null, "time-comparison");
    dialog.id = "time-comparison";
    dialog.setAttribute("aria-labelledby", "time-comparison-title");
    const header = element("header");
    const title = element("h2", "Time series comparison");
    title.id = "time-comparison-title";
    const close = element("button", "Close");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    header.append(title, close);
    const list = element("ul", null, "time-comparison-list");
    list.setAttribute("aria-label", "Series in comparison");
    const plots = element("div", null, "time-comparison-plots");
    dialog.append(header, list, plots);
    document.body.append(dialog);
    opener.setAttribute("aria-controls", dialog.id);
    opener.setAttribute("aria-haspopup", "dialog");
    opener.addEventListener("click", open);

    function updateOpener() {
      opener.hidden = !traces.length;
      opener.textContent = `Time comparison (${traces.length})`;
    }

    function draw() {
      for (const cleanup of cleanups) cleanup();
      const groups = new Map();
      const dates = new Map();
      for (const trace of traces) {
        if (trace.hidden) continue;
        const values = selectTimeline(trace.rows, {from: -Infinity, through: Infinity, resolution: trace.resolution}, trace.native)
          .filter(row => Number.isFinite(row.value));
        if (!values.length) continue;
        if (!groups.has(trace.unit)) groups.set(trace.unit, []);
        groups.get(trace.unit).push({...trace, values});
        for (const row of values) dates.set(row.time, row);
      }
      const timeline = [...dates.values()].sort((a, b) => a.time - b.time);
      const charts = [...groups].map(([unit, series]) => comparisonPlot(unit, series, timeline));
      plots.replaceChildren(...charts.map(item => item.figure));
      if (!charts.length) plots.append(element("p", traces.length ? "Show a series to plot it." : "Add a time series from a chart."));
      cleanups = charts.map(item => item.mount());
    }

    function addRow(trace) {
      const row = element("li");
      const visible = element("input");
      visible.type = "checkbox";
      visible.checked = true;
      const label = element("label", null, "time-comparison-label");
      const swatch = element("span", null, "chart-swatch");
      swatch.style.borderTop = `3px ${trace.dashes.length ? "dashed" : "solid"} ${trace.color}`;
      const text = element("span", trace.label);
      if (trace.note) text.title = trace.note;
      const start = trace.rows.find(item => Number.isFinite(item.value));
      const end = trace.rows.findLast(item => Number.isFinite(item.value));
      text.append(element("small", [trace.unit, start.date === end.date ? start.date : `${start.date} – ${end.date}`].filter(Boolean).join(" · ")));
      label.append(visible, swatch, text);
      const picker = element("select");
      picker.setAttribute("aria-label", `Resolution for ${trace.label}`);
      picker.dataset.chartFilter = "Resolution";
      picker.add(new Option(`Original (${periodNames[trace.native]})`, ""));
      for (const resolution of resolutions.slice(resolutions.indexOf(trace.native))) {
        picker.add(new Option(periodNames[resolution], resolution));
      }
      picker.value = trace.resolution;
      const remove = element("button", "Remove");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${trace.label}`);
      visible.addEventListener("change", () => {
        trace.hidden = !visible.checked;
        draw();
      });
      picker.addEventListener("change", () => {
        trace.resolution = picker.value;
        draw();
      });
      remove.addEventListener("click", () => {
        const next = row.nextElementSibling || row.previousElementSibling;
        traces.splice(traces.indexOf(trace), 1);
        row.remove();
        updateOpener();
        draw();
        (next?.querySelector("button") || close).focus();
      });
      row.append(label, picker, remove);
      list.append(row);
    }

    function open() {
      if (dialog.open) return;
      dialog.showModal();
      draw();
      close.focus();
    }

    dialog.addEventListener("close", () => {
      for (const cleanup of cleanups) cleanup();
      cleanups = [];
      plots.replaceChildren();
    });

    return {open, size: () => traces.length, add(choices) {
      let added = 0;
      for (const {descriptor, selection, ...trace} of choices) {
        if (traces.some(item => item.id === trace.id && item.resolution === trace.resolution)) continue;
        const rows = selectTimeline(descriptor.rows, {...selection, resolution: ""}, trace.native);
        const color = comparisonColors[sequence % comparisonColors.length];
        const dashes = comparisonDashes[Math.floor(sequence / comparisonColors.length) % comparisonDashes.length];
        const entry = {...trace, rows, color, dashes};
        traces.push(entry);
        sequence++;
        added++;
        addRow(entry);
      }
      updateOpener();
      return added;
    }};
  };

  window.renderObservationCharts = (container, variable, coastline = [], filters = []) => {
    for (const cleanup of active.get(container)?.cleanups || []) cleanup();
    if (!variable) {
      active.delete(container);
      container.replaceChildren(...(filters.length ? [timeFilterDisclosure([], filters)] : []));
      return;
    }
    const descriptor = (rows, label, native) => ({
      rows, native: resolutions.includes(native) ? native : nativeResolution(rows, label),
    });
    const series = seriesData(variable.series);
    const raw = seriesData(variable.raw_series);
    const showRaw = raw.length && raw[0].time !== raw.at(-1).time;
    const showSeries = series.length >= (variable.show_single ? 1 : 2) && series.some(row => Number.isFinite(row.value)) &&
      (variable.show_series || !raw.length || series.some(row => row.count > 1));
    const trend = descriptor(showSeries ? series : [], variable.period_label, variable.resolution);
    const rawLabel = variable.raw_period_label ||
      (raw.some(row => /[T ]\d{2}:/.test(row.date)) ? undefined : variable.period_label);
    const records = descriptor(showRaw ? raw : [], rawLabel, variable.raw_resolution);
    const comparison = variable.area_comparison;
    const comparisons = (comparison?.traces || []).map(trace => descriptor(seriesData(trace.series.map(row => ({
      ...row, value: comparison.coverage ? comparison.percent ? row.coverage : row.count : row.value,
    }))), comparison.period || "Month"));
    const difference = variable.area_difference;
    const deltas = descriptor(seriesData((difference?.rows || []).map(row => ({
      ...row, value: difference.coverage ? row.coverageGap : row.medianGap,
    }))), "Month");
    const spatialPoints = (variable.spatial?.points || []).filter(point => Number.isFinite(point.value) &&
      Number.isFinite(point.lon) && Number.isFinite(point.lat));
    const bins = (variable.distribution?.bins || []).filter(row => Number.isFinite(row.count) &&
      Number.isFinite(row.min) && Number.isFinite(row.max) && row.max > row.min);
    const view = {charts: [], cleanups: []};
    const timeControls = variable.time_controls === false ? null :
      timelineControls([trend, records, deltas, ...comparisons], render, filters);
    const controls = timeControls?.panel || (filters.length ? timeFilterDisclosure([], filters) : null);
    const chartView = container.id || container.dataset.chartView;

    function sourceUrl() {
      const target = new URL(variable.view_url?.() || window.observationChartViewLink?.() || location.href);
      for (const key of ["chartView", "chartResolution", "chartRange", "chartFrom", "chartThrough"]) target.searchParams.delete(key);
      if (chartView && timeControls) {
        target.searchParams.set("chartView", chartView);
        for (const [key, value] of Object.entries(timeControls.state())) if (value) target.searchParams.set(key, value);
      }
      if (container.id) target.hash = container.id;
      return target.href;
    }

    function render(selection) {
      const resolution = selection.resolution;
      const label = periodNames[resolution];
      const select = ({rows, native}) => selectTimeline(rows, selection, native);
      const plottedTrend = select(trend);
      const plottedRaw = select(records);
      const plottedDifference = select(deltas);
      view.timeline = showRaw ? {rows: plottedRaw, resolution} : undefined;
      const chartVariable = resolution ? {
        ...variable, aggregated: true, period_label: label, raw_period_label: label, raw_connect: true,
      } : {...variable, raw_period_label: variable.raw_period_label || periodNames[records.native]};
      const charts = [];
      const hasValues = rows => rows.some(row => Number.isFinite(row.value));
      const comparisonTraces = comparisons.map((item, index) => ({
        ...comparison.traces[index], series: select(item),
      }));
      let hasTimeline = false;
      if (comparisonTraces.some(trace => hasValues(trace.series))) {
        const options = {...comparison, traces: comparisonTraces};
        if (resolution) Object.assign(options, {aggregated: true, period: label, range: false, mapped: false,
          uncertaintyLabel: undefined, countLabel: "Source values", valueLabel: "Mean of source values"});
        charts.push(areaComparison({...variable, area_comparison: options}));
        hasTimeline = true;
      }
      if (variable.seasonal_traces?.length) charts.push(seasonalChart(variable));
      if (variable.histogram_traces?.length) charts.push(stationHistogram(variable));
      if (hasValues(plottedDifference)) {
        charts.push(resolution && resolution !== "month" ? timeSeries({
          ...chartVariable, series_title: difference.coverage ? "Coverage difference (A − B)" : "Median difference (A − B)",
          series_note: "The source values are monthly differences.", zero_line: true,
        }, plottedDifference) : areaDifference({...variable, area_difference: {
          ...difference, rows: resolution ? difference.rows.filter(row =>
            plottedDifference.some(point => point.date === row.date)) : plottedDifference,
        }}));
        hasTimeline = true;
      }
      if (variable.paired) charts.push(pairedChart(variable));
      if (hasValues(plottedRaw)) {
        charts.push(timeSeries(chartVariable, plottedRaw, true));
        hasTimeline = true;
      }
      if (spatialPoints.length) charts.push(spatial(variable, spatialPoints, coastline));
      if (bins.length) charts.push(distribution(variable, bins));
      if (hasValues(plottedTrend)) {
        const trendChart = timeSeries(chartVariable, plottedTrend);
        if (showRaw) charts.push(trendChart);
        else charts.unshift(trendChart);
        hasTimeline = true;
      }
      const changes = !resolution && plottedTrend.length > 1 && !raw.length && !variable.series_only
        ? periodBars(variable, plottedTrend) : null;
      if (changes) charts.push(changes);
      for (const cleanup of view.cleanups) cleanup();
      for (const child of [...container.children]) if (child !== controls) child.remove();
      if (timeControls && !hasTimeline) {
        container.append(element("p", "No observations in this range at the selected resolution.", "chart-time-empty"));
      }
      const source = variable.comparison_source;
      if (source && hasTimeline) {
        const {unit} = variable;
        const entries = [
          [trend, plottedTrend, variable.series_title, variable.series_note],
          ...comparisons.map((descriptor, index) => [descriptor, comparisonTraces[index].series,
            comparison.traces[index].label, comparison.note]),
          [deltas, plottedDifference, difference?.coverage ? "Coverage difference (A − B)" : "Median difference (A − B)", difference?.note],
        ];
        if (hasValues(plottedRaw)) {
          for (const reference of [false, true]) {
            const matches = row => Boolean(row.reference) === reference;
            entries.push([{...records, rows: records.rows.filter(matches)}, plottedRaw.filter(matches),
              reference ? source.reference || "Reference record" : source.record || variable.raw_title,
              variable.raw_note, variable.raw_connect]);
          }
        }
        const choices = entries.flatMap(([descriptor, plotted, title, note, connect], index) => hasValues(plotted) ? [{
          id: JSON.stringify([source.key, index, selection.from, selection.through]),
          label: [...new Set([source.label, title].filter(Boolean))].join(" · "),
          unit, note, native: descriptor.native, resolution, connect: connect ?? true,
          descriptor, selection,
        }] : []);
        if (choices.length) container.append(comparisonActions(source.collection, choices));
      }
      container.append(...charts.map(item => item.figure));
      view.charts = charts;
      view.cleanups = charts.map(item => item.mount());
      for (const item of charts) {
        item.saver?.setSource(sourceUrl);
        item.setMonth(view.month, view.baseline);
      }
      variable.onTimeSelection?.(view.timeline);
    }
    container.replaceChildren(...(controls ? [controls] : []));
    active.set(container, view);
    const linked = new URLSearchParams(location.search);
    if (timeControls && chartView && linked.get("chartView") === chartView) timeControls.restore(linked);
    else render({from: -Infinity, through: Infinity, resolution: ""});
  };

  window.setObservationChartMonth = (container, month, baseline) => {
    const view = active.get(container);
    if (!view) return;
    view.month = month;
    view.baseline = baseline;
    for (const chart of view.charts) chart.setMonth(month, baseline);
  };

  window.observationChartTimeline = container => active.get(container)?.timeline;
})();

(() => {
  const leaveDelay = 160;
  const mouse = event => event.pointerType === "mouse";
  const popup = document.createElement("div");
  if (typeof popup.showPopover !== "function") return;
  popup.className = "hover-select-options";
  popup.setAttribute("popover", "manual");
  popup.setAttribute("aria-hidden", "true");
  let active;
  let closing;

  function closeOptions() {
    clearTimeout(closing);
    observer.disconnect();
    if (!active) return;
    active = undefined;
    popup.hidePopover();
    popup.remove();
  }

  function showOptions(select) {
    const anchor = select.getBoundingClientRect();
    if (select.matches(":disabled") || !anchor.width || !anchor.height) {
      closeOptions();
      return;
    }
    const list = document.createDocumentFragment();
    let group;
    for (const option of select.options) {
      const parent = option.parentElement;
      if (option.hidden || parent.hidden) continue;
      if (parent !== select && parent !== group) {
        group = parent;
        const heading = document.createElement("p");
        heading.textContent = group.label;
        list.append(heading);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.textContent = option.label;
      button.disabled = option.disabled || parent.disabled;
      button.setAttribute("aria-pressed", String(option.selected));
      button.addEventListener("click", () => {
        closeOptions();
        if (!select.contains(option) || option.selected || select.matches(":disabled")) return;
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event("input", {bubbles: true}));
        select.dispatchEvent(new Event("change", {bubbles: true}));
      });
      list.append(button);
    }
    if (!list.querySelector("button:not(:disabled)")) {
      closeOptions();
      return;
    }
    popup.replaceChildren(list);
    popup.style.minWidth = `min(${anchor.width}px, 28rem, calc(100vw - 1rem))`;
    popup.style.maxHeight = "";
    if (!popup.matches(":popover-open")) popup.showPopover();
    const roomBelow = document.documentElement.clientHeight - anchor.bottom - 8;
    const roomAbove = anchor.top - 8;
    const below = roomBelow >= popup.offsetHeight || roomBelow >= roomAbove;
    popup.style.maxHeight = `${Math.max(0, Math.min(popup.offsetHeight, below ? roomBelow : roomAbove))}px`;
    const limit = document.documentElement.clientWidth - popup.offsetWidth - 8;
    popup.style.left = `${Math.max(8, Math.min(anchor.left, limit))}px`;
    popup.style.top = `${below ? anchor.bottom : anchor.top - popup.offsetHeight}px`;
    const checked = popup.querySelector('[aria-pressed="true"]');
    popup.scrollTop = checked ? Math.max(0, checked.offsetTop + checked.offsetHeight - popup.clientHeight) : 0;
  }

  const observer = new MutationObserver(() => { if (active) showOptions(active); });
  const leaveSelect = event => {
    if (!mouse(event)) return;
    clearTimeout(closing);
    closing = setTimeout(closeOptions, leaveDelay);
  };
  const hoverSelect = ".map-workspace select, select[data-chart-filter]";
  document.addEventListener("pointermove", event => {
    if (!mouse(event) || event.buttons || !(event.target instanceof Element)) return;
    const select = event.target.closest(hoverSelect);
    if (!select || select.multiple || select.size > 1) return;
    clearTimeout(closing);
    if (select === active) return;
    closeOptions();
    active = select;
    (select.closest("details, dialog") || document.body).append(popup);
    showOptions(select);
    if (active) observer.observe(select, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["disabled", "hidden", "label", "selected"],
    });
  });
  document.addEventListener("pointerout", event => {
    if (active && active.contains(event.target) && !active.contains(event.relatedTarget)) leaveSelect(event);
  });
  popup.addEventListener("pointerenter", event => { if (mouse(event)) clearTimeout(closing); });
  popup.addEventListener("pointerleave", leaveSelect);
  popup.addEventListener("mousedown", event => event.preventDefault());
  document.addEventListener("pointerdown", event => { if (!popup.contains(event.target)) closeOptions(); });
  document.addEventListener("keydown", event => { if (event.key === "Escape") closeOptions(); });
  document.addEventListener("toggle", event => {
    if (active && event.target instanceof HTMLDetailsElement && !event.target.open && event.target.contains(active)) {
      closeOptions();
    }
  }, true);
  document.addEventListener("scroll", event => { if (event.target !== popup) closeOptions(); }, true);
  window.addEventListener("resize", closeOptions);
})();
