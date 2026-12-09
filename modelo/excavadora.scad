// =====================================================================================================
// Práctica 5.4 · Gemelo digital — Mini excavadora RC de juguete (vehículo de Lisset Gutiérrez Cruz)
// Modelo paramétrico en OpenSCAD. Cada pieza móvil se exporta a STL por separado y en SU marco local,
// con el origen en el centro del pasador real (no en el centro geométrico):
//
//   openscad -D 'parte="boom"' -o boom.stl excavadora.scad        (o:  sh modelo/exportar.sh)
//
// Ejes (OpenSCAD): X = frente del vehículo (lado del brazo), Y = izquierda, Z = arriba. Unidades: mm.
// En Three.js se gira -90° en X (Z → Y) y se escala 0.001 (mm → m).
//
// ⚠ TODAS las medidas marcadas «supuesto» son provisionales: se reemplazan por las medidas reales de la
//   excavadora física (tabla en modelo/MEDIDAS.md) y se vuelve a exportar.
// =====================================================================================================

parte = "ensamble";   // chassis | rueda | turret | cabin | glass | boom | stick | bucket | teeth | ensamble
$fn = 32;

// ---------------- Medidas (mm) ----------------
// Tren de rodaje
ORUGA_LARGO   = 110;   // supuesto: largo total de cada oruga
ORUGA_ANCHO   = 20;    // supuesto
ORUGA_ALTO    = 26;    // supuesto: del suelo a la parte alta de la oruga
TROCHA        = 62;    // supuesto: separación entre centros de orugas
RUEDA_D       = 18;    // supuesto: diámetro de rueda guía / dentada
BASTIDOR      = [70, 40, 12];  // supuesto: bastidor central entre orugas (largo, ancho, alto)
ALTURA_GIRO   = 28;    // supuesto: altura del plano de giro de la plataforma sobre el suelo

// Plataforma giratoria (marco turret_pivot: origen en el eje de giro, sobre el rodamiento)
PLAT          = [92, 74, 7];   // supuesto: plataforma (largo, ancho, alto)
PLAT_X0       = -50;           // supuesto: borde trasero de la plataforma respecto al eje de giro
MOTOR         = [36, 72, 22];  // supuesto: cofre del motor (trasero)
CONTRAPESO_R  = 36;            // supuesto: radio del contrapeso trasero redondeado

// Cabina (frente izquierda, sobre la plataforma)
CABINA        = [34, 30, 40];  // supuesto
CABINA_POS    = [-8, 6, PLAT[2]];  // supuesto: esquina trasera-derecha-inferior de la cabina

// Brazo principal (boom): pasador en la plataforma → pasador del brazo secundario
BOOM_PIVOTE   = [40, -14, 16]; // supuesto: pasador del boom en el marco turret_pivot
BOOM_LARGO    = 85;            // supuesto: distancia entre pasadores
BOOM_ANCHO    = 14;
BOOM_ALTO     = 16;
BOOM_CODO     = 0.42;          // fracción del largo donde está el codo (forma de plátano)
BOOM_FLECHA   = 14;            // altura del codo sobre la línea entre pasadores

// Brazo secundario (stick): pasador del boom → pasador del cucharón
STICK_LARGO   = 60;            // supuesto
STICK_ANCHO   = 10;
STICK_ALTO    = 13;

// Cucharón (bucket)
BUCKET_ANCHO  = 30;            // supuesto
BUCKET_PROF   = 28;            // supuesto: del pasador a la punta de los dientes
BUCKET_ALTO   = 22;
DIENTES       = 5;

PASADOR_D     = 5;

// ---------------- Utilidades ----------------
module caja_redonda(t, r = 2) {
  hull() for (x = [r, t[0] - r], y = [r, t[1] - r], z = [r, t[2] - r]) translate([x, y, z]) sphere(r, $fn = 12);
}
module pasador(ancho) { rotate([90, 0, 0]) cylinder(d = PASADOR_D, h = ancho + 4, center = true); }

// ---------------- Piezas ----------------
// chassis: bastidor central + bastidores laterales de las orugas (marco raíz, suelo en z = 0)
module chassis() {
  translate([-BASTIDOR[0] / 2, -BASTIDOR[1] / 2, 8]) caja_redonda(BASTIDOR, 2);
  // corona del rodamiento de giro
  translate([0, 0, 8 + BASTIDOR[2]]) cylinder(d = 46, h = ALTURA_GIRO - 8 - BASTIDOR[2]);
  // bastidores laterales (por dentro de la banda)
  for (s = [-1, 1]) translate([-(ORUGA_LARGO - RUEDA_D) / 2, s * TROCHA / 2 - 4, RUEDA_D / 2 - 3])
    cube([ORUGA_LARGO - RUEDA_D, 8, 8]);
  // cuchilla niveladora delantera (rasgo de la excavadora)
  translate([ORUGA_LARGO / 2 - 6, -TROCHA / 2 - 4, 3]) cube([6, TROCHA + 8, 9]);
}

