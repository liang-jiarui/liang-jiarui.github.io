/* Orthographic sphere. The same textures and projection drive WebGL and the 2D fallback. */
(function (root, F) {
  'use strict';
  const W = 1440, H = 720, N = W * H, R = .47;
  const {DEG, clamp, wrap, project, coordinate, interpolate} = F;
  function random(seed) {
    return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  }

  function geography(data) {
    const bits = atob(data.land), leaves = atob(data.leaf);
    const heights = Uint8Array.from(atob(data.height), v => v.charCodeAt(0));
    const grid = {lon: {length: 144}, lat: {length: 96}};
    const land = new Uint8Array(N), coast = new Uint8Array(N);
    const base = new Uint8ClampedArray(N * 4), sun = new Uint8ClampedArray(N * 4);
    for (let k = 0; k < N; k++) land[k] = (bits.charCodeAt(k >> 3) >> (7 - (k & 7))) & 1;
    const rng = random(934);
    let leafCount = 0;
    for (let j = 0; j < H; j++) {
      const y = (j + .5) * 95 / H, polar = clamp((Math.abs((j + .5) / 4 - 90) - 65) / 18, 0, 1);
      for (let i = 0; i < W; i++) {
        const k = j * W + i, p = 4 * k, x = (i + .5) / 10;
        const noise = (rng() - .5) * 12;
        base[p + 3] = sun[p + 3] = 255;
        if (!land[k]) {
          base[p] = 6; base[p + 1] = 22 + noise * .1; base[p + 2] = 40 + noise * .1;
          sun[p] = 11; sun[p + 1] = 47; sun[p + 2] = 88;
          continue;
        }
        const byte = leaves.charCodeAt(leafCount >> 1);
        const leaf = ((leafCount++ & 1) ? byte & 15 : byte >> 4) / 15;
        const relief = Math.sqrt(interpolate(heights, grid, x, y) / 255) * 38;
        const hill = interpolate(heights, grid, (x + 143.6) % 144, Math.min(95, y + .26))
          - interpolate(heights, grid, (x + .4) % 144, Math.max(0, y - .26));
        coast[k] = +(!land[i ? k - 1 : k + W - 1] || !land[i === W - 1 ? k - W + 1 : k + 1] ||
          (j && !land[k - W]) || (j < H - 1 && !land[k + W]));
        const shade = relief + clamp(hill * .5, -23, 23) + coast[k] * 39 + noise;
        const ice = polar * (1 - leaf), cloud = ice * 80;
        base[p] = 65 - 42 * leaf + shade * .88 + cloud;
        base[p + 1] = 68 + 7 * leaf + shade + cloud;
        base[p + 2] = 70 + shade + cloud;
        sun[p] = 167 - 134 * leaf + shade + ice * 74;
        sun[p + 1] = 140 - 47 * leaf + shade * .9 + ice * 84;
        sun[p + 2] = 106 - 39 * leaf + shade * .85 + ice * 127;
      }
    }
    return {base, sun, land, coast};
  }

  // The glow is restricted to exploratory fire-source textures. It never enters an export or a readout.
  function fireGlow(intensities, nx, ny) {
    const halo = new Float32Array(nx * ny);
    const span = clamp(Math.round(nx / 180), 1, 5);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const s = intensities[j * nx + i];
        if (!(s > .2)) continue;
        for (let dy = -span; dy <= span; dy++) {
          if (j + dy < 0 || j + dy >= ny) continue;
          for (let dx = -span; dx <= span; dx++) {
            halo[(j + dy) * nx + (i + nx + dx) % nx] += s * s / (3 + dx * dx + dy * dy);
          }
        }
      }
    }
    return halo;
  }

  function texture(view, geo) {
    if (!view) return geo.sun;
    const {layer, grid, values} = view, {rgb, to} = F.scale(layer);
    const nx = grid.lon.length, ny = grid.lat.length, out = geo.base.slice();
    const wind = layer.palette === 'wind', fire = layer.palette === 'fire';
    const water = layer.palette === 'current' || layer.palette === 'ocean';
    const landOnly = layer.palette === 'leaf', signed = layer.palette === 'balance';
    const mapped = new Float32Array(values.length);
    for (let i = 0; i < values.length; i++) mapped[i] = to(values[i]);
    const halo = fire ? fireGlow(mapped, nx, ny) : null;
    const col = new Float64Array(W), cells = new Uint16Array(W);
    for (let i = 0; i < W; i++) {
      col[i] = coordinate(grid.lon, (i + .5) / 4 - 180, true);
      cells[i] = F.cell(grid, 'lon', (i + .5) / 4 - 180);
    }
    for (let j = 0; j < H; j++) {
      const y = coordinate(grid.lat, (j + .5) / 4 - 90, false);
      const row = F.cell(grid, 'lat', (j + .5) / 4 - 90) * nx;
      for (let i = 0; i < W; i++) {
        const k = j * W + i, p = 4 * k, land = geo.land[k];
        if (water && land || landOnly && !land) continue;
        const x = col[i], cell = row + cells[i];
        let amount = mapped[cell];
        if (!Number.isFinite(amount)) continue;
        // Only the decorative globe smooths continuous fields. The map and probe use grid cells.
        if (!fire) {
          const v = interpolate(mapped, grid, x, y);
          if (Number.isFinite(v)) amount = v;
        }
        const pos = 3 * clamp(Math.round(amount * 255), 0, 255);
        const alpha = fire ? Math.min(amount * 5.8, 1) : signed ?
          Math.min(.97, .35 + 2 * Math.abs(amount - .5)) : wind && land ? .64 : .95;
        const bloom = fire ? Math.min(1, halo[cell]) : 0;
        const shore = fire || water ? 0 : geo.coast[k] * 55;
        out[p] += alpha * (rgb[pos] - out[p]) + 48 * bloom + shore;
        out[p + 1] += alpha * (rgb[pos + 1] - out[p + 1]) + 14 * bloom + shore;
        out[p + 2] += alpha * (rgb[pos + 2] - out[p + 2]) + 2 * bloom + shore;
      }
    }
    return out;
  }

  const vertex = 'attribute vec2 pos; varying vec2 q; void main(){ q=pos/.94; gl_Position=vec4(pos,0.,1.); }';
  const fragment = [
    'precision highp float;',
    'varying vec2 q;',
    'uniform sampler2D scene, reference;',
    'uniform vec3 camera, sun;',
    'uniform float boundary, daylight, stepSize, lines;',
    'void main(){',
    '  float rr=dot(q,q);',
    '  if (rr>=1.) discard;',
    '  float z=sqrt(1.-rr);',
    '  float sy=q.y*camera.z+z*camera.y, sz=z*camera.z-q.y*camera.y;',
    '  float lam=atan(q.x,sz)+camera.x;',
    '  vec2 uv=vec2(fract(.5+lam/6.28318531),.5+asin(clamp(sy,-1.,1.))/3.14159265);',
    '  vec3 col=q.x<boundary?texture2D(reference,uv).rgb:texture2D(scene,uv).rgb;',
    '  if(lines>.5){',
    '    vec2 frac=abs(fract(uv*vec2(24.,12.)+.5)-.5);',
    '    col+=.15*(1.-smoothstep(0.,1.4*stepSize,min(frac.x,frac.y)));',
    '  }',
    '  float lit=daylight>.5?.117+.98*smoothstep(-.13,.22,dot(vec3(q,z),sun)):1.;',
    '  col*=lit*(.62+.43*z+.12*q.y-.08*q.x);',
    '  col+=vec3(.08,.38,.88)*pow(1.-z,3.)*(.28+.39*lit)+vec3(.46,.79,1.)*pow(1.-z,11.)*.75;',
    '  gl_FragColor=vec4(col,1.-smoothstep(1.-stepSize,1.,rr));',
    '}'
  ].join('\n');

  function webgl(canvas) {
    const gl = canvas.getContext('webgl', {alpha: true, antialias: false, premultipliedAlpha: false, depth: false});
    if (!gl) return null;
    function compile(kind, source) {
      const sh = gl.createShader(kind);
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    }
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const point = gl.getAttribLocation(program, 'pos'), uniform = {};
    for (const name of ['scene', 'reference', 'camera', 'sun', 'boundary', 'daylight', 'stepSize', 'lines']) {
      uniform[name] = gl.getUniformLocation(program, name);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(point);
    gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
    for (let i = 0; i < 2; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.uniform1i(i ? uniform.reference : uniform.scene, i);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    return {
      upload(map, ref) {
        [map, ref].forEach((bytes, index) => {
          if (!bytes) return;
          gl.activeTexture(gl.TEXTURE0 + index);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(bytes.buffer));
        });
      },
      draw(cam, normal) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(uniform.boundary, cam.divider == null ? -2 : 2 * cam.divider - 1);
        gl.uniform3f(uniform.camera, cam.lon * DEG, Math.sin(cam.lat * DEG), Math.cos(cam.lat * DEG));
        gl.uniform3fv(uniform.sun, normal);
        gl.uniform1f(uniform.daylight, cam.sun ? 1 : 0);
        gl.uniform1f(uniform.lines, cam.lines ? 1 : 0);
        gl.uniform1f(uniform.stepSize, 4.3 / canvas.width);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    };
  }

  function canvas2d(canvas) {
    const context = canvas.getContext('2d');
    let map, ref, lat, image, coords;
    function precalculate(m, angle) {
      lat = angle;
      const s = Math.sin(lat * DEG), c = Math.cos(lat * DEG);
      coords = new Float32Array(m * m * 6);
      image = context.createImageData(m, m);
      for (let j = 0; j < m; j++) {
        const y = (.5 - (j + .5) / m) / R;
        for (let i = 0; i < m; i++) {
          const x = ((i + .5) / m - .5) / R, zz = 1 - x * x - y * y;
          if (zz <= 0) continue;
          const z = Math.sqrt(zz), sy = y * c + z * s, sz = z * c - y * s, k = (j * m + i) * 6;
          coords[k] = W * (.5 + Math.atan2(x, sz) / (2 * Math.PI));
          coords[k + 1] = clamp(Math.floor(H * (.5 + Math.asin(clamp(sy, -1, 1)) / Math.PI)), 0, H - 1);
          coords[k + 2] = z;
          coords[k + 3] = .62 + .43 * z + .12 * y - .08 * x;
          coords[k + 4] = Math.pow(1 - z, 3);
          coords[k + 5] = Math.pow(1 - z, 11);
        }
      }
    }
    return {
      upload(main, other) { map = main; ref = other; },
      draw(cam, normal) {
        const m = canvas.width;
        if (!image || image.width !== m || lat !== cam.lat) precalculate(m, cam.lat);
        const bytes = image.data, dx = W * (1 + cam.lon / 360);
        const split = cam.divider == null ? 0 : (.5 + R * (2 * cam.divider - 1)) * m;
        for (let j = 0; j < m; j++) {
          const y = (.5 - (j + .5) / m) / R;
          for (let i = 0; i < m; i++) {
            const k = j * m + i, index = k * 6, z = coords[index + 2];
            if (!z) continue;
            let light = 1;
            if (cam.sun) {
              const x = ((i + .5) / m - .5) / R;
              const t = clamp((x * normal[0] + y * normal[1] + z * normal[2] + .13) / .35, 0, 1);
              light = .117 + .98 * t * t * (3 - 2 * t);
            }
            const edge = coords[index + 4] * (.28 + .39 * light), rim = coords[index + 5] * .75;
            const fac = coords[index + 3] * light;
            const row = coords[index + 1], col = Math.floor(coords[index] + dx) % W;
            const g = cam.lines && (row % 60 === 0 || col % 60 === 0) ? 30 : 0;
            const pos = 4 * (row * W + col), src = i < split && ref ? ref : map, p = k * 4;
            bytes[p] = (src[pos] + g) * fac + 20 * edge + 117 * rim;
            bytes[p + 1] = (src[pos + 1] + g) * fac + 97 * edge + 201 * rim;
            bytes[p + 2] = (src[pos + 2] + g) * fac + 224 * edge + 255 * rim;
            bytes[p + 3] = clamp(z * z * m / 4.3, 0, 1) * 255;
          }
        }
        context.putImageData(image, 0, 0);
      }
    };
  }

  function particles(field, count) {
    const rng = random(98043), knots = 13, points = [], grid = field.grid;
    const velocity = field.layer.palette === 'current' ? 16 : 1.12;
    function seed(p) {
      p.lon = rng() * 360 - 180;
      p.lat = Math.asin(1.992 * rng() - .996) / DEG;
      p.age = 0;
      p.life = 1.8 + rng() * 3;
      p.x.fill(p.lon);
      p.y.fill(p.lat);
    }
    function step(p, dt) {
      const x = coordinate(grid.lon, p.lon, true), y = coordinate(grid.lat, p.lat, false);
      const u = interpolate(field.a, grid, x, y), v = interpolate(field.b, grid, x, y);
      const factor = dt * velocity;
      // Midpoint advection in geographic components, with a shorter step at high playback speeds.
      const midLat = p.lat + .5 * v * factor;
      const midLon = p.lon + .5 * u * factor / Math.max(.08, Math.cos(p.lat * DEG));
      if (!Number.isFinite(midLon + midLat) || p.age + dt > p.life || Math.abs(midLat) > 89) {
        seed(p);
        return;
      }
      const xm = coordinate(grid.lon, midLon, true), ym = coordinate(grid.lat, midLat, false);
      p.lon = wrap(p.lon + interpolate(field.a, grid, xm, ym) * factor / Math.max(.08, Math.cos(midLat * DEG)));
      p.lat += interpolate(field.b, grid, xm, ym) * factor;
      p.age += dt;
      if (!Number.isFinite(p.lon + p.lat) || Math.abs(p.lat) > 89) {
        seed(p);
        return;
      }
      p.x.copyWithin(1, 0, knots - 1);
      p.y.copyWithin(1, 0, knots - 1);
      p.x[0] = p.lon;
      p.y[0] = p.lat;
    }
    for (let i = 0; i < count; i++) {
      const p = {x: new Float32Array(knots), y: new Float32Array(knots)};
      seed(p);
      p.age = rng() * p.life;
      for (let j = 0; j < knots; j++) step(p, .04);
      points.push(p);
    }
    const xs = new Float32Array(knots), ys = new Float32Array(knots);
    function draw(ctx, cam, dt) {
      const steps = Math.ceil(dt / .05);
      const m = ctx.canvas.width, c = Math.cos(cam.lat * DEG), s = Math.sin(cam.lat * DEG);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#e2fffc';
      for (const p of points) {
        for (let n = 0; n < steps; n++) step(p, dt / steps);
        const phase = p.age / p.life, fade = Math.min(1, phase * 8, (1 - phase) * 5);
        let length = 0, opacity = 0;
        for (; length < knots; length++) {
          const x = (p.x[length] - cam.lon) * DEG, y = p.y[length] * DEG;
          const cy = Math.cos(y), sy = Math.sin(y), z = cy * Math.cos(x), depth = sy * s + z * c;
          if (depth < .015) break;
          if (!length) opacity = Math.min(1, depth * 3) * fade;
          xs[length] = m * (.5 + R * cy * Math.sin(x));
          ys[length] = m * (.5 - R * (sy * c - z * s));
        }
        for (let start = 0; start < length - 1; start += 4) {
          ctx.lineWidth = Math.max(.46, (.93 - start * .05) * m / 570);
          ctx.globalAlpha = (.93 - start * .08) * opacity;
          ctx.beginPath();
          ctx.moveTo(xs[start], ys[start]);
          for (let j = start + 1; j <= start + 4 && j < length; j++) ctx.lineTo(xs[j], ys[j]);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    draw.advance = next => { field = next; };
    return draw;
  }

  function create(earth, flow, data, forceCPU) {
    const geo = geography(data), pen = flow.getContext('2d');
    let backend, gpu = false, main, second, map, ref, paths, flowField, camera, size;
    try { if (!forceCPU) backend = webgl(earth); } catch (e) { console.warn(e.message); }
    function fallback() {
      const copy = earth.cloneNode(false);
      earth.parentNode.replaceChild(copy, earth);
      earth = copy;
      backend = canvas2d(earth);
      earth.dataset.renderer = 'canvas';
      gpu = false;
      if (size && map) {
        resize(size);
        backend.upload(map, ref);
        if (camera) draw(camera, 0);
      }
    }
    if (backend) {
      gpu = true;
      earth.dataset.renderer = 'webgl';
      earth.addEventListener('webglcontextlost', fallback);
    } else fallback();

    function resize(cssPixels, targetPixels) {
      size = cssPixels;
      const px = targetPixels || Math.max(64, Math.round(cssPixels * Math.min(2, window.devicePixelRatio || 1)));
      const side = Math.min(px, gpu ? 3200 : 1080);
      if (earth.width !== side) earth.width = earth.height = side;
      if (flow.width !== Math.min(px, 1920)) flow.width = flow.height = Math.min(px, 1920);
    }
    function set(view, other, overlay, advance) {
      const field = other ? null : overlay || (view && view.b ? view : null);
      if (main === view && second === other && map && flowField === field) return;
      if (main !== view || !map) map = texture(view, geo);
      if (second !== other) ref = other ? texture(other, geo) : null;
      if (flowField !== field) {
        if (advance && field && flowField && field.layer === flowField.layer) paths.advance(field);
        else paths = field ? particles(field, size < 490 ? 3500 : 6500) : null;
        flowField = field;
      }
      main = view;
      second = other;
      backend.upload(map, ref);
    }
    function draw(cam, dt, overlayOnly) {
      camera = cam;
      if (!overlayOnly) backend.draw(cam, cam.sun ? project(cam.sun[0], cam.sun[1], cam) : [0, 0, 1]);
      const m = flow.width;
      pen.clearRect(0, 0, m, m);
      if (paths) paths(pen, cam, dt);
      if (cam.pin) {
        const v = project(cam.pin[0], cam.pin[1], cam), d = m / size;
        if (v[2] > 0) {
          pen.beginPath();
          pen.arc(m * (.5 + R * v[0]), m * (.5 - R * v[1]), d * 5, 0, 2 * Math.PI);
          pen.strokeStyle = '#041021';
          pen.lineWidth = 5 * d;
          pen.stroke();
          pen.strokeStyle = '#fff';
          pen.lineWidth = 2 * d;
          pen.stroke();
        }
      }
    }
    return {resize, set, draw, geography: geo, get gpu() { return gpu; }};
  }

  function stars(canvas) {
    const w = canvas.width = window.innerWidth, h = canvas.height = window.innerHeight;
    const ctx = canvas.getContext('2d'), rand = random(47032);
    for (let i = 0; i < w * h / 2500; i++) {
      ctx.fillStyle = 'rgba(165,206,248,' + (.07 + rand() * .39) + ')';
      const size = .6 + rand() * .86;
      ctx.fillRect(rand() * w, rand() * h, size, size);
    }
  }
  root.EarthGlobe = {create, stars, radius: R};
})(window, window.EarthFields);
