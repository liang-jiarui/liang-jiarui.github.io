/* Shared by the globe, the quantitative map export and the Node regression tests. */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const wrap = x => ((x + 180) % 360 + 360) % 360 - 180;
  const pad = n => String(n).padStart(2, '0');
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const colors = {
    temperature: ['#36225c', '#4e4098', '#335cbe', '#148aca', '#44bfde', '#9be0ec',
      '#e4f4ed', '#f5de95', '#faab59', '#ee593d', '#991636'],
    pressure: ['#3c256d', '#405eae', '#3aa7ce', '#b7e1dd', '#f2dda1', '#ed9550', '#bd4240'],
    fire: ['#152338', '#592e40', '#a52e39', '#e84526', '#ff802c', '#ffc353', '#fff6bf'],
    column: ['#0b1a37', '#243671', '#296e9b', '#31a6ac', '#8bcd99', '#e7db83', '#fff2c1'],
    balance: ['#ccf6ff', '#44b7ed', '#245eaf', '#102237', '#a2382c', '#ff8039', '#ffebab'],
    wind: ['#101934', '#113371', '#1460a1', '#149eaf', '#56ddc2', '#ece379', '#ff7540', '#dd3a52'],
    ocean: ['#152055', '#25569c', '#2986bc', '#5ac4c8', '#cce9bc', '#f9c264', '#e75c44', '#922047'],
    leaf: ['#12282a', '#165453', '#158667', '#6cbc75', '#c9dd79', '#fdf5b4'],
    current: ['#050f21', '#0f3a64', '#0a7a9b', '#30c7bc', '#f1eb9d'],
    sunlight: ['#071327', '#2c4772', '#c27555', '#ffce71', '#fffadb']
  };
  const cache = new Map();
  const nonempty = x => typeof x === 'string' && x.length > 0 && x.length <= 2048;
  const name = x => nonempty(x) && /^[a-zA-Z0-9][\w.-]{0,159}$/.test(x);
  function requireValue(ok, message) {
    if (!ok) throw new Error(message || 'Invalid Planetarium package.');
  }

  function decode(field, n, soft) {
    requireValue(field && Number.isFinite(field.step) && field.step > 0 &&
      Number.isFinite(field.maxError) && field.maxError >= 0 &&
      typeof field.data === 'string' && field.data.length <= Math.ceil(n * 4 / 3) * 4,
      'Invalid field encoding.');
    const s = atob(field.data), values = new Float64Array(n);
    let i = 0, j = 0;
    const word = () => s.charCodeAt(i++) | s.charCodeAt(i++) << 8;
    while (i < s.length && j < n) {
      const q = word();
      if (!q) {
        const count = word();
        requireValue(count > 0, 'Empty zero run.');
        j += count;
      } else if (q === 32768) {
        values[j++] = NaN;
      } else {
        const x = (q > 32767 ? q - 65536 : q) * field.step;
        const v = soft ? soft * Math.sinh(x) : x;
        requireValue(Number.isFinite(v), 'Value outside supported range.');
        values[j++] = v;
      }
    }
    requireValue(j === n && i === s.length, 'Truncated or oversized field.');
    return values;
  }

  function read(layer, index) {
    const frame = layer.frames[index];
    if (cache.has(frame)) return cache.get(frame);
    const n = layer.grid.lon.length * layer.grid.lat.length;
    const a = decode(frame.a, n, layer.soft);
    const b = frame.b ? decode(frame.b, n, layer.soft) : null;
    const values = b ? new Float64Array(n) : a;
    let min = Infinity, max = -Infinity, count = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      if (b) {
        requireValue(Number.isNaN(a[i]) === Number.isNaN(b[i]), 'Vector masks differ.');
        values[i] = Math.hypot(a[i], b[i]);
      }
      if (!Number.isFinite(values[i])) continue;
      const higher = layer.palette === 'temperature' ? values[i] > max :
        Math.abs(values[i]) > Math.abs(values[peak]);
      if (!count || higher) peak = i;
      min = Math.min(min, values[i]);
      max = Math.max(max, values[i]);
      count++;
    }
    const eps = frame.a.maxError + (b ? frame.b.maxError : 0) + 1e-10 * Math.max(1, Math.abs(min), Math.abs(max));
    requireValue(count > 0 && count === frame.count && Math.abs(min - frame.min) <= eps &&
      Math.abs(max - frame.max) <= eps, 'Field statistics do not match the data.');
    const view = {layer, frame, a, b, values, peak, grid: layer.grid};
    if (cache.size >= 4) cache.delete(cache.keys().next().value);
    cache.set(frame, view);
    return view;
  }

  // Allow non-Gregorian model clocks. Elapsed hours, not frame number, control playback.
  function clock(stamp, calendar) {
    const m = /^(\d{4})-(\d\d)(?:-(\d\d)(?:T(\d\d):(\d\d):(\d\d)Z)?)?$/.exec(stamp);
    requireValue(m, 'Invalid time label.');
    const y = +m[1], month = +m[2], day = +(m[3] || 1), hour = +(m[4] || 0),
      minute = +(m[5] || 0), second = +(m[6] || 0);
    const fixed = {noleap: 365, '365_day': 365, all_leap: 366, '366_day': 366, '360_day': 360}[calendar];
    const leap = fixed ? fixed === 366 : y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    const days = fixed === 360 ? Array(12).fill(30) : [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    requireValue(month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1] &&
      hour < 24 && minute < 60 && second < 60, 'Time outside the stated calendar.');
    const doy = days.slice(0, month - 1).reduce((a, b) => a + b, day);
    const before = fixed ? y * fixed : Date.UTC(y, 0, 1) / 86400000;
    return {y, month, day, hour, doy, yearDays: fixed || (leap ? 366 : 365),
      seconds: (before + doy - 1) * 86400 + hour * 3600 + minute * 60 + second};
  }

  function validateStrip(l, frame, view) {
    const [south, north] = l.latitudeBand, grid = l.grid, nx = grid.lon.length;
    const row = frame.longitudeMean, lat = grid.lat;
    requireValue(!view.b && Array.isArray(l.latitudeBand) && l.latitudeBand.length === 2 &&
      l.latitudeBand.every(Number.isFinite) && south >= -90 && north <= 90 && north > south &&
      Array.isArray(row) && row.length === nx, 'Invalid time–longitude diagnostic.');
    const sums = new Float64Array(nx);
    let weight = 0;
    for (let j = 0; j < lat.length; j++) {
      const lo = grid.latBounds ? grid.latBounds[j] : j ? (lat[j] + lat[j - 1]) / 2 : -90;
      const hi = grid.latBounds ? grid.latBounds[j + 1] : j + 1 < lat.length ? (lat[j] + lat[j + 1]) / 2 : 90;
      if (hi <= south || lo >= north) continue;
      const w = Math.sin(Math.min(hi, north) * DEG) - Math.sin(Math.max(lo, south) * DEG);
      weight += w;
      for (let i = 0; i < nx; i++) sums[i] += w * view.values[j * nx + i];
    }
    for (let i = 0; i < nx; i++) {
      const expected = sums[i] / weight;
      requireValue(Number.isNaN(expected) ? row[i] === null : Number.isFinite(row[i]) &&
        Math.abs(row[i] - expected) <= frame.a.maxError + 1e-9 * Math.max(1, Math.abs(expected)),
      'Time–longitude diagnostic differs from the gridded field.');
    }
  }

  // Keep exact record spacing. For a repeated daily sampling window, use the selected
  // UTC hour each day rather than drawing a narrow strip of six consecutive hours.
  function section(layer, selected) {
    const time = layer.frames[selected].time;
    let rows = layer.frames;
    const instant = layer.cadence === 'instant', monthly = layer.cadence === 'monthly';
    const coord = frame => {
      const t = clock(frame.time, layer.calendar);
      return monthly ? t.y * 12 + t.month : t.seconds;
    };
    const interval = frames => frames.slice(1).map((f, i) => coord(f) - coord(frames[i]));
    let spacing = interval(rows);
    if (instant && new Set(spacing).size > 1) {
      const subset = rows.filter(f => f.time.slice(11) === time.slice(11));
      if (subset.length >= 4) {
        rows = subset;
        spacing = interval(rows);
      }
    }
    const step = monthly ? 1 : instant ? Math.min.apply(null, spacing) : 86400;
    const start = coord(rows[0]), slots = rows.map(f => (coord(f) - start) / step);
    const total = slots[slots.length - 1] + 1;
    requireValue(step > 0 && total <= 4096 && slots.every(Number.isInteger), 'Use a shorter, regularly sampled time range.');
    const sameHour = instant && rows.every(f => f.time.slice(11) === time.slice(11));
    return {rows, slots, total, step, sameHour, monthly, instant};
  }

  function* inspect(pack) {
    requireValue(pack && pack.format === 'emh-planetarium/1' && nonempty(pack.title) && nonempty(pack.method),
      'Choose an EMH Planetarium JSON package.');
    requireValue(Array.isArray(pack.layers) && pack.layers.length > 0 && pack.layers.length <= 32 &&
      Array.isArray(pack.sources) && pack.sources.length > 0 && pack.sources.length <= 4096 &&
      pack.sources.every(s => name(s.name) && /^[0-9a-f]{64}$/.test(s.sha256)), 'Missing source metadata.');
    let size = 0;
    const ids = new Set();
    for (const l of pack.layers) {
      requireValue(name(l.id) && !ids.has(l.id) && name(l.group) && l.palette !== 'sunlight' &&
        Object.prototype.hasOwnProperty.call(colors, l.palette) && nonempty(l.unit) && nonempty(l.variable) &&
        nonempty(l.label) && nonempty(l.description) && Array.isArray(l.cases) &&
        l.cases.every(c => nonempty(c) && /^@[\w.-]+(?:\/[\w.-]+){3}$/.test(c)), 'Invalid layer metadata.');
      ids.add(l.id);
      requireValue(Array.isArray(l.limits) && l.limits.length === 2 && l.limits.every(Number.isFinite) &&
        l.limits[0] < l.limits[1] && Number.isFinite(l.soft) && l.soft >= 0, 'Invalid scale.');
      const x = l.grid.lon, y = l.grid.lat;
      const ordered = a => Array.isArray(a) && a.length > 1 &&
        a.every((v, i) => Number.isFinite(v) && (!i || v > a[i - 1]));
      requireValue(ordered(x) && ordered(y) && x.length <= 2880 && y.length <= 1440 &&
        x[0] >= -180 && x[x.length - 1] < 180 && y[0] >= -90 && y[y.length - 1] <= 90,
        'Invalid longitude or latitude grid.');
      for (const key of ['lon', 'lat']) {
        const centers = l.grid[key], edges = l.grid[key + 'Bounds'];
        if (edges === undefined) continue;
        requireValue(ordered(edges) && edges.length === centers.length + 1 &&
          centers.every((v, i) => edges[i] <= v && v <= edges[i + 1]) &&
          (key === 'lat' ? edges[0] === -90 && edges[edges.length - 1] === 90 :
            Math.abs(edges[edges.length - 1] - edges[0] - 360) < 1e-7), 'Invalid cell boundaries.');
      }
      const steps = x.map((v, i) => i ? v - x[i - 1] : v + 360 - x[x.length - 1]);
      requireValue(Math.max.apply(null, steps) <= Math.min.apply(null, steps) * 2.1 &&
        y[0] + 90 <= y[1] - y[0] && 90 - y[y.length - 1] <= y[y.length - 1] - y[y.length - 2],
        'Expected a global grid.');
      const vector = l.palette === 'wind' || l.palette === 'current';
      requireValue(Array.isArray(l.frames) && l.frames.length > 0 && l.frames.length <= 10000 &&
        ['standard', 'gregorian', 'proleptic_gregorian', 'noleap', '365_day', '360_day', '366_day', 'all_leap'].includes(l.calendar),
        'Unsupported calendar or time series.');
      size += x.length * y.length * l.frames.length * (vector ? 2 : 1);
      requireValue(size <= 48000000, 'Split this package into smaller time windows.');
      let last = -Infinity;
      for (let i = 0; i < l.frames.length; i++) {
        const f = l.frames[i], time = clock(f.time, l.calendar).seconds;
        requireValue(time > last && f.time.length === {monthly: 7, daily: 10, instant: 20, mean: 20}[l.cadence]
          && !!f.b === vector && Number.isFinite(f.min) && Number.isFinite(f.max) &&
          (!l.totalUnit || (nonempty(l.totalUnit) && Number.isFinite(f.total))), 'Invalid dates, units or values.');
        last = time;
        const view = read(l, i);
        if (l.latitudeBand !== undefined) validateStrip(l, f, view);
        yield {layer: ids.size, count: pack.layers.length, record: i + 1, length: l.frames.length};
      }
      if (l.components) {
        const keys = Object.keys(l.components);
        requireValue(l.totalUnit && keys.length && keys.length <= 16 && keys.every(k => nonempty(k) && Array.isArray(l.components[k]) &&
          l.components[k].length === l.frames.length && l.components[k].every(Number.isFinite)),
          'Invalid inventory breakdown.');
      }
    }
    for (const l of pack.layers) {
      if (l.companion === undefined) continue;
      const peer = pack.layers.find(v => v.id === l.companion);
      const dates = field => Array.from(new Set(field.frames.map(f => f.time.slice(0, 10)))).join();
      requireValue(peer && peer !== l && peer.companion === l.id && l.cases.length &&
        l.cases.join() === peer.cases.join() && l.calendar === peer.calendar && dates(l) === dates(peer) &&
        sameGrid(l, peer), 'Inconsistent source and transport layers.');
    }
    return pack;
  }

  function validate(pack) {
    const reader = inspect(pack);
    let state = reader.next();
    while (!state.done) state = reader.next();
    return state.value;
  }

  async function validateAsync(pack, update) {
    // Yield between records so a full month of hourly diagnostics does not freeze the page.
    let last = Date.now();
    for (const progress of inspect(pack)) {
      if (Date.now() - last < 28) continue;
      update(progress);
      await new Promise(resolve => setTimeout(resolve, 0));
      last = Date.now();
    }
    return pack;
  }

  // Retain the model hour across a visit to a daily source map. Do not interpolate through gaps.
  function matchingFrame(time, target, previousIndex) {
    const key = time.slice(0, 10);
    const preferred = target.frames[previousIndex] || target.frames[0];
    const best = target.frames.findIndex(f => f.time === key + preferred.time.slice(10));
    return best >= 0 ? best : target.frames.findIndex(f => f.time.slice(0, 10) === key);
  }

  function coordinate(axis, x, periodic) {
    const end = axis.length - 1;
    if (periodic) x = wrap(x);
    if (x < axis[0] || x > axis[end]) {
      if (!periodic) return x < axis[0] ? 0 : end;
      return end + (x + (x < axis[0] ? 360 : 0) - axis[end]) / (360 + axis[0] - axis[end]);
    }
    let lo = 0, hi = end;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (x < axis[mid]) hi = mid;
      else lo = mid;
    }
    return lo + (x - axis[lo]) / (axis[hi] - axis[lo]);
  }

  function cell(grid, axis, x) {
    const centers = grid[axis], edges = grid[axis + 'Bounds'];
    if (!edges) return Math.round(coordinate(centers, x, axis === 'lon')) % centers.length;
    if (axis === 'lon') x = edges[0] + ((x - edges[0]) % 360 + 360) % 360;
    let lo = 0, hi = centers.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (x < edges[mid]) hi = mid;
      else lo = mid;
    }
    return lo;
  }

  function nearest(grid, lon, lat) {
    return cell(grid, 'lat', lat) * grid.lon.length + cell(grid, 'lon', lon);
  }

  function location(grid, i) {
    return [grid.lon[i % grid.lon.length], grid.lat[Math.floor(i / grid.lon.length)]];
  }

  function interpolate(a, grid, x, y) {
    const w = grid.lon.length, j = Math.min(grid.lat.length - 2, Math.floor(y));
    const i = Math.floor(x), k = i + w * j, next = i === w - 1 ? k - w + 1 : k + 1;
    const u = x - i, v = y - j;
    // Do not invent a velocity across missing cells or a coastline.
    return ((1 - u) * a[k] + u * a[next]) * (1 - v) + ((1 - u) * a[k + w] + u * a[next + w]) * v;
  }

  function project(lon, lat, camera) {
    const a = (lon - camera.lon) * DEG, b = lat * DEG, c = camera.lat * DEG, z = Math.cos(a) * Math.cos(b);
    return [Math.sin(a) * Math.cos(b), Math.sin(b) * Math.cos(c) - z * Math.sin(c),
      z * Math.cos(c) + Math.sin(b) * Math.sin(c)];
  }

  function unproject(x, y, camera) {
    const zz = 1 - x * x - y * y;
    if (zz < 0) return null;
    const z = Math.sqrt(zz), b = camera.lat * DEG;
    return [wrap(camera.lon + Math.atan2(x, z * Math.cos(b) - y * Math.sin(b)) / DEG),
      Math.asin(clamp(y * Math.cos(b) + z * Math.sin(b), -1, 1)) / DEG];
  }

  // Keep a geographic point under the pointer as the orthographic radius changes.
  function anchoredCamera(point, x, y, camera) {
    const z2 = 1 - x * x - y * y;
    if (!point || z2 <= 0) return camera;
    const z = Math.sqrt(z2), tilt = Math.atan2(y, z);
    const angle = Math.asin(clamp(Math.sin(point[1] * DEG) / Math.hypot(y, z), -1, 1));
    // Either side of the pole can be visible. Stay on the current side.
    const far = Math.cos((point[0] - camera.lon) * DEG) < 0;
    const pitch = far ? Math.sign(angle) * Math.PI - angle : angle;
    const lat = clamp((pitch - tilt) / DEG, -90, 90);
    const lon = wrap(point[0] - unproject(x, y, {lon: 0, lat})[0]);
    return {lon, lat};
  }

  function ramp(palette, custom) {
    const stops = (custom || colors[palette]).map(s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)));
    const bytes = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) {
      const f = i * (stops.length - 1) / 255, k = Math.min(stops.length - 2, Math.floor(f));
      for (let c = 0; c < 3; c++) bytes[i * 3 + c] = stops[k][c] + (stops[k + 1][c] - stops[k][c]) * (f - k);
    }
    return bytes;
  }

  function scale(layer, custom) {
    const soft = layer.soft, transform = x => soft ? Math.asinh(x / soft) : x;
    const lo = transform(layer.limits[0]), hi = transform(layer.limits[1]);
    const from = u => soft ? soft * Math.sinh(lo + (hi - lo) * u) : lo + (hi - lo) * u;
    return {rgb: ramp(layer.palette, custom), to: x => clamp((transform(x) - lo) / (hi - lo), 0, 1), from};
  }

  // Round legend values first, then place every mark using the actual nonlinear transfer function.
  function marks(layer, count) {
    const map = scale(layer), values = [];
    for (let i = 0; i < count; i++) {
      const x = map.from(i / (count - 1));
      let value = Math.abs(x) < 1e-12 ? 0 : x;
      if (i === 0 || i === count - 1) value = layer.limits[i ? 1 : 0];
      else if (layer.soft && value) {
        const factor = Math.pow(10, Math.floor(Math.log10(Math.abs(value)))) * Math.sign(value);
        const options = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(k => k * factor);
        const dist = n => Math.abs(map.to(n) - i / (count - 1));
        const best = options.reduce((a, b) => dist(a) < dist(b) ? a : b);
        if (dist(best) < .22 / (count - 1)) value = best;
      }
      values.push({value, position: map.to(value)});
    }
    return values;
  }

  function sameGrid(a, b) {
    return ['lon', 'lat', 'lonBounds', 'latBounds'].every(k => (a.grid[k] || []).join() === (b.grid[k] || []).join());
  }

  function comparable(a, b) {
    return a.group === b.group && a.unit === b.unit && a.variable === b.variable &&
      a.palette === b.palette && a.soft === b.soft && a.calendar === b.calendar &&
      a.cadence === b.cadence && a.limits.join() === b.limits.join() &&
      sameGrid(a, b) &&
      a.frames.length === b.frames.length && a.frames.every((f, i) => f.time === b.frames[i].time);
  }

  function dateLabel(stamp, short) {
    const month = months[Number(stamp.slice(5, 7)) - 1], day = stamp.length > 7 ? stamp.slice(8, 10) + ' ' : '';
    const hour = stamp.length > 10 ? ' · ' + stamp.slice(11, stamp.slice(17, 19) === '00' ? 16 : 19) + ' UTC' : '';
    return day + month + (short ? '' : ' ' + stamp.slice(0, 4)) + hour;
  }

  function number(n, digits) {
    if (!Number.isFinite(n)) return 'No data';
    if (Math.abs(n) < 1e-12) return '0';
    const d = digits || 3;
    return Math.abs(n) < 0.001 || Math.abs(n) >= 1e5 ? n.toExponential(d - 1) : String(+n.toPrecision(d));
  }

  const fields = {DEG, clamp, wrap, pad, colors, months, number, decode, read, clock, validate, validateAsync, coordinate,
    cell, nearest, location, interpolate, project, unproject, anchoredCamera, ramp, scale, marks, comparable, matchingFrame, section, dateLabel};
  if (typeof module !== 'undefined' && module.exports) module.exports = fields;
  else root.EarthFields = fields;
})(this);
