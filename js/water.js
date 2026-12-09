import * as THREE from 'three';

// Stilisiertes Meer: Wellen auf der GPU, Türkis-Lagune um die Stadt, Schaum an Stelzen und Stegen,
// Himmel-Spiegelung, Sonnenglitzern. Die Schaum-/Lagunenkarte kommt als Canvas-Textur (R = Schaum, G = Lagune).
export function makeWater(size = 1600, seg = 320) {
  const geo = new THREE.PlaneGeometry(size, size, seg, seg).rotateX(-Math.PI / 2);
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(.6, .5, .3).normalize() },
    uSunColor: { value: new THREE.Color('#ffd7a0') },
    uDeep: { value: new THREE.Color('#1c6f96') },
    uShallow: { value: new THREE.Color('#5ed6cf') },
    uSkyTop: { value: new THREE.Color('#6fa9cf') },
    uHorizon: { value: new THREE.Color('#ffd3a0') },
    uFoamColor: { value: new THREE.Color('#ffffff') },
    uFoam: { value: null },
    uFoamRect: { value: new THREE.Vector4(-100, -100, 200, 0) }, // x0, z0, size, aktiv
    uNight: { value: 0 },
    uIsleR: { value: 0 },
    uLand: { value: null },                           // Landmaske (R > .5 = festes Land, dort nie Wasser)
    uLandRect: { value: new THREE.Vector4(0, 0, 1, 0) },   // innerhalb dieses Radius kein Wasser (Insel ist dort)
  }]);
  const mat = new THREE.ShaderMaterial({
    uniforms, fog: true,
    vertexShader: /* glsl */`
      uniform float uTime;
      varying vec3 vW; varying vec3 vN; varying float vH;
      #include <fog_pars_vertex>
      vec3 wave(vec2 p, vec2 d, float k, float a, float s){
        float f = dot(d, p) * k + uTime * s;
        return vec3(a * sin(f), a * k * cos(f) * d);
      }
      void main(){
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 w = wave(p.xz, normalize(vec2(1.0, .35)), .32, .16, 1.15)
               + wave(p.xz, normalize(vec2(-.4, 1.0)), .45, .09, 1.5)
               + wave(p.xz, normalize(vec2(.7, -.8)), .9, .035, 2.3)
               + wave(p.xz, normalize(vec2(-1.0, -.2)), 1.6, .015, 3.1);
        p.y += w.x;
        vH = w.x;
        vN = normalize(vec3(-w.y, 1.0, -w.z));
        vW = p;
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uNight, uIsleR;
      uniform sampler2D uLand; uniform vec4 uLandRect;
      uniform vec3 uSunDir, uSunColor, uDeep, uShallow, uSkyTop, uHorizon, uFoamColor;
      uniform sampler2D uFoam; uniform vec4 uFoamRect;
      varying vec3 vW; varying vec3 vN; varying float vH;
      #include <fog_pars_fragment>
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y);
      }
      void main(){
        if (length(vW.xz) < uIsleR) discard;
        if (uLandRect.w > .5) { vec2 lu = (vW.xz - uLandRect.xy) / uLandRect.z; if (lu.x > 0. && lu.y > 0. && lu.x < 1. && lu.y < 1. && texture2D(uLand, lu).r > .5) discard; }
        vec3 V = normalize(cameraPosition - vW);
        float r1 = vnoise(vW.xz * .9 + vec2(uTime * .35, uTime * .2));
        float r2 = vnoise(vW.xz * 1.7 - vec2(uTime * .25, -uTime * .4));
        vec3 N = normalize(vN + vec3(r1 - .5, 0., r2 - .5) * .22);
        vec3 fm = vec3(0.);
        if (uFoamRect.w > .5) {
          vec2 uv = (vW.xz - uFoamRect.xy) / uFoamRect.z;
          if (uv.x > 0. && uv.y > 0. && uv.x < 1. && uv.y < 1.) fm = texture2D(uFoam, uv).rgb;
        }
        float lagoon = smoothstep(0., .9, fm.g);
        vec3 base = mix(uDeep, uShallow, lagoon);
        // Lichtflecken im flachen Wasser
        float caust = pow(vnoise(vW.xz * 1.3 + vec2(uTime * .5, 0.)) * vnoise(vW.xz * 1.1 - vec2(0., uTime * .4)), 2.0);
        base += uShallow * caust * .55 * lagoon * (1. - uNight);
        vec3 R = reflect(-V, N);
        vec3 sky = mix(uHorizon, uSkyTop, clamp(R.y * 1.6, 0., 1.));
        float fres = pow(1. - max(dot(N, V), 0.), 3.0);
        vec3 col = mix(base, sky, clamp(fres * .7 + .05, 0., 1.));
        vec3 Rs = reflect(-uSunDir, N);
        float sp = max(dot(Rs, V), 0.);
        col += uSunColor * pow(sp, 160.) * 2.2;
        float glint = step(.93, vnoise(vW.xz * 4.0 + uTime * .9)) * pow(sp, 10.);
        col += uSunColor * glint * 1.5;
        // Schaum: Rand um alles, was im Wasser steht, plus Wellenkämme
        float n = vnoise(vW.xz * 2.2 + uTime * .3);
        float f = fm.r;
        float band = f + .10 * sin(uTime * 1.6 - f * 9.) + (n - .5) * .22;
        float foam = smoothstep(.34, .40, band) * (1. - smoothstep(.75, 1., f) * .5);
        float lace = smoothstep(.16, .2, band) * (1. - smoothstep(.2, .3, band)) * step(.55, n);
        float crest = smoothstep(.2, .26, vH + (n - .5) * .08) * step(.6, vnoise(vW.xz * .7 + uTime * .2));
        vec3 fcol = mix(uFoamColor, vec3(.2, .27, .37), uNight);
        col = mix(col, fcol, clamp(foam * .85 + lace * .5 + crest * .25 * (1. - uNight * .85), 0., 1.));
        gl_FragColor = vec4(col, 1.);
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

// Schaum- und Lagunenkarte aus den Formen der Stadt
export function makeFoamMap(shapes, rect, px = 2048) {
  const ppu = px / rect.size;
  const draw = () => {
    const c = document.createElement('canvas'); c.width = c.height = px;
    const g = c.getContext('2d'); g.fillStyle = '#fff';
    for (const s of shapes) {
      g.save();
      g.translate((s.x - rect.x0) * ppu, (s.z - rect.z0) * ppu);
      g.rotate(-s.rot);
      if (s.circle) { g.beginPath(); g.arc(0, 0, s.w * ppu / 2, 0, Math.PI * 2); g.fill(); }
      else g.fillRect(-s.w * ppu / 2, -s.d * ppu / 2, s.w * ppu, s.d * ppu);
      g.restore();
    }
    return c;
  };
  const shapesC = draw();
  const blur = (src, u) => {
    const c = document.createElement('canvas'); c.width = c.height = px;
    const g = c.getContext('2d'); g.filter = `blur(${Math.max(1, u * ppu)}px)`; g.drawImage(src, 0, 0);
    return g.getImageData(0, 0, px, px).data;
  };
  const near = blur(shapesC, .9), far = blur(shapesC, 11);
  const out = new Uint8Array(px * px * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = near[i + 3];
    out[i + 1] = Math.min(255, far[i + 3] * 1.8);
    out[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(out, px, px, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
