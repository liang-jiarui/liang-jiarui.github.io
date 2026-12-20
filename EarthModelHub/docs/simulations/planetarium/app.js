(function () {
  'use strict';
  const F = window.EarthFields, G = window.EarthGlobe;
  const $ = id => document.getElementById(id);
  const text = (id, value) => { $(id).textContent = value; };
  const show = (id, visible) => { $(id).hidden = !visible; };
  const pressed = (id, value) => $(id).setAttribute('aria-pressed', String(value));
  const small = () => window.innerWidth <= 760;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const params = new URLSearchParams(location.search);
  const requested = params.get('case');
  const scene = $('scene'), orbit = $('orbit'), slider = $('slider');
  const globe = G.create($('earth'), $('flow'), window.EMH_TERRAIN, params.get('renderer') === 'canvas');
  const original = window.EMH_SAMPLE, era = window.EMH_ERA;
  const isEra = l => era && era.layers.includes(l);
  const spinRate = $('spin-rate');
  const nav = Array.from($('modes').querySelectorAll('button'));
  const modeOf = l => isEra(l) ? 'era' : l.variable === 'Fire CO emissions difference' ? 'fire' :
    ({temperature: 'era', pressure: 'era', balance: 'co', column: 'co', current: 'ocean', sunlight: 'sun'})[l.palette] || l.palette;
  const modes = {
    era: ['ERA5', '#83d8ff', 103, 24],
    fire: ['Wildfire Earth', '#ffa56b', 22, 4],
    co: ['Carbon monoxide', '#f0c98b', -69, 48],
    wind: ['Global wind', '#7cead8', 144, 30],
    ocean: ['Ocean surface', '#86d8ff', -150, 12],
    leaf: ['Plant uptake', '#b4e391', 111, -11],
    sun: ['Day & night', '#ffda91', 24, 17]
  };
  const solar = {
    id: 'solar', label: 'Solar geometry', variable: 'Solar elevation', unit: '°', palette: 'sunlight',
    description: 'Approximate June solstice at a fixed declination of 23.44°. Mean solar time in UTC, without refraction or the equation of time.',
    calendar: 'standard', limits: [-90, 90], soft: 0, cadence: 'instant', cases: [],
    frames: Array.from({length: 96}, (_, i) => ({
      time: '2000-06-21T' + F.pad(i >> 2) + ':' + F.pad((i % 4) * 15) + ':00Z'
    }))
  };
  const camera = {lon: 22, lat: 4, lines: false, sun: null, divider: null, pin: null};
  let checking = false;
  let imported, layer, mode, index, source, playing, windOverlay = false, spinning = !reduced;
  let reference = null, linked = false, zoom = 1, speed = 1, position = 0, frames = [];
  let size = 0, times = [], elapsed = 0, dirty = true, lastTime = 0, lastDraw = 0, toastTimer;
  let returnFocus, wasPlaying, wasRotating, timeseries, seriesKey, previewURL;
  const lastLayer = {}, frameMemory = new WeakMap();
  const speeds = [.5, 1, 2, 4];

  function toast(message, delay) {
    text('toast', message);
    show('toast', true);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => show('toast', false), delay || 3600);
  }

  function flatLayers() {
    return (imported ? imported.layers : []).concat(era ? era.layers : [], original.layers, [solar]);
  }
  function aerosolKind(l) {
    const alias = l.id.split('-')[0].toUpperCase();
    if (['AODVIS', 'AODBC', 'AODPOM', 'AODSOA'].includes(alias)) return alias;
    return alias === 'PM25_SRF' ? 'PM₂.₅' : null;
  }
  function label(l) {
    if (l === solar) return l.label;
    if (isEra(l)) return l.variable;
    if (l.id === 'wind') return 'CESM · Snapshot';
    if (l.id === 'cam-co') return 'Total column';
    if (l.id === 'cam-co-low') return 'Lowest level';
    if (l.id === 'merra-wind') return 'MERRA-2 · 3-hourly';
    if (l === original.layers[0]) return 'GFED4 · Dry matter';
    if (l.variable === 'Fire CO emissions difference') return l.label + ' · Δ source';
    if (aerosolKind(l)) return l.label + ' · ' + (l.palette === 'balance' ? 'Δ' : '') + aerosolKind(l);
    if (l.palette === 'balance') return l.label + (l.id.startsWith('co_srf-') ? ' · Δ surface CO' : ' · Δ column CO');
    if (l.variable === 'Total CO column') return l.label + ' · Column';
    if (l.variable === 'Fire CO emissions') return l.label + (l.cadence === 'monthly' ? ' · Monthly' : ' · Daily');
    return l.label + ' · ' + l.variable + (l.cadence === 'daily' ? ' · Daily' : '');
  }
  function option(select, name, value) {
    select.appendChild(new Option(name, String(value)));
  }

  function pathLocation(point) {
    const part = (v, pos, neg) => Math.abs(v).toFixed(2) + '°' + (v > 0 ? pos : v < 0 ? neg : '');
    return part(point[1], 'N', 'S') + '  ' + part(point[0], 'E', 'W');
  }

  function paired() {
    if (layer === solar) return [];
    return source.layers.filter(l => l !== layer && F.comparable(l, layer));
  }

  function windMatch() {
    if (source !== original || layer.id !== 'cam-co-low') return null;
    return original.layers.find(l => l.id === 'wind' && l.frames[0].time === frames[index].time &&
      l.calendar === layer.calendar && l.grid.lon.join() === layer.grid.lon.join() &&
      l.grid.lat.join() === layer.grid.lat.join()) || null;
  }

  function movingField() { return (windOverlay || frames[0].b) && !reference; }

  function updatePlay() {
    const canPlay = frames.length > 1 || !!movingField();
    if (!canPlay) playing = false;
    $('play').disabled = !canPlay;
    const name = playing ? 'Pause' : 'Play';
    $('play').title = canPlay ? name + ' (Space)' : 'Single field';
    $('play').setAttribute('aria-label', name);
    $('play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
    $('previous').disabled = $('next').disabled = frames.length === 1;
    pressed('rotate', spinning);
    pressed('grid', camera.lines);
  }

  function stopMotion() {
    spinning = false;
    updatePlay();
  }

  function makeLegend() {
    if (layer === solar) {
      text('variable', 'Illumination');
      text('unit', '21 Jun');
      $('ramp').style.background = 'linear-gradient(90deg,#020912,#204260,#f4c376)';
      $('ticks').textContent = '';
      for (const [i, tag] of ['Night', 'Terminator', 'Day'].entries()) {
        const item = add('span', tag, $('ticks'));
        item.style.left = (i * 50) + '%';
      }
      text('scale-note', 'Approximate solar geometry');
      return;
    }
    const stops = F.colors[layer.palette];
    text('variable', layer.variable);
    text('unit', layer.unit);
    $('ramp').style.background = 'linear-gradient(90deg,' + stops.join(',') + ')';
    $('ticks').textContent = '';
    const count = small() && window.innerWidth < 450 ? 3 : 5;
    const marks = F.marks(layer, count);
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span'), {value, position: frac} = marks[i];
      el.textContent = F.number(value, 3);
      if (i === count - 1 && frames.some(f => f.max > layer.limits[1])) el.textContent += '+';
      if (i === 0 && frames.some(f => f.min < layer.limits[0])) el.textContent = '≤' + el.textContent;
      el.style.left = (frac * 100) + '%';
      $('ticks').appendChild(el);
    }
    if (!isEra(layer)) text('scale-note', layer.soft ? 'Nonlinear scale · asinh' : 'Linear scale');
  }

  function updateMetric() {
    const f = frames[index];
    const total = !!layer.totalUnit, negative = layer.palette === 'balance';
    const value = negative && Math.abs(f.min) > Math.abs(f.max) ? f.min : f.max;
    text('metric-label', isEra(layer) ? 'Display grid maximum' : total ? 'Global total this ' + (layer.cadence === 'monthly' ? 'month' : 'day') :
      (mode === 'sun' ? 'Subsolar point' : negative ? 'Largest absolute change' : 'Global maximum'));
    text('metric', mode === 'sun' ? '23.44°N' : F.number(total ? f.total : value, 4));
    text('metric-unit', mode === 'sun' ? Math.abs(camera.sun[0]).toFixed(1) + '°' + (camera.sun[0] < 0 ? 'W' : 'E') :
      total ? layer.totalUnit : layer.unit);
    show('breakdown', !!layer.components);
    show('mobile-total', !!layer.components && $('choose').hidden);
    if (layer.components) text('mobile-total', F.number(f.total, 4) + ' ' + layer.totalUnit + ' ›');
  }

  function updateClock() {
    const stamp = frames[index].time;
    text('time', mode === 'sun' ? stamp.slice(11, 16) + ' UTC' : F.dateLabel(stamp));
    const daily = layer.cadence === 'daily', monthly = layer.cadence === 'monthly';
    const desc = mode === 'sun' ? '21 Jun · Solar cycle' :
      frames.length === 1 ? (movingField() ? 'Particle motion · Fixed field' :
        monthly ? 'Monthly mean · One field' : daily || layer.cadence === 'mean' ? 'Sample mean' : 'Single snapshot') :
      (monthly ? 'Monthly' : daily ? 'Daily' : layer.cadence === 'mean' ? 'Interval means' : 'UTC snapshots') +
      ' · ' + (index + 1) + ' / ' + frames.length;
    const gap = index + 1 < frames.length && layer.cadence === 'instant' ?
      (F.clock(frames[index + 1].time, layer.calendar).seconds - F.clock(stamp, layer.calendar).seconds) / 3600 : 0;
    text('cadence', gap > 6 ? 'Next frame in ' + F.number(gap) + ' model hours' : desc);
    if (isEra(layer)) {
      text('scale-note', frames[index].sampleHours ? 'Monthly mean · 6-hourly samples' : 'Monthly mean · CDS');
    }
    text('fixed', movingField() ? 'Flow speed is illustrative' : 'One model field');
    const loadSeries = frames.length === 1 && mode === 'co' && !movingField();
    show('fixed', frames.length === 1 && !loadSeries);
    show('load-series', loadSeries);
    show('timeline', frames.length > 1);
    show('speed', frames.length > 1 || !!movingField());
    show('previous', frames.length > 1);
    show('next', frames.length > 1);
    show('play', frames.length > 1 || !!movingField());
    $('progress').style.width = 100 * position + '%';
    const bars = $('trend').children;
    if (bars.length) {
      const previous = $('trend').querySelector('.active');
      if (previous) previous.classList.remove('active');
      if (bars[index]) bars[index].classList.add('active');
    }
    slider.value = String(Math.round(position * 10000));
    slider.setAttribute('aria-valuetext', F.dateLabel(stamp));
    Array.from($('dates').children).forEach(el => el.classList.toggle('active', Number(el.dataset.i) === index));
    updatePlay();
  }

  function ticks() {
    $('dates').textContent = '';
    if (frames.length < 2) return;
    const width = $('timeline').clientWidth || window.innerWidth * .5;
    const monthly = layer.cadence === 'monthly';
    const singleYear = monthly && frames.length <= 12;
    const count = Math.min(singleYear ? 12 : 8, Math.max(2, Math.floor(width / (singleYear ? 22 : 70))), frames.length);
    let prev = -1;
    for (let i = 0; i < count; i++) {
      const idx = i === count - 1 ? frames.length - 1 : closest(i / (count - 1));
      if (prev === idx) continue;
      prev = idx;
      const el = document.createElement('span'), stamp = frames[idx].time;
      el.textContent = mode === 'sun' ? stamp.slice(11, 16) : monthly ?
        (frames.length <= 12 ? F.months[+stamp.slice(5, 7) - 1] : stamp.slice(0, 7)) :
        (frames[0].time.slice(0, 10) === frames[frames.length - 1].time.slice(0, 10) ?
          stamp.slice(11, 16) : F.dateLabel(stamp, true).split(' ·')[0]);
      el.style.left = times[idx] * 100 + '%';
      el.dataset.i = idx;
      el.classList.toggle('active', idx === index);
      $('dates').appendChild(el);
    }
  }

  function trend() {
    const plot = $('trend'), visible = layer.totalUnit && frames.length > 1 && frames.length <= 90;
    plot.textContent = '';
    show('trend', !!visible);
    $('timeline').classList.toggle('has-trend', !!visible);
    if (!visible) return;
    const peak = Math.max.apply(null, frames.map(f => f.total)) || 1;
    plot.setAttribute('aria-label', 'Bar height shows global totals in ' + layer.totalUnit);
    frames.forEach((f, i) => {
      const el = document.createElement('span');
      el.style.height = (100 * f.total / peak) + '%';
      el.style.left = (100 * times[i]) + '%';
      el.style.width = Math.min(2.8, 65 / frames.length) + '%';
      plot.appendChild(el);
    });
  }

  function closest(t) {
    let lo = 0, hi = times.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (t < times[mid]) hi = mid;
      else lo = mid;
    }
    return t - times[lo] < times[hi] - t ? lo : hi;
  }

  function compareFields() {
    const partners = paired();
    const fields = [layer].concat(partners);
    const left = $('reference'), right = $('current');
    left.textContent = right.textContent = '';
    for (let j = 0; j < fields.length; j++) {
      const l = fields[j];
      if (j > 0) option(left, l.label + ' · Linked', 'link-' + j);
      l.frames.forEach((f, i) => {
        const desc = (partners.length ? l.label + ' · ' : '') + F.dateLabel(f.time);
        option(left, desc, j + '-' + i);
        if (j === 0) option(right, desc, i);
      });
    }
    right.value = String(index);
    if (reference) left.value = linked ? 'link-' + fields.indexOf(reference.layer) :
      fields.indexOf(reference.layer) + '-' + reference.index;
  }

  function changeCompare(on) {
    if (on) {
      playing = false;
      stopMotion();
      const partner = paired()[0];
      linked = !!partner;
      reference = partner ? {layer: partner, index} :
        {layer, index: (index + Math.floor(frames.length / 2)) % frames.length};
      camera.divider = .5;
      $('swipe').querySelector('input').value = 50;
      $('seam').style.left = '50%';
      compareFields();
    } else {
      reference = null;
      linked = false;
      camera.divider = null;
    }
    pressed('compare', on);
    show('swipe', on);
    show('choices', on);
    scene.classList.toggle('comparing', on);
    setFrame(index);
    resize();
  }

  function updateCompare() {
    if (!reference) return;
    if (linked) reference.index = index;
    $('current').value = String(index);
    const l = reference.layer, idx = reference.index;
    const same = l === layer, sameTime = idx === index;
    function side(view, i) {
      const date = F.dateLabel(view.frames[i].time, true);
      return same ? date : view.label + (sameTime ? '' : ' · ' + date);
    }
    text('left-label', side(l, idx));
    text('right-label', side(layer, index));
  }

  function view() { return layer === solar ? null : F.read(layer, index); }
  function other() { return reference ? F.read(reference.layer, reference.index) : null; }
  function setFrame(i, advance) {
    index = (i + frames.length) % frames.length;
    frameMemory.set(layer, index);
    position = times[index];
    camera.sun = mode === 'sun' ? [F.wrap(180 - index * 3.75), 23.44] : null;
    updateCompare();
    const wind = windMatch();
    show('wind-overlay', !!wind);
    pressed('wind-overlay', windOverlay);
    globe.set(view(), other(), windOverlay && wind ? F.read(wind, 0) : null, advance);
    updateMetric();
    updateClock();
    probe();
    dirty = true;
  }

  function select(l, keepView, matched) {
    const oldMode = mode;
    layer = l;
    mode = modeOf(l);
    lastLayer[mode] = l;
    source = imported && imported.layers.includes(l) ? imported : isEra(l) ? era : original;
    const description = modes[mode];
    document.documentElement.style.setProperty('--accent', description[1]);
    const aerosol = aerosolKind(l), pm = aerosol === 'PM₂.₅';
    document.querySelector('[data-mode="co"] span').textContent =
      flatLayers().some(aerosolKind) ? 'Transport' : 'CO transport';
    text('title', aerosol ? (pm ? (l.palette === 'balance' ? 'PM₂.₅ change' : 'Surface PM₂.₅') :
      (l.palette === 'balance' ? 'AOD difference' : 'Aerosol depth')) :
      mode === 'co' && l.palette === 'balance' ? 'CO difference' : description[0]);
    text('category', isEra(l) ? 'Reanalysis' : mode === 'fire' ? (l.components ? 'Fire inventory' : 'Fire emissions') :
      mode === 'co' ? (l.palette === 'balance' ? 'Paired experiments' : 'Atmospheric tracer') :
      mode === 'wind' ? 'Atmosphere' : mode === 'ocean' ? (l.palette === 'current' ? 'Circulation' : 'Boundary input') :
      mode === 'leaf' ? 'Land carbon' : 'Solar cycle');
    const sample = source === original;
    const detail = mode === 'sun' ? 'June solstice' : l.id === 'merra-wind' ? '3-hourly input' : sample ?
      (l.cadence === 'monthly' ? 'Monthly · 2000' : 'One-day test') :
      l.frames[0].time.slice(0, 4);
    text('meta', isEra(l) ? F.dateLabel(l.frames[0].time, true) + ' – ' +
      F.dateLabel(l.frames[l.frames.length - 1].time) : l.label + ' · ' + detail);
    const companion = source.layers.find(v => v.id === l.companion);
    nav.forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode));
      const related = companion && btn.dataset.mode === modeOf(companion);
      btn.classList.toggle('related', !!related);
      btn.title = related ? 'Switch to ' + companion.label + ' for the same date and case' : '';
    });
    const choices = flatLayers().filter(item => modeOf(item) === mode);
    show('choose', choices.length > 1);
    $('layers').textContent = '';
    choices.forEach((item, i) => option($('layers'), label(item), i));
    $('layers').value = String(choices.indexOf(l));
    $('layers').onchange = () => {
      const next = choices[Number($('layers').value)];
      if (source.layers.includes(next) && layer.calendar === next.calendar && next.cadence === layer.cadence) {
        const current = next.frames.findIndex(f => f.time === frames[index].time);
        if (current >= 0) frameMemory.set(next, current);
      }
      select(next, true);
    };
    frames = layer.frames;
    const stamps = frames.map(f => F.clock(f.time, l.calendar).seconds);
    const span = stamps[stamps.length - 1] - stamps[0] || 1;
    times = stamps.map((t, i) => l.cadence === 'monthly' ? i / Math.max(1, frames.length - 1) : (t - stamps[0]) / span);
    reference = null;
    linked = false;
    camera.divider = null;
    scene.classList.remove('comparing');
    pressed('compare', false);
    show('choices', false);
    show('swipe', false);
    show('compare', l !== solar && (frames.length > 1 || paired().length > 0));
    show('peak', l !== solar);
    $('peak').title = l.palette === 'temperature' ? 'Center on the warmest cell' : 'Center on the largest magnitude';
    windOverlay = source === original && l.id === 'cam-co-low' && !reduced;
    playing = !reduced && !isEra(l) && (!!frames[0].b || mode === 'sun' || windOverlay);
    elapsed = 0;
    if (!keepView || (oldMode !== mode && !matched)) {
      camera.lon = description[2];
      camera.lat = description[3];
      if (l.id.indexOf('cam-co') === 0) { camera.lon = 82; camera.lat = 27; }
      camera.pin = null;
      zoom = 1;
    }
    const first = frameMemory.has(l) ? frameMemory.get(l) :
      (isEra(l) ? frames.length - 1 : mode === 'sun' ? 28 : frames.length === 12 && sample ? 6 : 0);
    trend();
    setFrame(first);
    resize();
  }

  function resize(zoomOnly = false) {
    if (!layer || scene.offsetWidth < 1 || scene.offsetHeight < 1) return;
    const w = scene.clientWidth, h = scene.clientHeight;
    const mobile = small(), compact = window.innerHeight <= 750;
    const reserved = (compact ? 171 : 198) + (reference ? 39 : 0);
    const width = mobile ? w * .99 : w * (w < 950 ? .61 : .655);
    size = Math.max(130, Math.min(width, mobile ? h - reserved : h * 1.015)) * zoom;
    $('stage').style.setProperty('--size', size + 'px');
    globe.resize(size);
    if (!zoomOnly) {
      G.stars($('stars'));
      makeLegend();
      ticks();
    }
    $('zoom-in').disabled = zoom >= 3.8;
    $('zoom-out').disabled = zoom <= .7;
    draw(0);
  }

  function draw(dt, overlayOnly) {
    globe.draw(camera, dt, overlayOnly);
    text('view-position', pathLocation([camera.lon, camera.lat]));
    dirty = false;
  }

  function series(cell) {
    if (seriesKey && seriesKey.layer === layer && seriesKey.cell === cell) return timeseries;
    seriesKey = {layer, cell};
    timeseries = frames.map((f, i) => F.read(layer, i).values[cell]);
    return timeseries;
  }

  function plot(values) {
    const canvas = $('series'), ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const good = values.filter(Number.isFinite);
    if (!good.length) return;
    const min = Math.min.apply(null, good), max = Math.max.apply(null, good);
    const x = i => 6 + times[i] * (w - 12);
    const y = i => min === max ? h / 2 : h - 7 - (values[i] - min) / (max - min) * (h - 14);
    ctx.strokeStyle = modes[mode][1];
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < values.length; i++) {
      if (Number.isFinite(values[i])) {
        if (pen) ctx.lineTo(x(i), y(i)); else ctx.moveTo(x(i), y(i));
        pen = true;
      } else pen = false;
    }
    ctx.stroke();
    if (Number.isFinite(values[index])) {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x(index), y(index), 5, 0, Math.PI * 2);
      ctx.fill();
    }
    canvas.title = 'Range ' + F.number(min) + ' to ' + F.number(max) + ' ' + layer.unit;
  }

  function probe() {
    const point = camera.pin;
    show('probe', !!point);
    show('hint', !point);
    show('view-position', !point);
    if (!point) return;
    const hasSeries = layer !== solar && frames.length > 1;
    show('series', hasSeries);
    if (layer === solar) {
      const sun = F.project(camera.sun[0], camera.sun[1], {lon: point[0], lat: point[1]});
      text('position', pathLocation(point));
      text('reading', 'Solar elevation ' + (Math.asin(F.clamp(sun[2], -1, 1)) / F.DEG).toFixed(1) + '°');
      return;
    }
    const i = F.nearest(layer.grid, point[0], point[1]);
    text('position', pathLocation(F.location(layer.grid, i)));
    $('position').title = 'Grid cell center';
    function value(v) {
      return Number.isFinite(v) ? '≈ ' + F.number(v, 4) + ' ' + layer.unit : 'No data';
    }
    const field = view();
    let message = value(field.values[i]);
    if (reference) {
      message = 'Left  ' + value(other().values[i]) + '\nRight  ' + message;
    } else if (field.b && Number.isFinite(field.values[i])) {
      message += '\nE  ' + F.number(field.a[i]) + '    N  ' + F.number(field.b[i]);
    }
    text('reading', message);
    if (hasSeries) plot(series(i));
  }

  function pin(point) {
    stopMotion();
    if (point && layer.grid) point = F.location(layer.grid, F.nearest(layer.grid, point[0], point[1]));
    camera.pin = point;
    probe();
    dirty = true;
  }

  function focusPeak() {
    const v = view(), point = F.location(layer.grid, v.peak);
    playing = false;
    camera.lon = point[0];
    camera.lat = point[1];
    pin(point);
  }

  function changeZoom(value, x, y, anchor) {
    const next = F.clamp(value, .7, 3.8);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const rect = orbit.getBoundingClientRect();
      const ratio = zoom / next;
      const px = ((x - rect.left) / rect.width - .5) / G.radius;
      const py = (.5 - (y - rect.top) / rect.height) / G.radius;
      const point = anchor === undefined ? F.unproject(px, py, camera) : anchor;
      Object.assign(camera, F.anchoredCamera(point, px * ratio, py * ratio, camera));
    }
    zoom = next;
    resize(true);
  }

  function reset() {
    const isCam = layer.id.indexOf('cam-co') === 0;
    camera.lon = isCam ? 82 : modes[mode][2];
    camera.lat = isCam ? 27 : modes[mode][3];
    camera.pin = null;
    probe();
    changeZoom(1);
  }

  function manualFrame(i) {
    playing = false;
    elapsed = 0;
    setFrame(i);
  }
  function togglePlay() {
    if ($('play').disabled) return;
    playing = !playing;
    elapsed = 0;
    updatePlay();
  }
  function chooseMode(key) {
    const companion = source.layers.find(l => l.id === layer.companion && modeOf(l) === key);
    if (companion) {
      const target = F.matchingFrame(frames[index].time, companion, frameMemory.get(companion));
      if (target >= 0) {
        frameMemory.set(companion, target);
        select(companion, true, true);
        toast('Same experiment · ' + companion.label + ' · ' + F.dateLabel(frames[index].time));
        return;
      }
    }
    const items = flatLayers().filter(l => modeOf(l) === key);
    const item = lastLayer[key] || (key === 'wind' && !imported ? items.find(l => l.frames.length > 1) : null) || items[0];
    if (item) select(item, true);
    else importPanel();
  }
  nav.forEach(b => { b.onclick = () => chooseMode(b.dataset.mode); });
  $('previous').onclick = () => manualFrame(index - 1);
  $('next').onclick = () => manualFrame(index + 1);
  $('play').onclick = togglePlay;
  $('speed').onclick = () => {
    speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
    text('speed', speed + '×');
  };
  slider.max = '10000';
  slider.oninput = () => manualFrame(closest(Number(slider.value) / 10000));
  function hoverTime(event) {
    const bounds = $('track').getBoundingClientRect();
    const i = closest(F.clamp((event.clientX - bounds.left) / bounds.width, 0, 1));
    const f = frames[i], note = $('timeline-note');
    note.textContent = F.dateLabel(f.time) + (layer.totalUnit ? '  ·  ' + F.number(f.total, 4) + ' ' + layer.totalUnit : '');
    note.style.left = F.clamp(times[i] * bounds.width, 74, bounds.width - 74) + 'px';
    note.hidden = false;
  }
  slider.onpointermove = hoverTime;
  slider.onpointerleave = slider.onpointerup = () => show('timeline-note', false);
  slider.onkeydown = e => {
    if (['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      manualFrame(index + (e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1));
    }
  };
  $('zoom-in').onclick = () => changeZoom(zoom * 1.24);
  $('zoom-out').onclick = () => changeZoom(zoom / 1.24);
  $('reset').onclick = reset;
  $('grid').onclick = () => { camera.lines = !camera.lines; updatePlay(); dirty = true; };
  $('rotate').onclick = () => { spinning = !spinning; updatePlay(); };
  spinRate.onchange = () => { spinning = true; updatePlay(); };
  $('unpin').onclick = () => pin(null);
  $('peak').onclick = focusPeak;
  $('wind-overlay').onclick = () => {
    windOverlay = !windOverlay;
    playing = windOverlay;
    setFrame(index);
  };
  $('compare').onclick = () => changeCompare(!reference);
  $('reference').onchange = () => {
    const code = $('reference').value.split('-');
    linked = code[0] === 'link';
    reference = linked ? {layer: paired()[Number(code[1]) - 1], index} :
      {layer: [layer].concat(paired())[Number(code[0])], index: Number(code[1])};
    manualFrame(index);
  };
  $('current').onchange = () => manualFrame(Number($('current').value));
  $('swipe').querySelector('input').oninput = e => {
    camera.divider = Number(e.target.value) / 100;
    $('seam').style.left = e.target.value + '%';
    dirty = true;
  };

  // Use the same orthographic transform for the probe and rendered pixels.
  function pick(x, y) {
    const r = orbit.getBoundingClientRect();
    return F.unproject(((x - r.left) / r.width - .5) / G.radius, (.5 - (y - r.top) / r.height) / G.radius, camera);
  }
  const pointers = new Map();
  let drag, pinch, hover, resumeAt = 0;
  function pan(dx, dy) {
    const factor = 1 / (G.radius * size * F.DEG);
    camera.lon = F.wrap(camera.lon - dx * factor);
    camera.lat = F.clamp(camera.lat + dy * factor, -90, 90);
    dirty = true;
  }
  function mouseMove(e) {
    if (pointers.size || e.buttons || e.target !== orbit) { hover = null; return; }
    const {clientX: x, clientY: y} = e;
    if (hover) {
      const dx = x - hover.x, dy = y - hover.y;
      if (dx || dy) {
        pan(dx * .55, dy * .55);
        resumeAt = performance.now() + 1600;
      }
    }
    hover = {x, y};
  }
  orbit.onmouseleave = () => { hover = null; };
  function start(x, y, id) {
    hover = null;
    pointers.set(id, [x, y]);
    stopMotion();
    orbit.classList.add('dragging');
    if (pointers.size === 1) drag = {x, y, lon: camera.lon, lat: camera.lat, moved: false};
    else {
      const a = Array.from(pointers.values());
      pinch = {point: pick((a[0][0] + a[1][0]) / 2, (a[0][1] + a[1][1]) / 2),
        distance: Math.max(1, Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1])), zoom};
      drag = null;
    }
  }
  function move(x, y, id) {
    if (!pointers.has(id)) return;
    pointers.set(id, [x, y]);
    if (pinch && pointers.size === 2) {
      const a = Array.from(pointers.values());
      changeZoom(pinch.zoom * Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) / pinch.distance,
        (a[0][0] + a[1][0]) / 2, (a[0][1] + a[1][1]) / 2, pinch.point);
    } else if (drag) {
      if (Math.hypot(x - drag.x, y - drag.y) > 3) drag.moved = true;
      const factor = 1 / (G.radius * size * F.DEG);
      camera.lon = F.wrap(drag.lon - (x - drag.x) * factor);
      camera.lat = F.clamp(drag.lat + (y - drag.y) * factor, -90, 90);
      dirty = true;
    }
  }
  function end(x, y, id, cancel) {
    if (!pointers.has(id)) return;
    pointers.delete(id);
    if (pinch && pointers.size === 1) {
      const [px, py] = pointers.values().next().value;
      drag = {x: px, y: py, lon: camera.lon, lat: camera.lat, moved: true};
      pinch = null;
    }
    if (!pointers.size) {
      if (!cancel && drag && !drag.moved) pin(pick(x, y));
      drag = pinch = null;
      orbit.classList.remove('dragging');
    }
  }
  if (window.PointerEvent) {
    orbit.onpointerdown = e => {
      if (e.target.tagName === 'INPUT' || e.button !== 0) return;
      orbit.setPointerCapture(e.pointerId);
      start(e.clientX, e.clientY, e.pointerId);
    };
    orbit.onpointermove = e => {
      if (e.pointerType === 'mouse' && !pointers.size) mouseMove(e);
      else move(e.clientX, e.clientY, e.pointerId);
    };
    orbit.onpointerup = e => end(e.clientX, e.clientY, e.pointerId);
    orbit.onpointercancel = e => end(0, 0, e.pointerId, true);
  } else {
    orbit.onmousemove = mouseMove;
    orbit.onmousedown = e => { if (e.target.tagName !== 'INPUT') start(e.clientX, e.clientY, 0); };
    window.addEventListener('mousemove', e => move(e.clientX, e.clientY, 0));
    window.addEventListener('mouseup', e => end(e.clientX, e.clientY, 0));
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      orbit.addEventListener(type, e => {
        if (e.target.tagName === 'INPUT') return;
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) {
          const action = type === 'touchstart' ? start : type === 'touchmove' ? move : end;
          action(t.clientX, t.clientY, t.identifier, type === 'touchcancel');
        }
      }, {passive: false});
    }
  }
  // Safari reports trackpad pinches as gesture events. Touch pinches use the
  // pointer midpoint above, while Chromium and Firefox send a Ctrl-wheel.
  let gesture;
  orbit.addEventListener('gesturestart', e => {
    e.preventDefault();
    if (pointers.size) return;
    stopMotion();
    gesture = {zoom, rotation: 0};
  });
  orbit.addEventListener('gesturechange', e => {
    e.preventDefault();
    if (!gesture || pointers.size) return;
    const rotation = e.rotation || 0;
    camera.lon = F.wrap(camera.lon - (rotation - gesture.rotation));
    gesture.rotation = rotation;
    changeZoom(gesture.zoom * (e.scale || 1), e.clientX, e.clientY);
  });
  orbit.addEventListener('gestureend', () => { gesture = null; });
  orbit.addEventListener('wheel', e => {
    e.preventDefault();
    if (gesture) return;
    stopMotion();
    hover = null;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size : 1;
    if (!e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
      pan(-(e.deltaX || e.deltaY) * unit, 0);
    } else {
      const sensitivity = e.ctrlKey ? .01 : .0025;
      changeZoom(zoom * Math.exp(-F.clamp(e.deltaY * unit, -150, 150) * sensitivity), e.clientX, e.clientY);
    }
  }, {passive: false});
  orbit.ondblclick = e => { if (e.target.tagName !== 'INPUT') changeZoom(zoom * 1.45, e.clientX, e.clientY); };

  window.addEventListener('keydown', e => {
    if (!$('overlay').hidden) {
      if (e.key === 'Escape') closePanel();
      if (e.key === 'Tab') {
        const items = $('panel').querySelectorAll('button, a, summary, select');
        const end = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === items[0] || document.activeElement === $('panel'))) {
          e.preventDefault(); end.focus();
        } else if (!e.shiftKey && document.activeElement === end) {
          e.preventDefault(); items[0].focus();
        }
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || ['SELECT', 'INPUT'].includes(e.target.tagName)) return;
    if (e.key === 'Escape') {
      if (camera.pin) pin(null);
      else if (reference) changeCompare(false);
    } else if (e.key === 'r' || e.key === 'R') reset();
    else if (e.key === 'g' || e.key === 'G') $('grid').click();
    else if (e.key === '+' || e.key === '=') $('zoom-in').click();
    else if (e.key === '-') $('zoom-out').click();
    else if (e.key === ' ' && !['BUTTON', 'A'].includes(e.target.tagName)) {
      e.preventDefault(); togglePlay();
    } else if (e.key === 'Enter' && e.target === orbit) pin([camera.lon, camera.lat]);
    else if (e.key.indexOf('Arrow') === 0 && !['BUTTON', 'A'].includes(e.target.tagName)) {
      e.preventDefault(); stopMotion();
      if (e.key === 'ArrowLeft') camera.lon = F.wrap(camera.lon - 6 / zoom);
      if (e.key === 'ArrowRight') camera.lon = F.wrap(camera.lon + 6 / zoom);
      if (e.key === 'ArrowUp') camera.lat = F.clamp(camera.lat + 6 / zoom, -90, 90);
      if (e.key === 'ArrowDown') camera.lat = F.clamp(camera.lat - 6 / zoom, -90, 90);
      dirty = true;
    }
  });


  // All imported text is inserted as text, including labels, case IDs and source names.
  function add(tag, content, parent) {
    const el = document.createElement(tag);
    el.textContent = content;
    (parent || $('panel-body')).appendChild(el);
    return el;
  }
  function action(label, fn, primary) {
    const el = add('button', label);
    el.className = 'button' + (primary ? ' primary' : '');
    el.onclick = fn;
    return el;
  }
  function panel(title) {
    if ($('overlay').hidden) {
      wasPlaying = playing;
      wasRotating = spinning;
      playing = spinning = false;
      returnFocus = document.activeElement;
    }
    $('panel').classList.remove('wide');
    text('panel-title', title);
    text('panel-body', '');
    show('overlay', true);
    $('panel').scrollTop = 0;
    $('panel').focus();
  }
  function closePanel() {
    if ($('overlay').hidden) return;
    show('overlay', false);
    if (previewURL) {
      URL.revokeObjectURL(previewURL);
      previewURL = null;
    }
    text('panel-body', '');
    playing = wasPlaying;
    spinning = wasRotating;
    if (returnFocus && returnFocus.focus) returnFocus.focus();
    updatePlay();
  }
  function caseLink(id) {
    if ($('gallery').hidden) { add('code', id); return; }
    const link = add('a', id);
    link.href = $('gallery').getAttribute('href') + '?case=' + encodeURIComponent(id);
  }
  function sourcePanel() {
    panel('Sources & methods');
    add('h3', layer.variable + ' · ' + layer.label);
    add('p', F.dateLabel(frames[index].time) + ' · ' + layer.calendar + ' calendar');
    add('p', layer.description);
    if (layer.companion) add('p', 'The dot on the layer bar marks a matching field from the same run. Switch between fire sources and CO transport to keep the same date and camera. A daily source describes that day’s input. Transport can include emissions from preceding days.');
    if (windOverlay) add('p', 'The wind overlay uses the co-located CESM lowest-level wind snapshot at the same model time. The moving particles illustrate the wind, not a simulated plume trajectory.');
    if (layer !== solar) {
      const frame = frames[index];
      add('p', source.title + '. ' + source.method);
      if (source === original && mode === 'fire') add('p', 'FireEarth input inventory, independent of the December 1999 test. The six fire categories sum to the original total before rounding.');
      if (reference) add('p', 'Left view · ' + reference.layer.label + ' · ' + F.dateLabel(reference.layer.frames[reference.index].time));
      const cases = new Set(layer.cases.concat(reference ? reference.layer.cases : []));
      if (cases.size) {
        add('h3', 'Gallery cases');
        cases.forEach(caseLink);
      }
      add('h3', 'Grid and precision');
      add('p', layer.grid.lon.length + ' longitudes × ' + layer.grid.lat.length + ' latitudes. ' +
        frame.count.toLocaleString('en-US') + ' valid cells. Range ' + F.number(frame.min, 5) + ' to ' +
        F.number(frame.max, 5) + ' ' + layer.unit + '.');
      const error = frame.a.maxError + (frame.b ? frame.b.maxError : 0);
      add('p', 'Maximum packing error for this frame ≤ ' + (error ? error.toExponential(3) : '0') + ' ' + layer.unit +
        '. Readouts report cell centers. Explicit cell bounds take priority over nearest-center sampling. The globe adds relief, atmospheric lighting and visual smoothing. ' +
        'The figure export uses discrete cells without glow or shading.');
      add('p', (layer.soft ? 'Asinh scale with transition parameter ' + layer.soft : 'Linear scale') +
        '. The color scale is fixed across frames. Values outside the limits use the endpoint colors.');
      if (layer.components) action('View fire types', breakdown);
    }
    add('h3', 'Geographic context');
    add('p', 'Olson 2001 land mask, CAM geopotential and MODIS leaf area on 26 June 2000. Vegetation and topography are stylized.');
    const files = (layer === solar ? [] : source.sources).concat(window.EMH_TERRAIN.sources);
    const details = add('details', '');
    add('summary', 'Files and SHA-256 · ' + files.length, details);
    details.ontoggle = () => {
      if (!details.open || details.children.length > 1) return;
      for (const ref of files) {
        add('p', ref.name, details);
        add('code', ref.sha256, details);
      }
    };
    add('h3', 'Controls');
    add('p', 'Move the mouse over Earth, swipe horizontally, Shift-scroll or use arrow keys to rotate. Scroll vertically or pinch to zoom at the pointer. Drag with one finger on touchscreens. The °/s menu controls rotation independently of playback. Select a point or press Enter on the globe to inspect it. Space controls playback. G shows the grid, R resets the camera and Esc clears the selection.');
    add('p', 'Renderer · ' + (globe.gpu ? 'WebGL' : 'Canvas fallback') + ' · Offline processing');
  }
  function breakdown() {
    panel('Fire types');
    const total = frames[index].total;
    add('h3', F.dateLabel(frames[index].time) + ' · ' + F.number(total, 5) + ' ' + layer.totalUnit);
    add('p', 'Global dry matter burned by GFED4 source category. One teragram equals one million metric tonnes.');
    const pairs = Object.keys(layer.components).map(key => [key, layer.components[key][index]]);
    pairs.sort((a, b) => b[1] - a[1]);
    for (const [key, value] of pairs) {
      const row = add('div', ''), ratio = total ? value / total * 100 : 0;
      row.className = 'row';
      add('span', key, row);
      add('span', F.number(value, 4) + ' Tg · ' + ratio.toFixed(1) + '%', row);
      const bar = add('div', '');
      bar.className = 'meter';
      add('div', '', bar).style.width = F.clamp(ratio, 0, 100) + '%';
    }
    action('Download monthly totals · CSV', () => window.EarthFigure.totals(layer));
  }
  function importPanel() {
    panel('Load model data');
    add('p', 'Choose a Planetarium JSON file from your computer. Data stay in this tab and are cleared when you reload.');
    action('Choose package…', () => $('file').click(), true);
    if (imported) {
      add('h3', imported.title);
      add('p', imported.layers.length + ' fields loaded.');
      action('Remove local package', () => {
        closePanel();
        imported = null;
        Object.keys(lastLayer).forEach(k => delete lastLayer[k]);
        select(flatLayers()[0]);
      });
    }
    if (requested && /^@[\w.-]+(?:\/[\w.-]+){3}$/.test(requested)) {
      add('h3', 'Requested case');
      caseLink(requested);
      if (!flatLayers().some(l => l.cases.includes(requested))) {
        add('p', 'This case is not loaded. The globe currently shows a separate example.');
      }
    }
    add('h3', 'On the model server');
    add('p', 'From the EMH checkout, locate July 2023 CO diagnostics, export available products and verify the package.');
    add('pre', 'python -m src.planetarium inventory\npython -m src.planetarium export --output wildfire.json\npython -m src.planetarium check wildfire.json');
    add('p', 'If the server uses an older checkout, replace “python -m src.planetarium” with “python ~/emh-wildfire.pyz”. Use a Python environment with NumPy, netCDF4 and cftime.');
    add('p', 'Transfer only wildfire.json. Replay snapshots default to 18 UTC. The dot on the layer bar links matched daily sources to the same experiment’s CO field. Use Export → Time–longitude to examine changes within a latitude band.');
    add('p', 'For CAM or EAM histories, use the history command with paired ALL and NoFIRE files. Check the time bounds to distinguish monthly means from daily data.');
  }
  function reportProgress(p) {
    toast('Checking field ' + p.layer + ' of ' + p.count + ' · Frame ' + p.record + ' of ' + p.length, 9000);
  }
  function loadFile(file) {
    if (!file || checking) return;
    if (file.size > 64 * 1024 * 1024) { toast('Choose a package of at most 64 MiB.'); return; }
    checking = true;
    toast('Reading local data…');
    const reader = new FileReader();
    reader.onerror = () => { checking = false; toast('Unable to read this file.'); };
    reader.onload = async () => {
      let data;
      try { data = await F.validateAsync(JSON.parse(reader.result), reportProgress); }
      catch (e) { toast('Could not load this package. ' + e.message, 5800); return; }
      finally { checking = false; }
      closePanel();
      imported = data;
      Object.keys(lastLayer).forEach(k => delete lastLayer[k]);
      const match = requested && data.layers.find(l => l.cases.includes(requested));
      select(match || data.layers[0]);
      toast(requested && !match ? 'Requested case unavailable. Showing ' + layer.label + '.' :
        'Loaded ' + data.title + ' · ' + data.layers.length + ' fields');
    };
    reader.readAsText(file);
  }
  function exportPanel() {
    panel('Export');
    const data = {view: view(), other: other(), geo: globe.geography, source, pin: camera.pin};
    const title = layer.variable + ' · ' + F.dateLabel(frames[index].time);
    add('h3', title);
    if (layer !== solar) {
      $('panel').classList.add('wide');
      const config = add('div', '');
      config.className = 'map-controls';
      function dropdown(caption, name, choices) {
        const wrap = add('label', caption, config), control = add('select', '', wrap);
        control.id = 'map-' + name;
        choices.forEach(([value, label]) => option(control, label, value));
        control.onchange = refresh;
        return control;
      }
      const regions = window.EarthFigure.regions(camera);
      const area = dropdown('Area', 'area', regions.map(region => [region.id, region.label]));
      const layout = frames.length >= 4 ? dropdown('Panels', 'layout', [
        ['view', reference ? 'Compare' : 'Current field'], ['four', 'Four frames']
      ]) : null;
      let section;
      if (layout && layer.latitudeBand) {
        try {
          section = F.section(layer, index);
          option(layout, 'Time–longitude', 'section');
        } catch (err) {
          add('p', 'Time–longitude unavailable. ' + err.message);
        }
      }
      const strides = [1, 2, 3, 4, 6, 7, 12, 24].filter(n => 4 * n <= frames.length);
      const stride = strides.length > 1 ? dropdown('Interval', 'stride', strides.map(n =>
        [n, n === 1 ? 'Consecutive' : 'Every ' + n + ' frames'])) : null;
      const print = ['fire', 'balance'].includes(layer.palette) ? dropdown('Colors', 'palette', [
        ['paper', 'Light paper'], ['globe', 'Dark globe']
      ]) : null;
      const scale = layer.soft ? dropdown('Scale', 'scale', [['asinh', 'Asinh'], ['linear', 'Linear']]) : null;
      const figure = add('img', '');
      const caption = add('p', '');
      let csvAction, csvNote;
      function refresh() {
        const four = layout && layout.value === 'four';
        data.section = layout && layout.value === 'section' ? section : null;
        const deg = x => Math.abs(F.wrap(x)) + '°' + (F.wrap(x) < 0 && x !== 180 ? 'W' : 'E');
        area.parentNode.firstChild.textContent = data.section ? 'Longitude range' : 'Area';
        regions.forEach((r, i) => {
          area.options[i].textContent = data.section && i ? deg(r.west) + ' – ' + deg(r.east) : r.label;
        });
        if (stride) stride.parentNode.hidden = !four;
        data.area = regions.find(r => r.id === area.value);
        data.sequence = four ? window.EarthFigure.sequence(layer, index, stride ? Number(stride.value) : 1) : null;
        data.linear = !!scale && scale.value === 'linear';
        data.paper = !!print && print.value === 'paper';
        data.figure = null;
        const svg = window.EarthFigure.figure(data);
        if (previewURL) URL.revokeObjectURL(previewURL);
        previewURL = URL.createObjectURL(svg.blob);
        figure.src = previewURL;
        figure.alt = data.area.label + ' · ' + title;
        const desc = data.section ? 'Area mean by longitude, computed before packing. ' +
          (section.sameHour ? 'One sample per day at the selected UTC hour. ' : '') :
          four ? 'Four recorded frames of ' + layer.label + ' in time order. ' :
          reference ? 'Both panels use a shared grid and scale. ' : 'One field at the selected time. ';
        csvAction.textContent = data.section ? 'Time–longitude · CSV' : 'Download field · CSV';
        csvNote.textContent = data.section ?
          'The CSV includes all longitudes. Strips with incomplete latitude coverage are blank. The selected longitude range only crops the figure.' :
          'Field CSV covers the full grid for the plotted frames. Cell values are quantized. Use archived data for numerical analysis.';
        caption.textContent = desc + 'PNG · ' + svg.width * 3 + ' × ' + svg.height * 3 +
          (data.section ? ' px. SVG · Editable axes.' : ' px. SVG · Editable axes and coasts.');
      }
      action('Download figure · SVG', () => window.EarthFigure.map(data, 'svg'), true);
      action('Download figure · PNG', () => window.EarthFigure.map(data, 'png'));
      csvAction = action('Download field · CSV', () => data.section ?
        window.EarthFigure.sectionCsv(data) : window.EarthFigure.cells(data));
      if (camera.pin) action('Selected cell history · CSV', () => window.EarthFigure.series(data));
      else add('p', 'Select a grid cell on the globe to export its time series.');
      if (layer.totalUnit) action('Global totals · CSV', () => window.EarthFigure.totals(layer));
      action('Download metadata · JSON', () => window.EarthFigure.metadata(data));
      csvNote = add('p', '');
      refresh();
    }
    action('Save globe view · PNG', () => {
      try {
        globe.resize(size, 2048);
        draw(0);
        window.EarthFigure.snapshot($('earth'), $('flow'), title, layer, reference, camera.divider, frames[index].time);
      } finally {
        globe.resize(size);
        draw(0);
      }
    }, layer === solar);
  }
  $('close').onclick = closePanel;
  $('overlay').onclick = e => { if (e.target === $('overlay')) closePanel(); };
  $('mobile-total').onclick = $('breakdown').onclick = breakdown;
  $('load-series').onclick = importPanel;
  $('sources').onclick = sourcePanel;
  $('import').onclick = importPanel;
  $('export').onclick = exportPanel;
  $('file').onchange = e => { loadFile(e.target.files[0]); e.target.value = ''; };
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); });

  function tick(time) {
    requestAnimationFrame(tick);
    if (checking || document.hidden || !$('overlay').hidden) { lastTime = 0; return; }
    const dt = lastTime ? Math.min(.16, (time - lastTime) / 1000) : 0;
    lastTime = time;
    if (playing && frames.length > 1) {
      const step = layer === solar ? .16 : 1.15;
      const dwell = layer.cadence === 'instant' && index < frames.length - 1 && layer !== solar ?
        (times[index + 1] - times[index]) * (frames.length - 1) * step : step;
      elapsed += dt * speed;
      if (elapsed >= dwell) {
        elapsed -= dwell;
        setFrame(index + 1, index + 1 < frames.length);
      }
    }
    const flow = !!(movingField() && playing);
    if (spinning && time >= resumeAt) {
      camera.lon = F.wrap(camera.lon + dt * Number(spinRate.value));
      dirty = true;
    }
    if ((dirty || flow) && time - lastDraw >= (globe.gpu ? 16 : 42)) {
      draw(flow ? Math.min(.12, (time - lastDraw) / 1000) * speed : 0, !dirty);
      lastDraw = time;
    }
  }

  window.addEventListener('resize', () => resize());
  async function startViewer() {
    const attached = document.getElementById('attached-fields');
    if (attached) {
      checking = true;
      try {
        imported = await F.validateAsync(JSON.parse(attached.textContent), reportProgress);
        show('toast', false);
      } catch (e) {
        toast('Embedded data unavailable. Showing the bundled example. ' + e.message, 7500);
      } finally {
        attached.remove();
        checking = false;
      }
    }
    const selected = flatLayers().find(l => l.cases.includes(requested));
    const initial = params.get('mode') === 'fire' || !era ? original.layers[0] : era.layers[0];
    select(selected || (imported ? imported.layers[0] : initial));
    show('loading', false);
    if (requested && !selected) importPanel();
    requestAnimationFrame(tick);
  }
  startViewer();
})();