// rueda: rueda guía / dentada genérica (se repite en Three.js y gira con la oruga)
module rueda() {
  rotate([90, 0, 0]) difference() {
    union() {
      cylinder(d = RUEDA_D, h = ORUGA_ANCHO - 6, center = true);
      for (a = [0:45:315]) rotate([0, 0, a]) translate([RUEDA_D / 2 - 1, 0, 0]) cube([3, 3, ORUGA_ANCHO - 6], center = true);
    }
    cylinder(d = 4, h = ORUGA_ANCHO, center = true);
  }
}

// turret: plataforma + cofre del motor + contrapeso + soporte del boom (marco turret_pivot)
module turret() {
  translate([PLAT_X0, -PLAT[1] / 2, 0]) caja_redonda(PLAT, 2);
  // cofre del motor con rejilla
  difference() {
    translate([PLAT_X0 + 2, -MOTOR[1] / 2, PLAT[2]]) caja_redonda(MOTOR, 4);
    for (i = [0:4]) translate([PLAT_X0 + 8 + i * 5, -MOTOR[1] / 2 + 8, PLAT[2] + MOTOR[2] - 1.5]) cube([2.5, 24, 3]);
  }
  // contrapeso trasero redondeado
  intersection() {
    translate([PLAT_X0 + CONTRAPESO_R - 4, 0, 0]) cylinder(r = CONTRAPESO_R, h = PLAT[2] + MOTOR[2] - 4, $fn = 64);
    translate([PLAT_X0 - 2, -PLAT[1] / 2, 0]) cube([14, PLAT[1], PLAT[2] + MOTOR[2]]);
  }
  // soporte (orejetas) del pasador del boom
  for (s = [-1, 1]) translate([BOOM_PIVOTE[0] - 8, BOOM_PIVOTE[1] + s * (BOOM_ANCHO / 2 + 2) - 2, PLAT[2]])
    hull() { cube([16, 4, 2]); translate([8, 0, BOOM_PIVOTE[2] - PLAT[2]]) rotate([-90, 0, 0]) cylinder(d = 10, h = 4); }
  translate([BOOM_PIVOTE[0], BOOM_PIVOTE[1], BOOM_PIVOTE[2]]) pasador(BOOM_ANCHO + 8);
}

// cabin: cuerpo de la cabina con huecos para los vidrios (marco turret_pivot)
module cabin() {
  translate(CABINA_POS) difference() {
    caja_redonda(CABINA, 3);
    // frente, costados y trasera: huecos poco profundos donde va el vidrio
    translate([CABINA[0] - 1.5, 4, 8]) cube([3, CABINA[1] - 8, CABINA[2] - 13]);
    for (y = [-1.5, CABINA[1] - 1.5]) translate([5, y, 10]) cube([CABINA[0] - 10, 3, CABINA[2] - 15]);
    translate([-1.5, 5, 16]) cube([3, CABINA[1] - 10, CABINA[2] - 21]);
  }
  // pasamanos
  translate([CABINA_POS[0] + 4, CABINA_POS[1] + CABINA[1] + 1, CABINA_POS[2] + 6]) cube([2, 2, CABINA[2] - 10]);
}

// glass: vidrios de la cabina (se pintan aparte, material translúcido oscuro)
module glass() {
  translate(CABINA_POS) {
    translate([CABINA[0] - 1.2, 4, 8]) cube([1, CABINA[1] - 8, CABINA[2] - 13]);
    for (y = [-1.0, CABINA[1]]) translate([5, y, 10]) cube([CABINA[0] - 10, 1, CABINA[2] - 15]);
    translate([-0.8, 5, 16]) cube([1, CABINA[1] - 10, CABINA[2] - 21]);
  }
}

