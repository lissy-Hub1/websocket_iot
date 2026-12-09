# Gemelo digital · medidas y comparación física (práctica 5.4)

Vehículo: mini excavadora RC de juguete, escala 1:64 (orugas, torreta giratoria, brazo que excava y descarga, luces y sonido).
Modelo paramétrico: `excavadora.scad` → `sh modelo/exportar.sh` → `stl/*.stl` (≈ 212 KB en total, muy por debajo de 10 MB).

> **Todas las medidas son SUPUESTOS** mientras no se mida la unidad física. Mide con vernier o regla, anota el valor real,
> cambia el parámetro en `excavadora.scad` (y el mismo valor en `assets/js/gemelo/twin-config.js`), vuelve a exportar y
> calcula el error. Meta: error dimensional ≤ 5 %.

Error % = |modelo − real| / real × 100

| # | Medida | Parámetro | Modelo (mm) | Real (mm) | Error % | ¿≤ 5 %? |
|---|---|---|---|---|---|---|
| 1 | Largo de la oruga | `ORUGA_LARGO` | 110 | ___ | ___ | ___ |
| 2 | Ancho de cada oruga | `ORUGA_ANCHO` | 20 | ___ | ___ | ___ |
| 3 | Alto de la oruga | `ORUGA_ALTO` | 26 | ___ | ___ | ___ |
| 4 | Separación entre centros de orugas | `TROCHA` | 62 | ___ | ___ | ___ |
| 5 | Altura del plano de giro sobre el piso | `ALTURA_GIRO` | 28 | ___ | ___ | ___ |
| 6 | Largo de la plataforma | `PLAT[0]` | 92 | ___ | ___ | ___ |
| 7 | Ancho de la plataforma | `PLAT[1]` | 74 | ___ | ___ | ___ |
| 8 | Cabina (largo × ancho × alto) | `CABINA` | 34 × 30 × 40 | ___ | ___ | ___ |
| 9 | Pasador del boom → pasador del stick | `BOOM_LARGO` | 85 | ___ | ___ | ___ |
| 10 | Pasador del stick → pasador del cucharón | `STICK_LARGO` | 60 | ___ | ___ | ___ |
| 11 | Ancho del cucharón | `BUCKET_ANCHO` | 30 | ___ | ___ | ___ |
| 12 | Pasador → punta de los dientes | `BUCKET_PROF` | 28 | ___ | ___ | ___ |

## Articulaciones (pivotes en el centro del pasador real)

| Nodo | Eje | Pose inicial | Límite mín. | Límite máx. | Velocidad estimada | Real (medir) |
|---|---|---|---|---|---|---|
| `turret_pivot` | vertical | 0° | −175° | 175° | 40 °/s | ___ |
| `boom_pivot` | transversal | 35° | −12° | 58° | 22 °/s | ___ |
| `stick_pivot` | transversal | −110° | −150° | −55° | 30 °/s | ___ |
| `bucket_pivot` | transversal | −40° | −125° | 15° | 45 °/s | ___ |
| orugas | — | — | — | — | 0.06 m/s por oruga | ___ |

Cómo medir la velocidad: graba en video el movimiento con un cronómetro a la vista, mide el ángulo recorrido
(o la distancia avanzada) y divide entre el tiempo.

**Mapeo SUPUESTO de comandos** (la descripción del juguete solo dice «excavar y descargar»): `EXCAVAR` baja el brazo,
recoge el secundario y cierra el cucharón; `DESCARGAR` hace lo contrario. Si la unidad mueve una sola articulación
por comando, cambia `MOVIMIENTOS` en `twin-config.js`.

## Fotografías para comparar
Toma fotos de frente, lado, arriba y ¾ de la unidad física y compáralas con `ensamble.png` (o con una captura del
visor en la misma vista).
