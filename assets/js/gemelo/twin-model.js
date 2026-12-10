/* Práctica 5.4 · Visor 3D del gemelo (Three.js). Arma la jerarquía articulada con las piezas STL de
   modelo/excavadora.scad (cada una en su marco local, con el origen en el pasador real), aplica materiales
   PBR y en cada cuadro integra la cinemática de twin-motion.js con delta acotado.
   Marco: el grupo `excavator` trabaja en mm con Z arriba (OpenSCAD); se gira −90° en X y se escala a metros. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GEMELO } from './twin-config.js';

const CAMARA_INICIAL = { pos: new THREE.Vector3(0.25, 0.16, 0.28), objetivo: new THREE.Vector3(0.04, 0.04, 0) };
const v3 = (p) => new THREE.Vector3(p[0], p[1], p[2]);

/**
 * @param {{ contenedor: HTMLElement, movimiento: object, alProgreso?: (hechas:number, total:number) => void,
 *           alCuadro?: (info:{fps:number, fin:string|null, codigo?:string}) => void, cfg?: object }} o
 */
export async function crearVisor({ contenedor, movimiento, alProgreso = () => {}, alCuadro = () => {}, cfg = GEMELO }) {
  /* ---------- escena ---------- */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;   // conserva los tonos lavanda/rosa de la paleta
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  contenedor.append(renderer.domElement);

  const escena = new THREE.Scene();
  escena.fog = new THREE.Fog(0x1a1340, 1.2, 3.2);
  const camara = new THREE.PerspectiveCamera(38, 1, 0.01, 10);
  camara.position.copy(CAMARA_INICIAL.pos);

  const controles = new OrbitControls(camara, renderer.domElement);
  controles.target.copy(CAMARA_INICIAL.objetivo);
  controles.enableDamping = true;
  controles.minDistance = 0.12;
  controles.maxDistance = 1.6;
  controles.maxPolarAngle = Math.PI * 0.49;   // no pasar debajo del piso
  controles.update();

  escena.add(new THREE.HemisphereLight(0xd9c8ff, 0x231a4a, 0.9));
  const sol = new THREE.DirectionalLight(0xfff1fa, 2.1);
  sol.position.set(0.5, 0.9, 0.35);
  sol.castShadow = true;
  sol.shadow.mapSize.set(1024, 1024);
  Object.assign(sol.shadow.camera, { left: -0.4, right: 0.4, top: 0.4, bottom: -0.4, near: 0.1, far: 2.5 });
  sol.shadow.bias = -0.0004;
  sol.shadow.normalBias = 0.002;
  escena.add(sol, sol.target);
  const relleno = new THREE.DirectionalLight(0xf4b8e4, 0.7);  // contraluz rosa (Noche morada)
  relleno.position.set(-0.6, 0.3, -0.5);
  escena.add(relleno);

  // patio: piso que recibe sombras + cuadrícula lavanda + anillo del límite del patio
  const piso = new THREE.Mesh(new THREE.CircleGeometry(2, 64), new THREE.MeshStandardMaterial({ color: 0x241a52, roughness: 0.95 }));
  piso.rotation.x = -Math.PI / 2;
  piso.receiveShadow = true;
  const rejilla = new THREE.GridHelper(2, 40, 0x9d86ff, 0x4b3c8c);
  rejilla.material.transparent = true;
  rejilla.material.opacity = 0.35;
  rejilla.position.y = 0.0005;
  const lim = cfg.TRASLACION.LIMITE_PATIO_M;
  const anillo = new THREE.Mesh(new THREE.RingGeometry(lim - 0.004, lim, 96), new THREE.MeshBasicMaterial({ color: 0xf4b8e4, transparent: true, opacity: 0.45 }));
  anillo.rotation.x = -Math.PI / 2;
  anillo.position.y = 0.001;
  escena.add(piso, rejilla, anillo);

  /* ---------- jerarquía (6.1) ---------- */
  const base = new THREE.Group();            // desplazamiento sobre el piso (x, z, yaw) en metros
  base.name = 'base';
  escena.add(base);
  const nodos = {};
  for (const n of cfg.JERARQUIA) {
    const g = new THREE.Group();
    g.name = n.nodo;
    g.position.copy(v3(n.pos));
    nodos[n.nodo] = g;
    (n.padre ? nodos[n.padre] : base).add(g);
  }
  nodos.excavator.rotation.x = -Math.PI / 2;
  nodos.excavator.scale.setScalar(cfg.ESCALA);

  const mats = Object.fromEntries(Object.entries(cfg.MATERIALES).map(([k, m]) => [k, new THREE.MeshStandardMaterial(m)]));

  /* ---------- piezas STL ---------- */
  const cargador = new STLLoader();
  const archivos = [...cfg.MALLAS.map((m) => m.archivo), 'rueda.stl'];
  let hechas = 0;
  alProgreso(0, archivos.length);
  const geometrias = Object.fromEntries(await Promise.all(archivos.map(async (a) => {
    const g = await cargador.loadAsync(cfg.RUTA_MODELO + a);
    alProgreso(++hechas, archivos.length);
    return [a, g];
  })));
  for (const m of cfg.MALLAS) {
    const malla = new THREE.Mesh(geometrias[m.archivo], mats[m.material]);
    malla.name = m.archivo.replace('.stl', '');
    malla.castShadow = m.material !== 'vidrio';
    malla.receiveShadow = true;
    nodos[m.nodo].add(malla);
  }

  /* ---------- orugas: banda de zapatas sobre un óvalo + ruedas que giran ---------- */
  const O = cfg.ORUGA;
  const radio = O.ALTO / 2;
  const recta = O.LARGO - O.ALTO;
  const perimetro = 2 * recta + 2 * Math.PI * radio;
  /** s (mm a lo largo de la banda) → punto y ángulo. Recorre arriba hacia el frente y abajo hacia atrás. */
  function sobreBanda(s) {
    let d = ((s % perimetro) + perimetro) % perimetro;
    const h = recta / 2;
    if (d < recta) return { x: -h + d, z: O.ALTO, a: 0 };
    d -= recta;
    if (d < Math.PI * radio) { const t = d / radio; return { x: h + radio * Math.sin(t), z: radio + radio * Math.cos(t), a: -t }; }
    d -= Math.PI * radio;
    if (d < recta) return { x: h - d, z: 0, a: -Math.PI };
    d -= recta;
    const t = d / radio;
    return { x: -h - radio * Math.sin(t), z: radio - radio * Math.cos(t), a: -Math.PI - t };
  }
  const forma = new THREE.Shape();
  const r2 = radio - 2.5;
  forma.absarc(recta / 2, radio, r2, -Math.PI / 2, Math.PI / 2, false);
  forma.absarc(-recta / 2, radio, r2, Math.PI / 2, Math.PI * 1.5, false);
  const cuerpoOruga = new THREE.ExtrudeGeometry(forma, { depth: O.ANCHO - 4, bevelEnabled: false, curveSegments: 16 });
  cuerpoOruga.rotateX(Math.PI / 2);                                // extrusión a lo largo de Y
  cuerpoOruga.translate(0, (O.ANCHO - 4) / 2, 0);
  const zapata = new THREE.BoxGeometry(perimetro / O.ZAPATAS * 0.78, O.ANCHO, 2.4);
  const bandas = {};
  for (const lado of ['track_left', 'track_right']) {
    const cuerpo = new THREE.Mesh(cuerpoOruga, mats.oruga);
    cuerpo.castShadow = true;
    nodos[lado].add(cuerpo);
    const zapatas = new THREE.InstancedMesh(zapata, mats.oruga, O.ZAPATAS);
    zapatas.castShadow = true;
    zapatas.receiveShadow = true;
    nodos[lado].add(zapatas);
    const ruedas = O.RUEDAS_X.map((x, i) => {
      const extremo = i === 0 || i === O.RUEDAS_X.length - 1;
      const rueda = new THREE.Mesh(geometrias['rueda.stl'], mats.rueda);
      rueda.position.set(x, 0, extremo ? radio : O.RUEDA_D / 2 + 0.5);
      rueda.scale.setScalar(extremo ? 1 : 0.62);
      rueda.castShadow = true;
      nodos[lado].add(rueda);
      return { rueda, r: (extremo ? O.RUEDA_D : O.RUEDA_D * 0.62) / 2 };
    });
    bandas[lado] = { zapatas, ruedas };
  }
  const tmp = new THREE.Object3D();
  function pintarBanda(lado, faseM) {
    const s0 = faseM * 1000;                 // m → mm
    const { zapatas, ruedas } = bandas[lado];
    for (let i = 0; i < O.ZAPATAS; i++) {
      const p = sobreBanda(s0 + (i * perimetro) / O.ZAPATAS);
      tmp.position.set(p.x, 0, p.z);
      tmp.rotation.set(0, -p.a, 0);
      tmp.updateMatrix();
      zapatas.setMatrixAt(i, tmp.matrix);
    }
    zapatas.instanceMatrix.needsUpdate = true;
    for (const { rueda, r } of ruedas) rueda.rotation.y = s0 / r;
  }

  /* ---------- pistones visuales entre anclajes reales ---------- */
  const cilindro = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
  cilindro.translate(0, 0.5, 0);             // base en el origen, crece hacia +Y
  const pistones = cfg.PISTONES.map((p) => {
    const camisa = new THREE.Mesh(cilindro, mats.camisa);
    const vastago = new THREE.Mesh(cilindro, mats.piston);
    camisa.castShadow = vastago.castShadow = true;
    nodos.excavator.add(camisa, vastago);
    return { ...p, camisa, vastago };
  });
  const A = new THREE.Vector3(); const B = new THREE.Vector3(); const D = new THREE.Vector3();
  const arriba = new THREE.Vector3(0, 1, 0);
  function pintarPistones() {
    nodos.excavator.updateMatrixWorld(true);
    const inv = nodos.excavator.matrixWorld.clone().invert();
    for (const p of pistones) {
      A.copy(v3(p.desde.pos)).applyMatrix4(nodos[p.desde.nodo].matrixWorld).applyMatrix4(inv);
      B.copy(v3(p.hasta.pos)).applyMatrix4(nodos[p.hasta.nodo].matrixWorld).applyMatrix4(inv);
      D.subVectors(B, A);
      const largo = D.length();
      D.normalize();
      p.camisa.position.copy(A);
      p.camisa.quaternion.setFromUnitVectors(arriba, D);
      p.camisa.scale.set(p.d, largo * 0.58, p.d);
      p.vastago.position.copy(B);
      p.vastago.quaternion.setFromUnitVectors(arriba, D.clone().negate());
      p.vastago.scale.set(p.d * 0.5, largo * 0.6, p.d * 0.5);
    }
  }

  /* ---------- luces de trabajo y baliza (comando LUCES) ---------- */
  const faroMat = new THREE.MeshStandardMaterial({ color: 0xFFF6D6, emissive: 0xFFF6D6, emissiveIntensity: 0 });
  const balizaMat = new THREE.MeshStandardMaterial({ color: 0xFF9F1C, emissive: 0xFF8A00, emissiveIntensity: 0, transparent: true, opacity: 0.9 });
  const faros = [];
  for (const y of [9, 33]) {
    const faro = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.5, 16), faroMat);
    faro.rotation.z = Math.PI / 2;
    faro.position.set(26.8, y, 41);
    nodos.cabin.add(faro);
    const luz = new THREE.SpotLight(0xFFF1C8, 0, 0.9, 0.5, 0.6, 1.5);
    luz.position.set(27, y, 41);
    luz.target.position.set(140, y, -20);
    nodos.cabin.add(luz, luz.target);
    faros.push(luz);
  }
  const baliza = new THREE.Mesh(new THREE.SphereGeometry(3, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), balizaMat);
  baliza.rotation.x = Math.PI / 2;
  baliza.position.set(8, 21, 47);
  nodos.cabin.add(baliza);

  /* ---------- pose → nodos ---------- */
  function aplicarPose(p, t) {
    base.position.set(p.x, 0, p.z);
    base.rotation.y = p.yaw;
    nodos.turret_pivot.rotation.z = p.turret;
    nodos.boom_pivot.rotation.y = -p.boom;
    nodos.stick_pivot.rotation.y = -p.stick;
    nodos.bucket_pivot.rotation.y = -p.bucket;
    pintarBanda('track_left', p.faseIzq);
    pintarBanda('track_right', p.faseDer);
    pintarPistones();
    const on = movimiento.luces;
    faroMat.emissiveIntensity = on ? 2.2 : 0;
    for (const f of faros) f.intensity = on ? 1.4 : 0;
    balizaMat.emissiveIntensity = on ? 1.2 + Math.sin(t / 120) * 1.2 : 0;
  }

  /* ---------- seguimiento suave de la cámara al desplazarse ---------- */
  const previo = new THREE.Vector3();
  function seguir() {
    D.set(base.position.x - previo.x, 0, base.position.z - previo.z);
    if (D.lengthSq() > 0) { camara.position.add(D); controles.target.add(D); sol.position.add(D); sol.target.position.add(D); previo.copy(base.position); }
  }

  /* ---------- tamaño, visibilidad y bucle ---------- */
  function ajustar() {
    const { clientWidth: w, clientHeight: h } = contenedor;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camara.aspect = w / h;
    camara.zoom = Math.min(1, Math.max(0.6, camara.aspect / 1.2));   // panel alto y angosto: abre el encuadre para que quepa entera
    camara.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(ajustar);
  ro.observe(contenedor);
  ajustar();

  let previoT = performance.now();
  let cuadros = 0; let ventana = previoT; let fps = 0;
  let id = 0;
  function bucle(t) {
    id = requestAnimationFrame(bucle);
    const dt = Math.min((t - previoT) / 1000, cfg.DT_MAX_S);   // delta en segundos, acotado (7.2)
    previoT = t;
    const r = movimiento.paso(dt, Date.now());          // la cinemática avanza aunque la ventana esté escondida
    if (r.fin) alCuadro({ fps, fin: r.fin, codigo: r.codigo });
    if (document.hidden || !contenedor.isConnected || !contenedor.offsetParent) return;  // sin dibujar fuera de pantalla
    aplicarPose(movimiento.pose, t);
    seguir();
    controles.update();
    renderer.render(escena, camara);
    cuadros++;
    if (t - ventana >= 1000) { fps = Math.round((cuadros * 1000) / (t - ventana)); cuadros = 0; ventana = t; }
    alCuadro({ fps, fin: null });
  }
  aplicarPose(movimiento.pose, 0);
  id = requestAnimationFrame(bucle);

  return {
    /** Restablece SOLO la vista (cámara). */
    restablecerVista() {
      camara.position.copy(CAMARA_INICIAL.pos).add(base.position);
      controles.target.copy(CAMARA_INICIAL.objetivo).add(base.position);
      previo.copy(base.position);
      controles.update();
    },
    /** Reset visual completo: pose inicial (no mueve el vehículo físico). */
    restablecerPose() {
      movimiento.restablecer();
      previo.set(0, 0, 0);
      aplicarPose(movimiento.pose, 0);
      this.restablecerVista();
    },
    ajustar,
    nodos,
    destruir() {
      cancelAnimationFrame(id);
      ro.disconnect();
      controles.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
