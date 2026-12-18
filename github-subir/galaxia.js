// ═══ Núcleo Astrovia — a mesma galáxia de partículas do site, em WebGL puro ═══
// Uso: Galaxia(canvas, { lugar:(larg,alt)=>({fx,fy,s}), densidade, fps, intro })
// Devolve { ligar(), desligar() } ou null quando a máquina não tem WebGL decente
// (nesse caso a tela continua igual, só sem a galáxia).
(function () {
  const VERT = `
  uniform float uT,uI,uPx,uL; uniform mat4 uMV,uP; uniform mat3 uR0,uR1,uR2,uR3;
  attribute vec3 aPos,aStart; attribute vec4 aOrb,aInf;
  varying vec3 vC; varying float vA;
  uniform vec3 AZUL,ROXO,uMeio,uHalo,uTinta,uTinta2; // cores da marca (ver CORES)
  void main(){
    float kind=aInf.x, seed=aInf.y, tint=aInf.z; vec3 alvo, cor; float g=1.;
    if(kind<.5){
      vec3 p=aPos*(1.+.035*sin(uT*1.7+seed*6.2831)+.02*sin(uT*.6)); alvo=p;
      float q=pow(1.-clamp(tint,0.,1.),2.2);
      vec3 base=seed<.30?ROXO:mix(AZUL,uMeio,seed*.55);
      cor=mix(base,vec3(.90,.98,1.),q); g=1.15+q*.9;
    } else if(kind<1.5){
      float a=aOrb.y+uT*aOrb.z; vec3 l=vec3(cos(a)*aOrb.x,sin(a)*aOrb.x,0.)+aPos;
      alvo=(aOrb.w<.5?uR0:aOrb.w<1.5?uR1:aOrb.w<2.5?uR2:uR3)*l;
      cor=tint>.9?ROXO:mix(AZUL,vec3(.75,.97,1.),tint*.6); g=tint>.9?1.2:.95;
    } else if(kind>2.5){ alvo=vec3(0.); cor=uHalo; g=.62+.05*sin(uT*1.7); }
    else { alvo=aPos; cor=mix(vec3(.55,.85,1.),ROXO,step(.95,tint)); g=.55; }
    // tema claro: tinta escura sobre branco no lugar de luz sobre preto
    if(uL>.5){ cor=mix(uTinta,uTinta2,step(.15,cor.r-cor.g)); g=kind>2.5?.22:1.; }
    float d=clamp(uI*1.55-seed*.55,0.,1.), e=1.-pow(1.-d,3.), voo=step(kind,1.5);
    vec3 p=mix(aStart,alvo,kind>1.5?1.:e); p+=vec3(-aStart.z,0.,aStart.x)*.12*sin(d*3.1416)*voo;
    float v=sin(d*3.1416)*voo; cor=mix(cor,vec3(1.),v*.55*(1.-uL));
    vec4 mv=uMV*vec4(p,1.); float dist=max(-mv.z,.05);
    gl_Position=uP*mv; gl_PointSize=aInf.w*uPx*(1.+v*1.4)*(30./dist);
    vC=uL>.5?cor:cor*g;
    vA=kind>2.5?smoothstep(.3,1.,uI):smoothstep(.35,1.6,dist)*smoothstep(42.,10.,dist)*(kind>1.5?(.6+.4*sin(uT*(.6+seed*2.)+seed*40.))*smoothstep(0.,.6,uI):1.);
    if(uL>.5) vA*=g*1.25;
  }`;
  const FRAG = `precision mediump float; varying vec3 vC; varying float vA; uniform float uF,uLf;
  void main(){ float d=length(gl_PointCoord-vec2(.5)); if(d>.5)discard; float c=smoothstep(.5,0.,d); float a=min(c*c*vA*uF,1.); gl_FragColor=vec4(vC*a,a*uLf); }`;
  const CORES = {
    astrovia: { AZUL: [.133, .827, .933], ROXO: [1, .184, .816], uMeio: [.16, .46, 1], uHalo: [.07, .46, .74], uTinta: [.01, .47, .62], uTinta2: [.78, .10, .62] },
    pinho: { AZUL: [.30, .52, 1], ROXO: [1, .42, .10], uMeio: [.10, .25, .95], uHalo: [.08, .20, .72], uTinta: [.03, .15, .62], uTinta2: [.89, .34, .04] },
  };
  const ANEIS = [[1.55, [1.18, 0, -.62], .16, .05], [2.05, [1.22, .1, -.55], -.11, .08], [2.6, [1.1, -.12, -.7], .07, .12], [3.25, [1.3, .05, -.5], -.045, .2]];

  function euler(x, y, z) {
    const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
    return [c * e, a * f + b * e * d, b * f - a * e * d, -c * f, a * e - b * f * d, b * e + a * f * d, d, -b * c, a * c];
  }
  function semente() { let t = 11; return () => { t = t + 1831565813 >>> 0; let e = t; e = Math.imul(e ^ e >>> 15, e | 1); e ^= e + Math.imul(e ^ e >>> 7, e | 61); return ((e ^ e >>> 14) >>> 0) / 4294967296; }; }
  function particulas(k) {
    const t = semente(), n = 3400 * k | 0, r = 1500 * k | 0, s = 2600 * k | 0, dados = [];
    const por = (kind, pos, seed, tint, size, orb) => {
      const c = t() * Math.PI * 2, m = Math.acos(2 * t() - 1), h = 9 + t() * 9;
      dados.push(...pos, h * Math.sin(m) * Math.cos(c), h * Math.sin(m) * Math.sin(c) * .7, h * Math.cos(m) - 2, ...(orb || [0, 0, 0, 0]), kind, seed, tint, size);
    };
    for (let i = 0; i < n; i++) { const e = t() * Math.PI * 2, q = Math.acos(2 * t() - 1), casca = t() < .62, R = casca ? .92 + t() * .12 : Math.pow(t(), 1.8) * .9; por(0, [R * Math.sin(q) * Math.cos(e), R * Math.sin(q) * Math.sin(e), R * Math.cos(q)], t(), R, casca ? 1 + t() * .7 : .9 + t() * 1.1); }
    ANEIS.forEach((a, id) => { for (let i = 0; i < r; i++) { const j = () => (t() - .5) * a[3]; por(1, [j(), j(), j() * .6], t(), t() < .1 ? .9 + t() * .1 : t() * .5, t() < .04 ? 2.2 : .55 + t() * .7, [a[0] + j() * 2, t() * Math.PI * 2, a[2] * (.85 + t() * .3), id]); } });
    for (let i = 0; i < s; i++) { const e = t() * Math.PI * 2, q = Math.acos(2 * t() - 1), R = 5 + Math.pow(t(), .7) * 22; por(2, [R * Math.sin(q) * Math.cos(e), R * Math.sin(q) * Math.sin(e) * .65, R * Math.cos(q) - 4], t(), t(), .35 + t() * .9); }
    por(3, [0, 0, 0], .5, 0, 175); // halo azul em volta do núcleo
    return new Float32Array(dados);
  }

  window.Galaxia = function (cv, o) {
    const gl = cv.getContext('webgl', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true, failIfMajorPerformanceCaveat: true });
    if (!gl) return null;
    const sh = (tipo, src) => { const s = gl.createShader(tipo); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn('galáxia:', gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
    gl.useProgram(pr);
    const d = particulas(o.densidade || 1), total = d.length / 14;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    [['aPos', 3, 0], ['aStart', 3, 12], ['aOrb', 4, 24], ['aInf', 4, 40]].forEach(([n, q, off]) => { const l = gl.getAttribLocation(pr, n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, q, gl.FLOAT, false, 56, off); });
    const u = n => gl.getUniformLocation(pr, n), U = { t: u('uT'), i: u('uI'), px: u('uPx'), mv: u('uMV'), p: u('uP'), f: u("uF"), l: u("uL"), lf: u("uLf") };
    ANEIS.forEach((a, i) => gl.uniformMatrix3fv(u('uR' + i), false, euler(...a[1])));
    let marca = '';
    const pintar = () => { const m = document.documentElement.getAttribute('data-marca') === 'pinho' ? 'pinho' : 'astrovia'; if (m === marca) return; marca = m; Object.entries(CORES[m]).forEach(([k, v]) => gl.uniform3fv(u(k), v)); };
    pintar();
    gl.uniform1f(U.f, o.forca || .85);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 0);
    const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const passo = 1000 / (o.fps || 60), tg = Math.tan(21 * Math.PI / 180);
    let raf = 0, ultimo = 0, T = 0, ini = 0, mx = 0, my = 0, tx = 0, ty = 0, lentos = 0, L = 0, A = 0, dpr = 1;
    const mover = e => { mx = e.clientX / innerWidth * 2 - 1; my = 1 - e.clientY / innerHeight * 2; };
    function medir() {
      const w = cv.clientWidth, h = cv.clientHeight; dpr = Math.min(devicePixelRatio || 1, o.dpr || 1.5);
      if (!w || !h) return false;
      if (w !== L || h !== A || cv.width !== Math.round(w * dpr)) { L = w; A = h; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); gl.viewport(0, 0, cv.width, cv.height); }
      return true;
    }
    function quadro(agora) {
      raf = parado ? 0 : requestAnimationFrame(quadro);
      if (!parado && agora - ultimo < passo - 2) return;
      const dt = Math.min((agora - ultimo) / 1000 || 0, .05);
      // computador sem fôlego: congela a galáxia em vez de deixar o sistema lento
      if (agora - ultimo > 120 && ultimo) { if (++lentos > 25) { cancelAnimationFrame(raf); raf = 0; } } else if (lentos) lentos -= .5;
      ultimo = agora; if (!medir()) return;
      T += dt; ini = ini || agora;
      const q = parado || o.intro === false ? 1 : Math.min(1, (agora - ini) / 2600), intro = q < .5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2;
      tx += (my * .22 - tx) * .05; ty += (mx * .35 - ty) * .05;
      const lg = o.lugar(L, A), s = lg.s, vh = 2 * 9.5 * tg, vw = vh * L / A, r = euler(tx, ty + (parado ? 0 : Math.sin(T * .05) * .35), 0);
      gl.uniformMatrix4fv(U.mv, false, [r[0] * s, r[1] * s, r[2] * s, 0, r[3] * s, r[4] * s, r[5] * s, 0, r[6] * s, r[7] * s, r[8] * s, 0, (lg.fx - .5) * vw, (.5 - lg.fy) * vh, -9.5, 1]);
      const f = 1 / tg, n = .05, F = 80; gl.uniformMatrix4fv(U.p, false, [f * A / L, 0, 0, 0, 0, f, 0, 0, 0, 0, (F + n) / (n - F), -1, 0, 0, 2 * F * n / (n - F), 0]);
      pintar(); gl.uniform1f(U.t, T); gl.uniform1f(U.i, intro); gl.uniform1f(U.px, dpr * Math.max(.5, Math.min(1, A / 820)));
      const claro = !o.escuro && document.documentElement.getAttribute("data-theme") === "light" ? 1 : 0;
      gl.uniform1f(U.l, claro); gl.uniform1f(U.lf, claro);
      gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.POINTS, 0, total);
    }
    let quer = false;
    const ligar = () => { quer = true; if (!raf && !document.hidden) { ultimo = 0; raf = requestAnimationFrame(quadro); } };
    const parar = () => { cancelAnimationFrame(raf); raf = 0; };
    addEventListener('pointermove', mover, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) parar(); else if (quer) ligar(); });
    if (parado) addEventListener('resize', () => { if (quer) requestAnimationFrame(quadro); });
    return { ligar, desligar: () => { quer = false; parar(); } };
  };
})();