// boom: marco boom_pivot (origen en su pasador, extiende hacia +X; el pasador del stick queda en [BOOM_LARGO,0,0])
module boom() {
  codo = [BOOM_LARGO * BOOM_CODO, 0, BOOM_FLECHA];
  module seccion(p, s = 1) translate(p) cube([2, BOOM_ANCHO * s, BOOM_ALTO * s], center = true);
  hull() { seccion([0, 0, 0], 0.9); seccion(codo); }
  hull() { seccion(codo); seccion([BOOM_LARGO, 0, 0], 0.75); }
  // ojos de los pasadores y anclaje del pistón del stick
  rotate([90, 0, 0]) cylinder(d = 12, h = BOOM_ANCHO, center = true);
  translate([BOOM_LARGO, 0, 0]) rotate([90, 0, 0]) cylinder(d = 11, h = BOOM_ANCHO * 0.75, center = true);
  translate(codo + [0, 0, BOOM_ALTO / 2]) rotate([90, 0, 0]) cylinder(d = 7, h = BOOM_ANCHO + 2, center = true);
  translate([BOOM_LARGO, 0, 0]) pasador(BOOM_ANCHO);
}

// stick: marco stick_pivot (origen en el pasador del boom; el pasador del cucharón queda en [STICK_LARGO,0,0])
module stick() {
  hull() {
    translate([-10, 0, 0]) rotate([90, 0, 0]) cylinder(d = STICK_ALTO, h = STICK_ANCHO, center = true);
    translate([STICK_LARGO, 0, 0]) rotate([90, 0, 0]) cylinder(d = STICK_ALTO * 0.7, h = STICK_ANCHO, center = true);
  }
  translate([-10, 0, STICK_ALTO / 2]) rotate([90, 0, 0]) cylinder(d = 6, h = STICK_ANCHO + 2, center = true);  // anclaje pistón
  translate([STICK_LARGO, 0, 0]) pasador(STICK_ANCHO);
}

// bucket: marco bucket_pivot (origen en el pasador; en pose 0 abre hacia +X y abajo)
module bucket() {
  difference() {
    hull() {
      rotate([90, 0, 0]) cylinder(d = 9, h = BUCKET_ANCHO, center = true);
      translate([BUCKET_PROF * 0.55, 0, -BUCKET_ALTO * 0.85]) rotate([90, 0, 0]) cylinder(d = 6, h = BUCKET_ANCHO, center = true);
      translate([BUCKET_PROF - 4, 0, -2]) cube([2, BUCKET_ANCHO, 2], center = true);
    }
    // hueco interior del cucharón
    translate([4, 0, -3]) hull() {
      translate([BUCKET_PROF * 0.45, 0, -BUCKET_ALTO * 0.62]) rotate([90, 0, 0]) cylinder(d = 5, h = BUCKET_ANCHO - 4, center = true);
      translate([BUCKET_PROF, 0, 6]) cube([1, BUCKET_ANCHO - 4, 1], center = true);
      translate([0, 0, 6]) cube([1, BUCKET_ANCHO - 4, 1], center = true);
    }
  }
}

// teeth: dientes del cucharón (material metálico aparte)
module teeth() {
  for (i = [0:DIENTES - 1]) {
    y = -BUCKET_ANCHO / 2 + 3 + i * (BUCKET_ANCHO - 6) / (DIENTES - 1);
    translate([BUCKET_PROF - 3, y, -2]) rotate([0, 90, 0]) cylinder(d1 = 3.6, d2 = 1.2, h = 6, $fn = 8);
  }
}

// ---------------- Ensamble de referencia (solo para revisar en OpenSCAD) ----------------
module ensamble(giro = 0, a_boom = 35, a_stick = -110, a_bucket = -40) {
  color("#3A3F4B") chassis();
  for (s = [-1, 1]) color("#16181D") translate([0, s * TROCHA / 2, 0]) hull()
    for (x = [-1, 1]) translate([x * (ORUGA_LARGO - ORUGA_ALTO) / 2, 0, ORUGA_ALTO / 2]) rotate([90, 0, 0]) cylinder(d = ORUGA_ALTO, h = ORUGA_ANCHO, center = true);
  translate([0, 0, ALTURA_GIRO]) rotate([0, 0, giro]) {
    color("#F5B700") turret();
    color("#F5B700") cabin();
    color("#1E2A3A") glass();
    translate(BOOM_PIVOTE) rotate([0, -a_boom, 0]) {
      color("#F5B700") boom();
      translate([BOOM_LARGO, 0, 0]) rotate([0, -a_stick, 0]) {
        color("#F5B700") stick();
        translate([STICK_LARGO, 0, 0]) rotate([0, -a_bucket, 0]) { color("#2B2E35") bucket(); color("#B8BCC6") teeth(); }
      }
    }
  }
}

if (parte == "chassis") chassis();
else if (parte == "rueda") rueda();
else if (parte == "turret") turret();
else if (parte == "cabin") cabin();
else if (parte == "glass") glass();
else if (parte == "boom") boom();
else if (parte == "stick") stick();
else if (parte == "bucket") bucket();
else if (parte == "teeth") teeth();
else ensamble();
