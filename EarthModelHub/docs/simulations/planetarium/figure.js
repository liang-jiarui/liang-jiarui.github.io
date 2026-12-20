/* Publication-oriented maps use a cell raster and editable SVG labels, never a screen capture. */
(function (root, F) {
  'use strict';
  const escape = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const title = v => v.layer.label + ' · ' + F.dateLabel(v.frame.time);
  const name = v => 'EMH-' + v.layer.id + '-' + v.frame.time.replace(/:/g, '');
  const views = data => data.sequence || (data.other ? [data.other, data.view] : [data.view]);
  const filename = data => name(data.view) + (data.section ? '-time-longitude' : data.sequence ? '-sequence' : data.other ? '-compare' : '') +
    (data.area && data.area.id !== 'global' ? '-' + data.area.id : '');
  const printFire = ['#fffefa', '#ffe8b2', '#ffc268', '#fa823b', '#e24324', '#af1c32', '#520e29'];
  const printBalance = ['#0c449e', '#2795d4', '#94d6eb', '#f2f1e9', '#ffb979', '#e15427', '#882236'];
  const palette = data => data.paper ? (data.view.layer.palette === 'fire' ? printFire : printBalance) :
    F.colors[data.view.layer.palette];
  const display = data => data.linear ? {...data.view.layer, soft: 0} : data.view.layer;

  // Presets have square angular pixels and whole-degree edges on the Olson mask.
  function regions(center) {
    const x = Math.round(center.lon / 10) * 10, y = F.clamp(Math.round(center.lat / 10) * 10, -60, 60);
    return [
      ['global', 'Global', -180, 180, -90, 90, 60, 30],
      ['atlantic', 'North Atlantic', -130, 30, 15, 75, 20, 15],
      ['canada', 'Canada', -145, -45, 35, 75, 20, 10],
      ['pacific', 'North Pacific', 100, 260, 15, 75, 20, 15],
      ['africa', 'Tropical Africa', -20, 60, -30, 30, 20, 15],
      ['center', 'Around view', x - 60, x + 60, y - 30, y + 30, 20, 15]
    ].map(([id, label, west, east, south, north, dx, dy]) => ({id, label, west, east, south, north, dx, dy}));
  }

  function sequence(layer, selected, stride) {
    if (!Number.isInteger(stride) || stride < 1 || 4 * stride > layer.frames.length) {
      throw new Error('Choose a smaller frame interval.');
    }
    const remaining = Math.floor((layer.frames.length - 1 - selected) / stride);
    const start = selected - Math.max(0, 3 - remaining) * stride;
    return [0, 1, 2, 3].map(i => F.read(layer, start + i * stride));
  }

  function save(blob, path) {
    if (!blob) throw new Error('The browser could not create the file.');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = path;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  function csv(path, rows) {
    // Preserve numeric signs and prevent arbitrary package labels from becoming spreadsheet formulae.
    function quote(value) {
      if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
      const str = String(value);
      const safe = /^\s*[=+\-@]/.test(str) ? "'" + str : str;
      return '"' + safe.replace(/"/g, '""') + '"';
    }
    const parts = ['\ufeff'];
    let buffer = '';
    for (const row of rows) {
      buffer += row.map(quote).join(',') + '\r\n';
      if (buffer.length > 256000) { parts.push(buffer); buffer = ''; }
    }
    parts.push(buffer);
    save(new Blob(parts, {type: 'text/csv;charset=utf-8'}), path + '.csv');
  }

  function cells(data) {
    const fields = views(data), grid = data.view.grid;
    function* rows() {
      const head = ['longitude_deg_east', 'latitude_deg_north'];
      for (const v of fields) {
        const key = v.layer.id + ' ' + v.frame.time + ' (' + v.layer.unit + ')';
        head.push(key);
        if (v.b) head.push('east ' + key, 'north ' + key);
      }
      yield head;
      for (let i = 0; i < data.view.values.length; i++) {
        const row = F.location(grid, i);
        for (const v of fields) {
          row.push(v.values[i]);
          if (v.b) row.push(v.a[i], v.b[i]);
        }
        yield row;
      }
    }
    csv(filename(data) + '-cells', rows());
  }

  function series(data) {
    const {grid} = data.view, cell = F.nearest(grid, data.pin[0], data.pin[1]);
    const fields = views(data).map(v => v.layer).filter((l, i, a) => a.indexOf(l) === i);
    const rows = [['time', 'calendar', 'layer', 'longitude_deg_east', 'latitude_deg_north', 'value', 'units']];
    for (const l of fields) l.frames.forEach((f, i) => {
      rows.push([f.time, l.calendar, l.id].concat(F.location(grid, cell), F.read(l, i).values[cell], l.unit));
    });
    csv(filename(data) + '-point', rows);
  }

  function totals(layer) {
    const keys = Object.keys(layer.components || {});
    const rows = [['time', 'calendar', 'total', 'units'].concat(keys)];
    layer.frames.forEach((f, i) => rows.push([f.time, layer.calendar, f.total, layer.totalUnit]
      .concat(keys.map(k => layer.components[k][i]))));
    csv('EMH-' + layer.id + '-totals', rows);
  }

  function metadata(data) {
    const fields = (data.section ? [data.view] : views(data)).map(v => {
      const item = Object.assign({}, v.layer);
      delete item.frames;
      delete item.components;
      const f = v.frame;
      item.frame = {time: f.time, min: f.min, max: f.max, count: f.count, total: f.total,
        maxError: f.a.maxError + (f.b ? f.b.maxError : 0)};
      if (f.sampleHours) item.frame.sampleHoursUTC = f.sampleHours;
      return item;
    });
    const info = {
      package: data.source.title, format: data.source.format, method: data.source.method,
      sources: data.source.sources, context: window.EMH_TERRAIN.sources, fields,
      projection: 'Plate carrée. Source cell bounds where supplied, otherwise nearest center.',
      extentDegrees: data.area, csvExtent: 'Full grid', displaySoft: display(data).soft,
      scale: 'asinh(value / displaySoft) if displaySoft is positive, otherwise linear. Clipped at limits.',
      colors: palette(data), mask: 'Missing cells are gray. CSV values are empty.',
      selectedCenter: data.pin
    };
    if (data.section) {
      const {west, east} = data.area;
      const [south, north] = data.view.layer.latitudeBand;
      info.extentDegrees = {west, east, south, north};
      info.projection = 'Time–longitude. Area-weighted means of complete longitude strips, clipped to the stated latitude band. Calculated before packing.';
      info.csvExtent = 'Full longitude axis at plotted times';
      info.times = data.section.rows.map(f => f.time);
      delete info.fields[0].frame;
    }
    save(new Blob([JSON.stringify(info, null, 2) + '\n'], {type: 'application/json'}), filename(data) + '-metadata.json');
  }

  function raster(v, data) {
    // Every pixel samples one cell. Coastlines and axes are independent SVG elements.
    const {grid, values} = v, {rgb, to} = F.scale(display(data), palette(data));
    const {west, east, north, south} = data.area;
    const resolution = Math.max(1440, 2 * grid.lon.length * (east - west) / 360);
    const canvas = document.createElement('canvas'), w = canvas.width = Math.ceil(resolution);
    const h = canvas.height = Math.round(w * (north - south) / (east - west)), ctx = canvas.getContext('2d');
    const image = ctx.createImageData(w, h), bytes = image.data;
    const color = new Int16Array(values.length);
    for (let k = 0; k < values.length; k++) color[k] = Number.isFinite(values[k]) ? 3 * Math.round(to(values[k]) * 255) : -1;
    const xs = new Uint16Array(w);
    for (let i = 0; i < w; i++) xs[i] = F.cell(grid, 'lon', west + (i + .5) * (east - west) / w);
    let min = Infinity, max = -Infinity, missing = false;
    for (let j = 0; j < h; j++) {
      const lat = north - (j + .5) * (north - south) / h;
      const row = F.cell(grid, 'lat', lat) * grid.lon.length;
      for (let i = 0; i < w; i++) {
        const ix = 4 * (j * w + i), cell = row + xs[i], pos = color[cell];
        if (pos < 0) missing = true;
        else {
          min = Math.min(min, values[cell]);
          max = Math.max(max, values[cell]);
        }
        for (let c = 0; c < 3; c++) bytes[ix + c] = pos < 0 ? 221 + 3 * c : rgb[pos + c];
        bytes[ix + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    return {uri: canvas.toDataURL('image/png'), min, max, missing};
  }

  // March between Olson cell centers, wrapping the Pacific. Use half-cell path units
  // so every crossing has integer coordinates. One compact path is reused across panels.
  function coastline(land, area) {
    const {west, east, north, south} = area;
    const nx = 4 * (east - west), ny = 4 * (north - south);
    const origin = (west + 180) * 4 + 1440, first = (north + 90) * 4;
    const lines = [];
    const index = row => 1440 * F.clamp(first - 1 - row, 0, 719);
    const joins = [[1, -1], [-1, -1], [-1, 1], [1, 1]];
    for (let y = -1; y < ny; y++) {
      const top = index(y), bottom = index(y + 1);
      for (let x = -1; x < nx; x++) {
        const left = (origin + x) % 1440, right = (left + 1) % 1440;
        const a = land[top + left], b = land[top + right], c = land[bottom + right], d = land[bottom + left];
        if (a === b && b === c && c === d) continue;
        const x0 = 2 * x + 1, y0 = 2 * y + 1;
        const line = (i, j, dx, dy) => lines.push('M' + i + ' ' + j + 'l' + dx + ' ' + dy);
        // Ambiguous diagonals keep the two land cells disconnected.
        if (a === c && b === d) {
          line(x0, y0 + 1, 1, a ? -1 : 1);
          line(x0 + 2, y0 + 1, -1, a ? 1 : -1);
        } else if (a === d && b === c) line(x0 + 1, y0, 0, 2);
        else if (a === b && c === d) line(x0, y0 + 1, 2, 0);
        else {
          const q = a === b ? (b === c ? 3 : 2) : (a === d ? 1 : 0);
          line(x0 + (q === 1 || q === 2 ? 2 : 0), y0 + 1, joins[q][0], joins[q][1]);
        }
      }
    }
    return {d: lines.join(''), width: nx * 2, height: ny * 2};
  }

  function degree(x, positive, negative) {
    const lon = positive === 'E';
    if (lon && Math.abs(x) > 180) x = F.wrap(x);
    return Math.abs(x) + '°' + (x > 0 ? positive : x < 0 ? negative : '');
  }

  function svgMap(data) {
    const fields = views(data), v = data.view, layer = display(data), paired = fields.length > 1;
    const {west, east, north, south, dx, dy} = data.area;
    const w = 780, h = Math.round(w * (north - south) / (east - west)), row = h + 112;
    const width = paired ? 1800 : 920, base = 123 + h + (fields.length > 2 ? row : 0), height = base + 263;
    const coast = coastline(data.geo.land, data.area);
    const bright = data.paper;
    const ink = bright ? '#22384c' : '#ffffff';
    const svg = ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
      width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height +
      '" font-family="Arial,Helvetica,sans-serif" fill="#152235">',
      '<title>' + escape(layer.variable + ' · ' + data.area.label) + '</title>',
      '<rect width="100%" height="100%" fill="white"/>',
      '<defs><path id="shore" d="' + coast.d + '"/></defs>'];
    const ctx = document.createElement('canvas').getContext('2d');
    function label(x, y, size, str, anchor, bold, maxWidth) {
      const weight = bold ? 600 : 400;
      if (maxWidth) {
        ctx.font = weight + ' ' + size + 'px Arial,Helvetica,sans-serif';
        if (ctx.measureText(str).width > maxWidth) {
          size = Math.max(16, Math.floor(size * maxWidth / ctx.measureText(str).width));
          ctx.font = weight + ' ' + size + 'px Arial,Helvetica,sans-serif';
          if (ctx.measureText(str).width > maxWidth) {
            const tail = str.slice(-26);
            str = str.slice(0, 50);
            while (str && ctx.measureText(str + '…' + tail).width > maxWidth) str = str.slice(0, -1);
            str += '…' + tail;
          }
        }
      }
      svg.push('<text x="' + x + '" y="' + y + '" font-size="' + size + '" text-anchor="' + (anchor || 'start') +
        '" font-weight="' + weight + '">' + escape(str) + '</text>');
    }
    label(42, 44, 30, layer.variable + ' (' + layer.unit + ')', 'start', true, paired ? 960 : width - 86);
    if (paired) label(width - 42, 44, 24, data.source.title + '   /   ' + data.area.label, 'end', false, 745);
    const rasters = fields.map(view => raster(view, data));
    fields.forEach((view, i) => {
      const left = 89 + (i % 2) * 880, top = 123 + Math.floor(i / 2) * row;
      const prefix = paired ? '(' + 'abcd'[i] + ')  ' : '';
      label(left, top - 23, 26, prefix + title(view), 'start', true, w + 8);
      svg.push('<image x="' + left + '" y="' + top + '" width="' + w + '" height="' + h +
        '" preserveAspectRatio="none" style="image-rendering:pixelated" xlink:href="' + rasters[i].uri + '"/>');
      svg.push('<svg x="' + left + '" y="' + top + '" width="' + w + '" height="' + h +
        '" overflow="hidden" viewBox="0 0 ' + coast.width + ' ' + coast.height + '" preserveAspectRatio="none">' +
        '<use xlink:href="#shore" fill="none" stroke="' + ink + '" stroke-opacity=".65" stroke-linecap="round" stroke-width="' +
        (.98 * coast.width / w) + '"/></svg>');
      const grid = path => svg.push('<path d="' + path + '" stroke="' + ink +
        '" stroke-opacity=".28" stroke-width=".8" stroke-dasharray="3 4"/>');
      for (let lon = west; lon <= east; lon += dx) {
        const x = left + (lon - west) * w / (east - west);
        label(x, top + h + 34, 23, degree(lon, 'E', 'W'), 'middle');
        svg.push('<path d="M' + x + ' ' + (top + h) + 'v6" stroke="#223447"/>');
        if (lon > west && lon < east) grid('M' + x + ' ' + top + 'v' + h);
      }
      for (let lat = north; lat >= south; lat -= dy) {
        const y = top + (north - lat) * h / (north - south);
        label(left - 11, y + 8, 23, degree(lat, 'N', 'S'), 'end');
        svg.push('<path d="M' + left + ' ' + y + 'h-6" stroke="#223447"/>');
        if (lat > south && lat < north) grid('M' + left + ' ' + y + 'h' + w);
      }
      svg.push('<rect x="' + left + '" y="' + top + '" width="' + w + '" height="' + h + '" fill="none" stroke="#223447"/>');
    });
    svg.push('<defs><linearGradient id="bar">');
    const colors = palette(data);
    colors.forEach((color, i) => svg.push('<stop offset="' + (i / (colors.length - 1)) + '" stop-color="' + color + '"/>'));
    svg.push('</linearGradient></defs>');
    const missing = rasters.some(r => r.missing);
    const barWidth = paired ? 845 : (missing ? 595 : 704);
    const start = (width - barWidth - (missing ? 148 : 0)) / 2;
    svg.push('<rect x="' + start + '" y="' + (base + 69) + '" width="' + barWidth + '" height="24" fill="url(#bar)" stroke="#687888"/>');
    const marks = F.marks(layer, 7);
    marks.forEach((mark, i) => {
      const x = start + mark.position * barWidth;
      const prefix = i === 0 && rasters.some(r => r.min < layer.limits[0]) ? '≤' :
        i === 6 && rasters.some(r => r.max > layer.limits[1]) ? '≥' : '';
      svg.push('<path d="M' + x + ' ' + (base + 93) + 'v7" stroke="#223447"/>');
      label(x, base + 127, 23, prefix + F.number(mark.value, 3), 'middle');
    });
    if (missing) {
      svg.push('<rect x="' + (start + barWidth + 39) + '" y="' + (base + 69) + '" width="23" height="24" fill="#dde0e3"/>');
      label(start + barWidth + 72, base + 89, 22, 'No data');
    }
    const kind = layer.soft ? 'Asinh scale · transition ' + layer.soft : 'Linear scale';
    label(width / 2, base + 172, 22, layer.unit + '   ·   ' + kind + '   ·   ' +
      v.grid.lon.length + ' × ' + v.grid.lat.length + ' grid   ·   Plate carrée', 'middle', false, width - 66);
    const note = layer.id === 'gfed4' ? 'GFED4 inventory · 2 × 2 area-weighted aggregation' :
      layer.id.indexOf('cam-co') === 0 ? 'One-day CAM test · total CO from all sources' :
      layer.id === 'wind' || layer.id === 'fpsn' ? 'CESM one-day test' :
      layer.id === 'sst' ? 'CAM boundary input' : layer.calendar + ' calendar';
    label(width / 2, base + 227, paired ? 22 : 18, 'EarthModelHub    /    ' + note + '    /    Olson 2001 coastlines', 'middle', false, width - 44);
    svg.push('</svg>');
    return {text: svg.join('\n'), width, height};
  }

  function sectionCsv(data) {
    const l = data.view.layer, lon = data.view.grid.lon, band = l.latitudeBand;
    function* rows() {
      yield ['time', 'calendar', 'longitude_deg_east', 'south_deg_north', 'north_deg_north', l.variable, 'unit'];
      for (const frame of data.section.rows) {
        for (let i = 0; i < lon.length; i++) {
          const value = frame.longitudeMean[i];
          yield [frame.time, l.calendar, lon[i], band[0], band[1], value === null ? NaN : value, l.unit];
        }
      }
    }
    csv(filename(data), rows());
  }

  function timeLongitude(data) {
    const l = display(data), {west, east, dx} = data.area, {rows, total, slots, sameHour, instant} = data.section;
    const width = 1440, height = 956, left = 195, top = 132, w = 1170, h = 544;
    const [south, north] = l.latitudeBand, grid = l.grid;
    const band = degree(south, 'N', 'S') + ' – ' + degree(north, 'N', 'S');
    const colors = palette(data), {to, rgb} = F.scale(l, colors);
    const canvas = document.createElement('canvas'), nx = canvas.width = Math.max(2200, grid.lon.length);
    canvas.height = total;
    const ctx = canvas.getContext('2d'), image = ctx.createImageData(nx, total);
    const bytes = image.data;
    const xs = new Uint16Array(nx);
    for (let x = 0; x < nx; x++) xs[x] = F.cell(grid, 'lon', west + (east - west) * (x + .5) / nx);
    let min = Infinity, max = -Infinity, masked = rows.length !== total;
    rows.forEach((f, j) => {
      for (let x = 0; x < nx; x++) {
        const val = f.longitudeMean[xs[x]], i = 4 * (slots[j] * nx + x);
        if (val === null) { masked = true; continue; }
        min = Math.min(min, val); max = Math.max(max, val);
        const k = 3 * Math.round(to(val) * 255);
        bytes[i] = rgb[k]; bytes[i + 1] = rgb[k + 1]; bytes[i + 2] = rgb[k + 2]; bytes[i + 3] = 255;
      }
    });
    ctx.putImageData(image, 0, 0);
    const svg = ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
      width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height +
      '" font-family="Arial,Helvetica,sans-serif" fill="#152235">',
      '<title>' + escape(l.variable + ' · Time–longitude · ' + band) + '</title>',
      '<rect width="100%" height="100%" fill="#fff"/>'];
    const label = (x, y, str, size = 24, align = 'middle', bold = false) => svg.push(
      '<text x="' + x + '" y="' + y + '" text-anchor="' + align + '" font-size="' + size +
      '" font-weight="' + (bold ? 600 : 400) + '">' + escape(str) + '</text>');
    label(56, 55, l.variable.slice(0, 65) + ' (' + l.unit + ')', 34, 'start', true);
    label(56, 99, l.label.slice(0, 45) + '   /   Area-weighted mean   /   ' + band +
      (sameHour ? '   /   ' + rows[0].time.slice(11, 16) + ' UTC' : ''), 25, 'start');
    svg.push('<rect x="' + left + '" y="' + top + '" width="' + w + '" height="' + h + '" fill="#dde0e3"/>',
      '<image x="' + left + '" y="' + top + '" width="' + w + '" height="' + h +
      '" preserveAspectRatio="none" style="image-rendering:pixelated" xlink:href="' + canvas.toDataURL('image/png') + '"/>');
    const light = data.paper;
    const line = path => svg.push('<path d="' + path + '" stroke="' + (light ? '#25405b' : '#fff') +
      '" stroke-width="1" stroke-dasharray="4 5" stroke-opacity=".25"/>');
    for (let lon = west; lon <= east; lon += dx) {
      const x = left + w * (lon - west) / (east - west);
      label(x, top + h + 38, degree(lon, 'E', 'W'));
      if (lon > west && lon < east) line('M' + x + ' ' + top + 'v' + h);
    }
    const ticks = Math.min(11, rows.length);
    let last = -Infinity;
    for (let i = 0; i < ticks; i++) {
      const j = Math.round(i * (rows.length - 1) / (ticks - 1));
      const y = top + (slots[j] + .5) * h / total;
      const stamp = rows[j].time, value = F.dateLabel(stamp, instant && !sameHour);
      if (y - last < 34 || (i < ticks - 1 && (total - .5 - slots[j] - .5) * h / total < 34)) continue;
      label(left - 15, y + 8, sameHour ? value.split(' ·')[0] : value, instant && !sameHour ? 16 : 22, 'end');
      line('M' + left + ' ' + y + 'h' + w);
      last = y;
    }
    svg.push('<rect x="' + left + '" y="' + top + '" width="' + w + '" height="' + h + '" fill="none" stroke="#223447"/>');
    const bar = 875, start = (width - bar) / 2;
    svg.push('<defs><linearGradient id="bar">');
    colors.forEach((color, i) => svg.push('<stop offset="' + (i / (colors.length - 1)) + '" stop-color="' + color + '"/>'));
    svg.push('</linearGradient></defs><rect x="' + start + '" y="758" width="' + bar +
      '" height="26" fill="url(#bar)" stroke="#687888"/>');
    F.marks(l, 7).forEach((tick, i) => {
      const x = start + tick.position * bar;
      const sign = i === 0 && min < l.limits[0] ? '≤' : i === 6 && max > l.limits[1] ? '≥' : '';
      svg.push('<path d="M' + x + ' 784v8" stroke="#223447"/>');
      label(x, 820, sign + F.number(tick.value, 3));
    });
    if (masked) {
      svg.push('<rect x="1200" y="758" width="26" height="26" fill="#dde0e3"/>');
      label(1240, 780, 'No data', 22, 'start');
    }
    const style = l.soft ? 'Asinh scale · transition ' + l.soft : 'Linear scale';
    label(width / 2, 870, l.unit + '   ·   ' + style + '   ·   ' + rows.length + ' records   ·   ' + l.calendar + ' calendar', 23);
    label(width / 2, 920, 'EarthModelHub   /   ' + data.source.title.slice(0, 50) + '   /   Time–longitude section', 22);
    svg.push('</svg>');
    return {text: svg.join('\n'), width, height};
  }

  function figure(data) {
    if (!data.figure) {
      const svg = data.section ? timeLongitude(data) : svgMap(data);
      svg.blob = new Blob([svg.text], {type: 'image/svg+xml;charset=utf-8'});
      data.figure = svg;
    }
    return data.figure;
  }

  function map(data, type) {
    const svg = figure(data), blob = svg.blob;
    if (type === 'svg') { save(blob, filename(data) + '.svg'); return; }
    const img = new Image(), url = URL.createObjectURL(blob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = svg.width * 3;
      canvas.height = svg.height * 3;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob(file => save(file, filename(data) + '.png'), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); save(blob, filename(data) + '.svg'); };
    img.src = url;
  }

  function snapshot(earth, flow, title, layer, reference, divider, time) {
    const canvas = document.createElement('canvas'), w = canvas.width = Math.max(1440, earth.width);
    canvas.height = Math.round(w * 1.22);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#050c17';
    ctx.fillRect(0, 0, w, canvas.height);
    ctx.drawImage(earth, 0, .07 * w, w, w);
    ctx.drawImage(flow, 0, .07 * w, w, w);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#edf5ff';
    ctx.font = '500 ' + w * .027 + 'px Arial, sans-serif';
    ctx.fillText(title, w / 2, .055 * w, .91 * w);
    ctx.font = w * .019 + 'px Arial, sans-serif';
    if (reference) {
      const tag = reference.layer.label + ' · ' + F.dateLabel(reference.layer.frames[reference.index].time);
      ctx.fillText('Left  ' + tag + '     /     Right  ' + layer.label + ' · ' + F.dateLabel(time), w / 2, .085 * w, .97 * w);
      const offset = (divider - .5) * .94;
      const half = Math.sqrt(.47 * .47 - offset * offset);
      ctx.fillRect((.5 + offset) * w - 1, (.57 - half) * w, 2, 2 * half * w);
    }
    if (layer.palette === 'sunlight') {
      ctx.fillText('EarthModelHub  ·  Approximate June solstice  ·  Solar declination 23.44° N', w / 2, w * 1.12, .9 * w);
      canvas.toBlob(file => save(file, 'EMH-solar-globe.png'), 'image/png');
      return;
    }
    const bar = ctx.createLinearGradient(.2 * w, 0, .8 * w, 0), colors = F.colors[layer.palette];
    colors.forEach((c, i) => bar.addColorStop(i / (colors.length - 1), c));
    ctx.fillStyle = bar;
    ctx.fillRect(.2 * w, w * 1.073, .6 * w, w * .012);
    ctx.fillStyle = '#d4e3f0';
    const ticks = F.marks(layer, 5);
    ticks.forEach((tick, i) => {
      const prefix = i === 0 && layer.frames.some(f => f.min < layer.limits[0]) ? '≤' :
        i === 4 && layer.frames.some(f => f.max > layer.limits[1]) ? '≥' : '';
      ctx.fillText(prefix + F.number(tick.value), w * (.2 + .6 * tick.position), w * 1.117);
    });
    ctx.fillStyle = '#b5cadd';
    const scale = layer.soft ? 'asinh' : 'linear';
    ctx.fillText('EarthModelHub  ·  ' + layer.label + '  ·  ' + layer.unit + '  ·  ' + scale + '  ·  Exploratory globe', w / 2, w * 1.174, .95 * w);
    canvas.toBlob(file => save(file, 'EMH-' + layer.id + '-globe.png'), 'image/png');
  }
  root.EarthFigure = {figure, map, cells, series, totals, metadata, snapshot, regions, sequence, sectionCsv};
})(window, window.EarthFields);
