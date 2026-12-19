(() => {
  "use strict";

  const rad = Math.PI / 180;
  const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
  const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180;
  const home = {lat: 25, lon: 65, zoom: 1};
  const width = 1440, height = 720;

  // EMH Planetarium stores a south-to-north land mask, a 4-bit leaf index
  // for land pixels only, and a coarser 144 x 96 relief grid.
  function terrain(data, features) {
    const mask = atob(data.land), leaves = atob(data.leaf), relief = atob(data.height);
    const land = i => (mask.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
    // Supplement the coarse mask with island outlines from the station map.
    // Keep the model's inland water instead of filling entire country polygons.
    const islands = [];
    for (const {geometry} of features) {
      const polygons = geometry.type === "MultiPolygon" ? geometry.coordinates : [geometry.coordinates];
      for (const [ring] of polygons) {
        if (ring.some(([lon, lat]) => land(Math.min(height - 1, Math.floor((lat + 90) * 4)) * width +
            Math.min(width - 1, Math.floor((lon + 180) * 4))))) continue;
        islands.push(ring.map(([lng, lat]) => vector({lat, lng})));
      }
    }
    function elevation(x, y) {
      const i = Math.floor(x), j = Math.floor(y);
      const row = k => relief.charCodeAt(k * 144 + i) * (1 - (x - i)) +
        relief.charCodeAt(k * 144 + (i + 1) % 144) * (x - i);
      return row(j) * (1 - (y - j)) + row(Math.min(j + 1, 95)) * (y - j);
    }
    const pixels = new Uint8ClampedArray(width * height * 3);
    let n = 0;
    for (let j = 0; j < height; j++) {
      const y = (j + .5) * 95 / height;
      const polar = clamp((Math.abs((j + .5) / 4 - 90) - 65) / 18, 0, 1);
      for (let i = 0; i < width; i++) {
        const k = j * width + i, p = k * 3;
        const coast = land(i ? k - 1 : k + width - 1) + land(i < width - 1 ? k + 1 : k - width + 1)
          + land(k - width) + land(k + width);
        if (!land(k)) {
          pixels[p] = 8;
          pixels[p + 1] = 38 + coast * 9;
          pixels[p + 2] = 71 + coast * 10;
          continue;
        }
        const byte = leaves.charCodeAt(n >> 1);
        const leaf = ((n++ & 1) ? byte & 15 : byte >> 4) / 15;
        const x = (i + .5) / 10;
        const hill = elevation((x + 143.6) % 144, Math.min(95, y + .26))
          - elevation((x + .4) % 144, Math.max(0, y - .26));
        const shade = 40 * Math.sqrt(elevation(x, y) / 255) + clamp(hill * .6, -25, 25)
          + (coast < 4 ? 28 : 0) + 86 * polar * (1 - leaf);
        pixels[p] = 135 - 108 * leaf + shade;
        pixels[p + 1] = 126 - 38 * leaf + shade;
        pixels[p + 2] = 100 - 30 * leaf + shade;
      }
    }
    return {pixels, islands};
  }

  // Orthographic projection. Cache the inverse and lighting until the
  // latitude or scale changes. A spin then only shifts texture longitudes.
  function earthRenderer(canvas) {
    const ctx = canvas.getContext("2d");
    const sky = [55, 140, 235];
    let cached, image, longitude, row, light, halo;
    return (texture, view, moving) => {
      if (!texture) return;
      const {w, h, cx, cy, r, lat, lon} = view;
      const ratio = Math.min(devicePixelRatio || 1, (moving ? 680 : 1600) / Math.max(w, h));
      const W = Math.round(w * ratio), H = Math.round(h * ratio);
      const key = [W, H, cx, cy, lat, r, ratio].join();
      if (key !== cached) {
        cached = key;
        canvas.width = W;
        canvas.height = H;
        image = ctx.createImageData(W, H);
        longitude = new Float32Array(W * H);
        row = new Float32Array(W * H);
        light = new Float32Array(W * H);
        halo = new Float32Array(W * H);
        const s = Math.sin(lat * rad), c = Math.cos(lat * rad);
        for (let j = 0; j < H; j++) {
          const y = (cy * ratio - j - .5) / (r * ratio);
          for (let i = 0; i < W; i++) {
            const x = (i + .5 - cx * ratio) / (r * ratio), z2 = 1 - x * x - y * y;
            if (z2 <= 0) continue;
            const z = Math.sqrt(z2), k = j * W + i;
            longitude[k] = width * (2.5 + Math.atan2(x, z * c - y * s) / (2 * Math.PI));
            row[k] = clamp(height * (.5 + Math.asin(clamp(y * c + z * s, -1, 1)) / Math.PI) - .5, 0, height - 1);
            light[k] = .61 + .46 * z + .13 * y - .09 * x;
            const edge = 1 - z;
            halo[k] = edge ** 3 * .65 + edge ** 11 * .8;
            image.data[4 * k + 3] = 255 * Math.min(1, z2 * r * ratio * .55);
          }
        }
      }
      const pixels = image.data, source = texture.pixels;
      for (let k = 0; k < row.length; k++) {
        if (!light[k]) continue;
        const x = (longitude[k] + lon * 4 - .5) % width, i = Math.floor(x), j = Math.floor(row[k]);
        const dx = x - i, dy = row[k] - j;
        const p = (j * width + i) * 3;
        const right = i + 1 === width ? p + 3 - width * 3 : p + 3;
        const up = j + 1 === height ? 0 : width * 3;
        for (let b = 0; b < 3; b++) {
          const low = source[p + b] * (1 - dx) + source[right + b] * dx;
          const high = source[p + up + b] * (1 - dx) + source[right + up + b] * dx;
          pixels[4 * k + b] = (low * (1 - dy) + high * dy) * light[k] + sky[b] * halo[k];
        }
      }
      ctx.putImageData(image, 0, 0);
      const project = projection(view, false);
      ctx.save();
      ctx.scale(ratio, ratio);
      ctx.fillStyle = "#5c886d";
      ctx.strokeStyle = "#b3d2bd73";
      ctx.lineWidth = .65;
      ctx.beginPath();
      for (const ring of texture.islands) {
        const first = project(ring[0]);
        if (!first) continue;
        ctx.moveTo(first.x, first.y);
        for (const xyz of ring) {
          const point = project(xyz);
          if (point) ctx.lineTo(point.x, point.y);
        }
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };
  }

  function drawSky(canvas, {cx, cy, r}) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width = canvas.clientWidth, h = canvas.height = canvas.clientHeight;
    let seed = 934;
    const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
    ctx.fillStyle = "#d2e9ff";
    for (let i = 0; i < w * h / 1100; i++) {
      ctx.globalAlpha = .15 + random() * .65;
      ctx.beginPath();
      ctx.arc(random() * w, random() * h, .3 + random() ** 4, 0, 2 * Math.PI);
      ctx.fill();
    }
    // Keep the atmosphere on the sky canvas so it survives PNG export.
    ctx.globalAlpha = 1;
    const glow = ctx.createRadialGradient(cx, cy, Math.max(0, r - 1), cx, cy, r + 140);
    glow.addColorStop(0, "#0b2946");
    glow.addColorStop(.007, "#8cdcff");
    glow.addColorStop(.024, "#3289fc88");
    glow.addColorStop(.12, "#1e6ffe44");
    glow.addColorStop(.42, "#165aca24");
    glow.addColorStop(1, "#165aca00");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  function vector({lat, lng}) {
    const c = Math.cos(lat * rad);
    return [c * Math.cos(lng * rad), c * Math.sin(lng * rad), Math.sin(lat * rad)];
  }

  function projection({lat, lon, w, h, cx, cy, r}, clip = true) {
    const s = Math.sin(lat * rad), c = Math.cos(lat * rad);
    const u = Math.sin(lon * rad), v = Math.cos(lon * rad);
    return ([a, b, z]) => {
      const d = a * v + b * u;
      if (z * s + d * c < 0) return;
      const x = cx + r * (b * v - a * u), y = cy - r * (z * c - d * s);
      if (!clip || x >= 0 && x <= w && y >= 0 && y <= h) return {x, y};
    };
  }

  function graticule(ctx, project, bands = false) {
    function line(points) {
      let connected = false;
      for (const xyz of points) {
        const point = project(xyz);
        if (point) {
          if (connected) ctx.lineTo(point.x, point.y);
          else ctx.moveTo(point.x, point.y);
        }
        connected = Boolean(point);
      }
    }
    ctx.save();
    ctx.beginPath();
    if (!bands) {
      for (let lng = -180; lng < 180; lng += 15) {
        line(Array.from({length: 181}, (_, i) => vector({lat: i - 90, lng})));
      }
      ctx.lineWidth = .8;
      ctx.strokeStyle = "#dbefff50";
    } else {
      ctx.lineWidth = 1.4;
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "#e8faffbd";
    }
    for (let lat = -75; lat <= 75; lat += 15) {
      if (bands && ![-30, 0, 30].includes(lat)) continue;
      line(Array.from({length: 361}, (_, i) => vector({lat, lng: i - 180})));
    }
    ctx.stroke();
    ctx.restore();
  }

  window.createObservationGlobe = ({params, fetchJSON, coastline, getFrame, fill, label, selected, reference, select, pause, changed}) => {
    const byId = id => document.getElementById(id);
    const root = byId("globe"), orbit = byId("globe-orbit"), canvas = byId("globe-stations");
    const field = byId("globe-frame");
    const ctx = canvas.getContext("2d");
    const renderEarth = earthRenderer(byId("globe-earth"));
    const tooltip = byId("globe-tooltip"), picker = byId("globe-picker");
    const spin = byId("globe-spin"), grid = byId("globe-grid");
    const time = byId("globe-time"), playback = document.querySelector(".replay-controls");
    const count = byId("globe-count").querySelector("strong");
    const number = new Intl.NumberFormat("en");
    const view = {...home, grid: params.get("grid") === "1"};
    const camera = params.get("earth")?.split(",");
    const linked = camera?.length === 3 && camera.every(part => part.trim()) &&
      Math.abs(camera[0]) <= 90 && Math.abs(camera[1]) <= 180 && +camera[2] >= 1 && +camera[2] <= 24;
    if (linked) [view.lat, view.lon, view.zoom] = camera.map(Number);
    grid.setAttribute("aria-pressed", String(view.grid));
    const pointers = new Map();
    let texture, loading, records = [], hits = [], frame, skyRadius, dirty = true;
    let spinning = false, lastTime, moving, settled, dragged, start;
    const active = () => !root.hidden;

    function refresh() {
      if (active() && !frame) frame = requestAnimationFrame(draw);
    }

    function draw(now) {
      frame = undefined;
      if (!active() || !view.w || !view.h) return;
      if (spinning) {
        view.lon = wrap(view.lon + Math.min(80, now - lastTime) * .005);
        lastTime = now;
        dirty = true;
        refresh();
      }
      if (dirty) {
        if (skyRadius !== view.r) {
          drawSky(byId("globe-sky"), view);
          skyRadius = view.r;
        }
        renderEarth(texture, view, moving || spinning);
        const coord = (value, plus, minus) => Math.abs(value).toFixed(1) + "°" + (value < 0 ? minus : plus);
        byId("globe-position").textContent = coord(view.lat, "N", "S") + "  ·  " + coord(view.lon, "E", "W");
        dirty = false;
      }
      const project = projection(view), current = getFrame();
      const groups = new Map(), rings = [];
      hits = [];
      ctx.clearRect(0, 0, view.w, view.h);
      if (view.grid) graticule(ctx, project);
      if (view.bands) graticule(ctx, project, true);
      for (const record of records) {
        const point = project(record.xyz);
        if (!point) continue;
        const hit = {record, ...point};
        hits.push(hit);
        const color = fill(record);
        if (!groups.has(color)) groups.set(color, []);
        groups.get(color).push(hit);
        if (selected(record) || reference(record)) rings.push(hit);
      }
      canvas.dataset.visibleStations = hits.length;
      count.textContent = number.format(hits.length);
      // Paint the active metric after the muted networks, even at shared sites.
      const muted = color => Boolean(current && color === "#b5c3bf");
      const radius = clamp(view.r / 170, 1.65, 3.6);
      for (const [color, points] of [...groups].sort(([a], [b]) => Number(muted(b)) - Number(muted(a)))) {
        const size = muted(color) ? radius * .58 : points.length < 200 ? radius + 1.2 : radius;
        ctx.beginPath();
        for (const {x, y} of points) {
          ctx.moveTo(x + size, y);
          ctx.arc(x, y, size, 0, 2 * Math.PI);
        }
        ctx.globalAlpha = muted(color) ? .42 : 1;
        if (!muted(color)) {
          ctx.strokeStyle = current ? "#fff9e2b8" : "#f2f9ffad";
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
        ctx.fillStyle = color;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (const {x, y, record} of rings) {
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, 2 * Math.PI);
        ctx.strokeStyle = "#001020";
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.strokeStyle = selected(record) ? "#fff" : "#ffac72";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    function describe() {
      if (!active()) return;
      const current = getFrame();
      const scale = byId("globe-scale");
      scale.replaceChildren();
      time.hidden = !current || playback.hidden;
      const network = byId("globe-network"), title = byId("globe-title"), date = byId("globe-date");
      if (!current) {
        network.textContent = "ObservationHub";
        title.textContent = "Station coverage";
        date.textContent = records.length ? number.format(records.length) + " stations worldwide" : "Choose a network to show stations";
      } else {
        const {metric, unit, growth, baselineMonth, anomaly} = current;
        network.textContent = records.find(item => item.network.id === metric.network)?.network.label || metric.network;
        title.textContent = metric.name;
        const mode = growth ? "Annual growth" : anomaly ? "Anomaly" : baselineMonth ? "Change vs " + baselineMonth : "Monthly";
        date.textContent = [mode, byId("replay-date").textContent, unit].join(" · ");
        if (!byId("replay-legend").hidden) {
          for (const swatch of byId("replay-legend").children) {
            const bin = document.createElement("span");
            bin.style.setProperty("--bin", swatch.style.getPropertyValue("--bin"));
            bin.title = swatch.title;
            bin.textContent = swatch.querySelector(".range-compact").textContent;
            scale.append(bin);
          }
        }
      }
      refresh();
    }

    function hideDetails() {
      picker.hidden = tooltip.hidden = true;
      orbit.style.cursor = "";
    }

    function resize() {
      if (!active()) return;
      const ratio = Math.min(devicePixelRatio || 1, 2);
      view.w = orbit.clientWidth;
      view.h = orbit.clientHeight;
      view.cx = field.offsetLeft + field.clientWidth / 2;
      view.cy = field.offsetTop + field.clientHeight / 2;
      view.radius = .435 * Math.min(field.clientWidth, field.clientHeight);
      canvas.width = Math.round(view.w * ratio);
      canvas.height = Math.round(view.h * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      skyRadius = undefined;
      update();
    }

    function update() {
      hideDetails();
      view.r = view.radius * view.zoom;
      root.toggleAttribute("data-zoomed", view.zoom > 1.15);
      byId("globe-minus").disabled = view.zoom <= 1;
      byId("globe-plus").disabled = view.zoom >= 24;
      dirty = true;
      refresh();
    }

    function stopSpin() {
      spinning = false;
      spin.setAttribute("aria-pressed", "false");
    }

    function finish() {
      clearTimeout(settled);
      moving = false;
      dirty = true;
      refresh();
      if (active()) changed();
    }

    function move(lat, lon, zoom, drag = false) {
      stopSpin();
      view.lat = clamp(lat, -90, 90);
      view.lon = wrap(lon);
      view.zoom = clamp(zoom, 1, 24);
      moving = drag;
      update();
      clearTimeout(settled);
      if (!drag) finish();
      else if (!pointers.size) settled = setTimeout(finish, 140);
    }

    function zoomBy(factor, drag = false) {
      pause();
      move(view.lat, view.lon, view.zoom * factor, drag);
    }

    function reset() {
      move(home.lat, home.lon, home.zoom);
    }

    function fit(bounds) {
      const box = L.latLngBounds(bounds);
      const center = box.getCenter();
      const extent = Math.max(box.getNorth() - box.getSouth(),
        (box.getEast() - box.getWest()) * Math.cos(center.lat * rad));
      if (extent > 200) return reset();
      move(center.lat, center.lng, .88 / Math.sin(rad * Math.min(90, extent / 2)));
    }

    function nearby(x, y) {
      const matches = [];
      const metric = getFrame()?.metric;
      for (const hit of hits) {
        const d = (x - hit.x) ** 2 + (y - hit.y) ** 2;
        if (d <= 64) matches.push({record: hit.record, d, active: hit.record.network.id === metric?.network});
      }
      return matches.sort((a, b) => b.active - a.active || a.d - b.d).map(item => item.record);
    }

    function place(element, x, y) {
      element.hidden = false;
      element.style.left = clamp(x + 12, 4, view.w - element.offsetWidth - 4) + "px";
      element.style.top = clamp(y - element.offsetHeight / 2, 4, view.h - element.offsetHeight - 4) + "px";
    }

    function inspect(event, click) {
      const bounds = orbit.getBoundingClientRect();
      const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      const matches = nearby(x, y);
      if (!click) {
        if (!picker.hidden || spinning) return;
        if (!matches.length) return hideDetails();
        orbit.style.cursor = "pointer";
        tooltip.textContent = label(matches[0]);
        place(tooltip, x, y);
        return;
      }
      hideDetails();
      if (!matches.length) return;
      if (matches.length === 1) return select(matches[0]);
      picker.replaceChildren();
      const heading = document.createElement("strong");
      heading.textContent = matches.length > 30 ? "30 nearest stations · Zoom in for more" : "Nearby stations";
      picker.append(heading);
      for (const record of matches.slice(0, 30)) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label(record);
        button.onclick = () => {
          hideDetails();
          orbit.focus({preventScroll: true});
          select(record);
        };
        picker.append(button);
      }
      place(picker, x, y);
      picker.querySelector("button").focus({preventScroll: true});
    }

    const pinch = () => {
      const [a, b] = pointers.values();
      return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    };
    orbit.addEventListener("pointerdown", event => {
      if (event.button !== 0 || picker.contains(event.target)) return;
      orbit.setPointerCapture(event.pointerId);
      hideDetails();
      stopSpin();
      pointers.set(event.pointerId, event);
      dragged = pointers.size > 1;
      start = event;
    });
    orbit.addEventListener("pointermove", event => {
      const previous = pointers.get(event.pointerId);
      if (!previous) {
        if (!pointers.size && event.pointerType === "mouse") inspect(event, false);
        return;
      }
      if (!dragged && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 4) return;
      if (!dragged) pause();
      dragged = true;
      if (pointers.size > 1) {
        const distance = pinch();
        pointers.set(event.pointerId, event);
        zoomBy(pinch() / distance, true);
      } else {
        pointers.set(event.pointerId, event);
        const step = 1 / (rad * view.r);
        move(view.lat + (event.clientY - previous.clientY) * step,
          view.lon - (event.clientX - previous.clientX) * step, view.zoom, true);
      }
    });
    function release(event) {
      if (!pointers.delete(event.pointerId) || pointers.size) return;
      finish();
      if (!dragged && event.type === "pointerup") inspect(event, true);
    }
    orbit.addEventListener("pointerup", release);
    orbit.addEventListener("pointercancel", release);
    orbit.addEventListener("pointerleave", () => { tooltip.hidden = true; });
    orbit.addEventListener("wheel", event => {
      if (picker.contains(event.target)) return;
      event.preventDefault();
      zoomBy(Math.exp(clamp(-event.deltaY * (event.deltaMode ? .05 : .002), -.65, .65)), true);
    }, {passive: false});
    orbit.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        hideDetails();
        orbit.focus({preventScroll: true});
        return;
      }
      if (event.target !== orbit || event.metaKey || event.ctrlKey || event.altKey) return;
      const step = 10 / view.zoom;
      switch (event.key.toLowerCase()) {
        case "arrowup": move(view.lat + step, view.lon, view.zoom); break;
        case "arrowdown": move(view.lat - step, view.lon, view.zoom); break;
        case "arrowleft": move(view.lat, view.lon - step, view.zoom); break;
        case "arrowright": move(view.lat, view.lon + step, view.zoom); break;
        case "+": case "=": zoomBy(1.4); break;
        case "-": zoomBy(1 / 1.4); break;
        case "r": reset(); break;
        case "g": grid.click(); break;
        default: return;
      }
      event.preventDefault();
    });
    byId("globe-plus").onclick = () => zoomBy(1.4);
    byId("globe-minus").onclick = () => zoomBy(1 / 1.4);
    byId("globe-reset").onclick = reset;
    byId("globe-count").onclick = () => byId("show-visible").click();
    byId("show-visible").addEventListener("click", () => {
      if (spinning) {
        stopSpin();
        finish();
      }
    });
    spin.onclick = () => {
      if (spinning) {
        stopSpin();
        finish();
        return;
      }
      hideDetails();
      spinning = true;
      spin.setAttribute("aria-pressed", "true");
      lastTime = performance.now();
      refresh();
    };
    grid.onclick = () => {
      view.grid = !view.grid;
      grid.setAttribute("aria-pressed", String(view.grid));
      finish();
    };
    new ResizeObserver(() => {
      if (active()) {
        resize();
        changed();
      }
    }).observe(field);

    return {
      active, refresh, describe, fit, orbit, linked,
      latitudeBands(show) {
        view.bands = show;
        refresh();
      },
      center: () => L.latLng(view.lat, view.lon),
      focus: point => move(point.lat, point.lng, Math.max(3, view.zoom)),
      bounds() {
        // An enclosing cap supplies the coordinate extents for exports. The
        // actual site test uses the same hemisphere and viewport as drawing.
        const project = projection(view);
        const corner = Math.hypot(Math.max(view.cx, view.w - view.cx), Math.max(view.cy, view.h - view.cy));
        const angle = Math.asin(Math.min(1, corner / view.r)) / rad;
        const span = Math.abs(view.lat) + angle >= 90 ? 180 :
          Math.asin(Math.sin(angle * rad) / Math.cos(view.lat * rad)) / rad;
        const bounds = L.latLngBounds([Math.max(-90, view.lat - angle), view.lon - span],
          [Math.min(90, view.lat + angle), view.lon + span]);
        bounds.contains = point => Boolean(project(vector(point)));
        return bounds;
      },
      writeUrl(url) {
        const query = url.searchParams;
        if (active()) {
          query.set("projection", "globe");
          query.set("earth", [view.lat, view.lon, view.zoom].map(n => +n.toFixed(5)).join(","));
        } else {
          query.delete("projection");
          query.delete("earth");
        }
        if (active() && view.grid) query.set("grid", "1");
        else query.delete("grid");
      },
      setStations(stations) {
        hideDetails();
        records = stations.map(record => ({...record, xyz: vector(record.marker.getLatLng())}));
        describe();
      },
      show(enabled) {
        root.hidden = !enabled;
        if (!enabled) {
          stopSpin();
          clearTimeout(settled);
          pointers.clear();
          hits = records = [];
          byId("replay-legend").before(playback);
          return;
        }
        time.append(playback);
        resize();
        describe();
        if (!texture && !loading) {
          const hint = byId("globe-hint");
          hint.textContent = "Loading terrain…";
          const world = coastline().catch(() => ({features: []}));
          loading = Promise.all([fetchJSON(root.dataset.terrain), world]).then(([data, world]) => {
            texture = terrain(data, world.features);
            dirty = true;
            refresh();
            hint.textContent = "Drag to rotate · Select a station";
          }).catch(() => {
            loading = undefined;
            hint.textContent = "Terrain unavailable · Reopen Globe to retry";
          });
        }
      },
    };
  };
})();
