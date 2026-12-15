# Plan de Ajuste y Depuración Documental del SGC — CALAIRE-EA

**Fecha:** 2026-12-10  
**Alcance:** Bloque general del SGC (`calaire-ea_sgc/01_bloque_general/`), expedientes de ronda (`02_despliegue_rondas/EA-CIL2026/`) y sincronización con `calaire-app`.  
**Base normativa:** ISO/IEC 17043:2023 e ISO 13528:2022, articulado con el SGC institucional existente del Laboratorio CALAIRE (ISO/IEC 17025).

---

## 1. Decisiones base acordadas (criterios rectores)

Antes de ejecutar cualquier cambio, el plan respeta estrictamente los criterios definidos:

1. **Se conservan separados por función operativa:**
   - `F-PSEA-01` (calendario global en **fechas**) y `F-PSEA-02` (cronograma detallado como **tabla de horas**).
   - `F-PSEA-05` (**ficha básica** de ronda) y `F-PSEA-06` (**planificación completa** de ronda).
   - `P-PSEA-10`, `P-PSEA-11`, `P-PSEA-12` y `P-PSEA-13` (un procedimiento técnico por analito, aunque compartan bloques comunes).
2. **Flujo real de Homogeneidad y Estabilidad (H/E):**
   - Los datos de homogeneidad y estabilidad **NO nacen de `pt_app`**; son **insumos experimentales** medidos en CALAIRE que se ingresan a `pt_app` para su evaluación. La documentación de la familia `F-PSEA-11` debe reflejar con claridad qué es insumo y qué es salida/resultado, sin confusiones ni archivos duplicados innecesarios.
3. **Documentos retirados («volados») del catálogo del PEA:**
   - Se eliminan **`P-PSEA-15`**, **`P-PSEA-16`** y **`P-PSEA-23`**.
   - Sus temas no quedan huérfanos ante norma: control de valores sensibles (ex `P-16`) se absorbe en **`P-PSEA-19`** y **`P-PSEA-09`**; no conformidades/acciones correctivas (ex `P-15`) y mejora continua (ex `P-23`) se remiten formalmente a los procedimientos vigentes del SGC institucional de CALAIRE en **`DG-PSEA-01`**.
4. **Roles reales de CALAIRE:**
   - Quejas y apelaciones (`P-PSEA-17` y `P-PSEA-18`) y todo el SGC deben usar únicamente la **cadena básica real de roles de CALAIRE** (Directora / Jefe de Laboratorio, Coordinador del PEA/ronda, Responsable técnico, Profesional de Gestión de Calidad / Gestor SGC), eliminando roles ficticios.
5. **Integración de formato institucional de conflicto de interés:**
   - **`P-PSEA-19`** se redacta como procedimiento práctico, genérico pero aplicado al proyecto CALAIRE-EA, incorporando directamente el formato institucional **`F-GPE-08 Declaración de Conflicto de Interés` (v02)** y la **Matriz de Conflictos de Interés** de CALAIRE.
6. **Simplificación de archivos y vistas auxiliares:**
   - El mapa de navegación HTML y la Matriz de Cumplimiento son **herramientas de apoyo interno**, no documentos duplicados que deban mantenerse sincronizados manualmente como 6 inventarios paralelos.
   - En expedientes de ronda (cartas, comunicaciones y documentos emitidos), **no se conservan copias `.md`**; solo **Word y/o PDF**.
7. **Software cerrado:**
   - `calaire-app` y `pt_app` ya quedaron cerrados a nivel técnico; solo se asegura coherencia documental sin reabrir desarrollo ni sobredocumentar.

---

## 2. Resumen de acciones por bloque

| Bloque / Documento | Estado actual | Acción del plan | Prioridad |
|---|---|---|---|
| `DG-PSEA-01` Protocolo Participación EA | **Vacío** (solo encabezado, fuentes y tabla de firmas; 6 palabras) | Redactar contenido real (marco del programa, estructura/roles CALAIRE, participación y puente al SGC 17025) | **Alta (Fase 1)** |
| `P-PSEA-15`, `P-PSEA-16`, `P-PSEA-23` | Cruzados / placeholders | **Eliminar** del catálogo activo, mover a `para_quitar/` y limpiar referencias | **Alta (Fase 1)** |
| `P-PSEA-19` Imparcialidad y Confidencialidad | Placeholder cruzado que cita `F-PSEA-22` inexistente | Reescribir aplicado al proyecto e incorporar **`F-GPE-08`** + control de valores sensibles y `F-20`/`F-21` | **Alta (Fase 1)** |
| `P-PSEA-07` Diseño estadístico | 332 palabras sin fórmulas ni criterios | Completar con fórmulas reales alineadas a `pt_app` e ISO 13528:2022 (incluyendo H/E en gases dinámicos) | **Alta (Fase 1)** |
| `P-PSEA-10` a `P-PSEA-13` (Analitos) | Citan `ISO 13528:2015`; `P-13` (SO₂) cita `BS EN 14211` | Conservar los 4; corregir `BS EN 14211 → EN 14212` en SO₂ y actualizar `ISO 13528:2022` en los 4 | **Alta (Fase 1)** |
| `P-PSEA-06` Preparación del ítem | Exige mínimo 4 analizadores y 2 fotos rígidas | Ajustar a **«según los analitos y alcance de la ronda»** y alinear con operación real (`EA-CIL2026`) | **Media (Fase 2)** |
| Familia `F-PSEA-11` (H/E) | Confusa (9 archivos; dice que `11A/B` salen de `pt_app`) | Aclarar explícitamente **insumos H/E medidos por CALAIRE → evaluación en `pt_app` → resultados** y depurar archivos redundantes | **Media (Fase 2)** |
| `P-PSEA-17` y `P-PSEA-18` (Quejas y Apelaciones) | Cadena de 6 roles sobredimensionada | Ajustar a la **cadena básica real de CALAIRE** garantizando independencia en la decisión (ISO 17043 cl. 7.6 y 7.7) | **Media (Fase 2)** |
| `P-PSEA-05` Comunicaciones y `F-PSEA-20` | Encabezado de borrador / placeholder controlado | Formalizar ambos como versión vigente (limpiar texto de «pendiente de creación» / «placeholder») | **Media (Fase 2)** |
| Inventarios (`P-PSEA-02` y `05_matrices_inventarios/`) | 6 fuentes desincronizadas; omiten `P-22`, `P-24`, `I-01` | Dejar **`P-PSEA-02`** como única lista maestra oficial sincronizada; retirar/dejar como apoyo personal las matrices sobrantes | **Media (Fase 3)** |
| Limpieza de archivos y expedientes | Archivos piloto en raíz, triple formato `.docx/.xlsx/.csv`, `.md` en `EA-CIL2026` | Limpiar raíz de `01_bloque_general/`, dejar formato nativo único por maestro, y conservar solo **Word/PDF** en rondas | **Baja-Media (Fase 3)** |

---

## 3. Desarrollo detallado por fases

### Fase 1 — Correcciones críticas y documentos faltantes / rotos

#### 1.1 Redactar `DG-PSEA-01 Protocolo de Participación en EA de Gases Contaminantes Criterio`
- **Por qué estaba vacío:** Se conservó desde el inicio como plantilla institucional diferida (832 KB corresponden solo a fuentes Tahoma y logos UNAL en el encabezado; el cuerpo tiene solo la tabla de firmas).
- **Qué debe contener (breve, claro y auditable, ~4–6 páginas):**
  1. Objeto y alcance del Programa de Ensayos de Aptitud (PEA) para gases contaminantes criterio (NO, NO₂, CO, O₃, SO₂) del Laboratorio CALAIRE – UNAL Sede Medellín.
  2. Marco institucional, entidad legal (UNAL), estructura y roles básicos reales de CALAIRE para el PEA.
  3. Condiciones generales de participación (inscripción, requisitos técnicos de equipos, embalaje/transporte con `I-PSEA-01`, uso de `calaire-app` con `I-PSEA-02`, entrega de resultados, emisión de informes y certificados).
  4. Compromisos generales de imparcialidad, confidencialidad y colusión (remitiendo a `P-PSEA-19` y `P-PSEA-14`).
  5. **Tabla puente con el SGC institucional de CALAIRE (ISO/IEC 17025):** declarar explícitamente qué procesos del SGC del PEA se apoyan en el SGC ya existente del laboratorio (no conformidades y acciones correctivas, mejora continua, auditorías internas, revisión por la dirección, calibración/mantenimiento de equipos, condiciones ambientales y declaración de conflicto de interés `F-GPE-08`).

#### 1.2 Retirar `P-PSEA-15`, `P-PSEA-16` y `P-PSEA-23`
- Mover los `.docx` actuales a `calaire-ea_sgc/para_quitar/01_bloque_general/02_procedimientos/`.
- Actualizar todas las referencias cruzadas en los procedimientos vigentes (`P-PSEA-01`, `02`, `03`, `09`, `14`, `17`, `18`, `20`, `21`):
  - Donde se citaba `P-PSEA-16` → reemplazar por `P-PSEA-19` (y `P-PSEA-09` para la publicación del informe).
  - Donde se citaba `P-PSEA-15` o `P-PSEA-23` → reemplazar por remisión al procedimiento institucional de NC/CAPA y mejora continua del SGC de CALAIRE (referenciado en `DG-PSEA-01`).
- Actualizar las semillas/catálogo de `calaire-app` (`convex/` y `scripts/upload-sgc-document-versions.mjs`) para que la app no espere ni muestre códigos retirados.

#### 1.3 Reescribir `P-PSEA-19` (Imparcialidad y Confidencialidad del PEA) e incorporar `F-GPE-08`
- **Enfoque:** Procedimiento genérico pero aplicado al proyecto CALAIRE-EA, conciso (en el mismo tono de `P-PSEA-20` y `P-PSEA-21`).
- **Estructura propuesta:**
  1. **Objetivo y alcance:** Asegurar imparcialidad (ISO/IEC 17043 cl. 4.1) y confidencialidad (cl. 4.2), más la protección de valores sensibles antes del cierre de ronda (cl. 7.2.3.5, absorbiendo el retirado `P-PSEA-16`).
  2. **Imparcialidad y conflictos de interés:**
     - Incorporar formalmente **`F-GPE-08 Declaración de Conflicto de Interés` (v02)** como formato obligatorio para empleados y contratistas vinculados al PEA (al ingresar y cuando surja cualquier novedad o al inicio de ronda si cambia el equipo).
     - Enlazar sus controles a la **Matriz de Conflictos de Interés** de CALAIRE (reemplazando la referencia al inexistente `F-PSEA-22`).
     - Incluir salvaguarda específica del proyecto EA: separación funcional entre las tareas de ensayo/laboratorio y la evaluación/decisión de desempeño de participantes.
  3. **Confidencialidad operativa del PEA:**
     - Manejo de códigos anónimos (`F-PSEA-20` siempre interno, nunca publicado junto con identidades reales).
     - Manejo interno de `F-PSEA-21` (instrumentos, fotos y validación) frente a la identificación pública permitida en el acta firmada `F-PSEA-19`.
     - Compromisos de reserva y prohibición de uso indebido de información privilegiada (alineados con las declaraciones de `F-GPE-08`).
  4. **Control de valores sensibles:**
     - Restricción de acceso a valores de referencia, valor asignado ($x_{pt}$) y $\sigma_{pt}$ durante el periodo de medición y carga de resultados en `calaire-app`, hasta la emisión oficial del informe (`P-PSEA-09`).
- **Archivo a incorporar:** Copiar `F-GPE-08 Declaración de Conflicto de Interes.docx` en la carpeta correspondiente (o referenciarlo explícitamente como formato institucional vigente de CALAIRE enlazado al PEA).

#### 1.4 Completar `P-PSEA-07` (Diseño estadístico)
- Pasar de las 332 palabras abstractas actuales a un procedimiento técnico completo, directo y coherente con `pt_app` e **ISO 13528:2022**:
  1. **Valor asignado ($x_{pt}$) y su incertidumbre ($u(x_{pt})$):** métodos admitidos en el esquema (valor de referencia / formulación trazable y consenso mediante Algoritmo A cuando aplique), enlace explícito a **`P-PSEA-22`** para la estimación de incertidumbre, y criterio de despreciabilidad $u(x_{pt}) \le 0.3\sigma_{pt}$ (y qué hacer cuando no se cumple: usar $z'$ o $\zeta$).
  2. **Desviación estándar para evaluación de aptitud ($\sigma_{pt}$):** criterio de definición por analito y nivel (percepción/aptitud al propósito, normativa ambiental o dispersión robusta), fijado antes de la ronda en `F-PSEA-06`.
  3. **Homogeneidad y estabilidad (ISO 13528 Anexo B adaptado a gases dinámicos):**
     - Explicitar cómo se operacionaliza la verificación en un sistema de generación dinámica / manifold continuo (homogeneidad entre puertos/réplicas y estabilidad temporal en la ventana de exposición).
     - Criterios de aceptación ($s_s \le 0.3\sigma_{pt}$ para homogeneidad; $|\bar{y}_1 - \bar{y}_2| \le 0.3\sigma_{pt}$ para estabilidad) y regla cuando no se cumple el criterio estricto (incorporación de $u_{hom}$ o $u_{stab}$ a la incertidumbre expandida del valor asignado).
  4. **Puntuaciones de desempeño y criterios de decisión:** fórmulas explícitas de $z$, $z'$, $\zeta$ y $E_n$, y reglas de interpretación ($|z| \le 2.0$ satisfactorio, $2.0 < |z| < 3.0$ cuestionable, $|z| \ge 3.0$ insatisfactorio; análogo para $E_n$ con límite $1.0$).
  5. **Revisión inicial de datos, atípicos y valores censurados:** tratamiento de datos faltantes, cobertura mínima (75%), valores por debajo del límite de detección (`<LOD`), errores groseros evidentes y criterios de exclusión documentados.

#### 1.5 Correcciones puntuales en `P-PSEA-10`, `11`, `12` y `13` (sin fusionarlos)
- En **`P-PSEA-13` (SO₂):** corregir `BS EN 14211` → **`EN 14212`** (fluorescencia UV para dióxido de azufre).
- En **`P-PSEA-10`, `11`, `12` y `13`:**
  - Actualizar `ISO 13528:2015` → **`ISO 13528:2022`**.
  - Corregir el error tipográfico `ISO-IEC 13528:2022` → **`ISO 13528:2022`**.
  - Verificar que las referencias a `P-PSEA-07` y `P-PSEA-22` coincidan con los criterios cerrados en la Fase 1.4.

---

### Fase 2 — Ajustes operativos y alineación con la realidad de CALAIRE

#### 2.1 Aclarar y ordenar el flujo real de Homogeneidad y Estabilidad (`F-PSEA-11` y subformatos)
- **Problema actual:** El texto de `F-PSEA-11A`/`11B` y `I-PSEA-04` da a entender erróneamente que homogeneidad y estabilidad «salen» de `pt_app`, además de fragmentar el registro en 9 archivos distintos.
- **Ajuste exacto:**
  1. Dejar escrito de forma inequívoca en `P-PSEA-06`, `P-PSEA-08`, `F-PSEA-11` e `I-PSEA-04` el flujo real:
     - **Paso 1 (Insumo de laboratorio — CALAIRE):** Medición experimental de homogeneidad y estabilidad en el sistema de generación → archivos tabulares de insumo (`homogeneidad` y `estabilidad`, CSV/XLSX).
     - **Paso 2 (Preprocesamiento / carga en `pt_app`):** Ingesta y depuración de esos insumos en `pt_app` (si aplica preprocesador) para alimentar el módulo estadístico.
     - **Paso 3 (Evaluación en `pt_app` — Salida):** Cálculo de estadísticos de homogeneidad y estabilidad según `P-PSEA-07` y exportación de resultados para incorporar al informe final `F-PSEA-13`.
  2. **Simplificar los archivos maestros de `F-PSEA-11`:**
     - Mantener **1 plantilla clara de datos de insumo** (homogeneidad y estabilidad en CSV/XLSX — sin duplicar en Word) + **1 formato maestro `F-PSEA-11`** que documente el registro/resultado consolidado H/E de la ronda (decidiendo si `11A/11B/11C/11D` se retiran como códigos independientes y quedan simplemente como anexos/archivos de entrada y salida dentro de la carpeta `05_homogeneidad_estabilidad/`).

#### 2.2 Ajustar `P-PSEA-06` (Preparación y control del ítem) a la realidad por ronda
- Reemplazar la frase rígida *«Diligenciar F-PSEA-21 con mínimo cuatro analizadores, un sistema de aire cero, un calibrador dinámico y un cilindro. Cada ítem debe incluir identificación y dos fotos nuevas: vista general y placa/serial»* por una regla proporcional y verificable:
  - *«Diligenciar `F-PSEA-21` con los analizadores de referencia, calibrador dinámico, generador de aire cero y cilindros certificados **aplicables a los analitos incluidos en la ronda**. Cada equipo debe quedar inequívocamente identificado (código interno, marca, modelo y serial o placa de inventario) acompañado de soporte fotográfico vigente de identificación.»*
- Verificar que `F-PSEA-21` y la validación en `calaire-app` no bloqueen rondas de 1, 2 o 3 analitos (como ocurrió con `EA-CIL2026`).

#### 2.3 Alinear Quejas (`P-PSEA-17`) y Apelaciones (`P-PSEA-18`) a la cadena básica de roles de CALAIRE
- Reemplazar la cadena de 6 roles sobredimensionada por los **roles reales de CALAIRE** (consistentes con `P-PSEA-20` y `P-PSEA-21`):
  1. **Directora del PEA / Jefe de Laboratorio:** aprueba decisiones finales en apelaciones o quejas críticas y resuelve conflictos de interés.
  2. **Coordinador del PEA / de ronda:** coordina la revisión técnica y atiende quejas operativas cuando no sea el objeto directo de la queja.
  3. **Profesional de Gestión de Calidad / Gestor SGC:** recibe, registra (`F-PSEA-14` / `F-PSEA-15`), hace seguimiento a plazos y verifica cierre.
  4. **Responsable técnico / Estadístico:** realiza el análisis técnico o estadístico cuando el caso lo requiera.
- **Regla de imparcialidad (ISO/IEC 17043 cl. 7.6.6 y 7.7.4) aterrizada a equipo pequeño:**
  - *«La revisión y decisión final de una queja o apelación debe ser aprobada por una persona de la cadena de CALAIRE que no haya ejecutado directamente la actividad objeto de reclamación (por ejemplo, si el reclamo recae sobre la ejecución técnica de ronda, revisa/decide Calidad y Directora del PEA).»*
- Mantener el canal simple ya adoptado en la práctica (correo institucional, registrando el caso en `F-PSEA-14` o `F-PSEA-15` solo cuando ocurra).

#### 2.4 Cerrar borradores pendientes menores
- **`P-PSEA-05` Comunicaciones:** retirar el encabezado de borrador (*«Instrucciones - P-PSEA-05 | Estado: pendiente de creación como maestro documental»*) y formalizarlo como procedimiento vigente v1.0.
- **`F-PSEA-20` Rotulado anónimo:** retirar la etiqueta *«Placeholder controlado»* y cerrarlo con la estructura real ya usada en `EA-CIL2026`.
- **`P-PSEA-09` Emisión de informe:** añadir un párrafo breve y explícito sobre **informes enmendados/reemplazados** (identificar claramente el informe que reemplaza y notificar a todos los participantes afectados, ISO 17043 cl. 7.4.3.7).
- **`P-PSEA-04` Planificación:** añadir un punto corto de verificación previa de capacidad del manifold y compatibilidad técnica antes de confirmar participantes (ISO 17043 cl. 7.1).

---

### Fase 3 — Orden del catálogo, limpieza de archivos y sincronización

#### 3.1 Unificar la fuente maestra documental (`P-PSEA-02`) y separar herramientas personales
- Actualizar **`P-PSEA-02`** para que sea la **única lista maestra controlada** del SGC del PEA:
  - Incluir **`P-PSEA-22`** (Incertidumbre), **`P-PSEA-24`** (Apertura de ronda) e **`I-PSEA-01`** (Embalaje), hoy ausentes.
  - Excluir los retirados **`P-PSEA-15`**, **`P-PSEA-16`** y **`P-PSEA-23`**.
  - Añadir la referencia a **`F-GPE-08`** como formato institucional vinculado.
  - Incluir una sección breve (media página) de **reglas de control de documentos** (cómo se aprueba una nueva versión, quién la aprueba y cómo se archiva la versión obsoleta — ISO 17043 cl. 8.3).
- Respecto a `05_matrices_inventarios/` (`Diccionario`, `Inventario`, `Matriz Maestra`, `trazabilidad_normativa_sgc`, `Árbol Maestro`) y el mapa HTML:
  - Sacarlos del conjunto de documentos que exigen mantenimiento paralelo obligatorio; conservar únicamente los que te resulten útiles como **material de apoyo interno personal** (fuera de control documental estricto o marcados como referencia no controlada).

#### 3.2 Reglas limpias de formatos de archivo (maestros y rondas)
- **En `04_formatos_maestros/`:** cada formato conserva **un solo archivo maestro en su formato nativo** (Excel/CSV si es tabla de datos o cronograma; Word si es documento narrativo/acta). Eliminar las copias `.docx` redundantes de formatos puramente tabulares (`F-04`, `F-08`, `F-09`, `F-10`, `F-12`) cuyos textos en realidad repetían instructivos.
- **En `02_despliegue_rondas/<ronda>/` (incluyendo `EA-CIL2026`):**
  - Conservar solo **Word (`.docx`) y/o PDF (`.pdf`)** (y `.xlsx`/`.csv` para cronogramas y datos). **No generar ni archivar copias `.md` de cartas ni formatos** dentro del expediente de ronda.
  - Alinear la ubicación de `F-PSEA-19`, `F-PSEA-20` y `F-PSEA-21` con `P-PSEA-03` (definir si se usa realmente `02A_inicio_ronda` o si `F-PSEA-19` vive en `01_planificacion_ronda` para no mantener carpetas vacías).
- **Limpieza de `01_bloque_general/`:**
  - Mover fuera del bloque general los archivos piloto/sueltos: `02_procedimientos/Planificacion_R1_PP (1).docx`, `EA-PP2026-R1-1-z-4-2a.docx` y `EA-PP2026-R2-1-z-4-2a.docx` (mover a histórico/piloto).

#### 3.3 Sincronización final con `calaire-app`
- Actualizar el catálogo/seed de documentos SGC en `calaire-app` para reflejar:
  - Retiro de `P-PSEA-15`, `P-PSEA-16`, `P-PSEA-23`.
  - Inclusión de `P-PSEA-22`, `P-PSEA-24`, `I-PSEA-01` y enlace a `F-GPE-08`.
  - Re-subida de versiones vigentes con `pnpm sgc:upload-document-versions`.

---

## 4. Orden sugerido de ejecución (checklist)

- [ ] **Paso 1:** Definir/confirmar los códigos reales del SGC 17025 de CALAIRE que se citarán en el puente de `DG-PSEA-01` (NC/CAPA, auditorías internas, revisión por la dirección, equipos/calibración, ambiente y Matriz de Conflictos de Interés).
- [ ] **Paso 2:** Redactar `DG-PSEA-01`, `P-PSEA-19` (incorporando `F-GPE-08`) y `P-PSEA-07` (con fórmulas ISO 13528:2022).
- [ ] **Paso 3:** Retirar `P-PSEA-15`, `P-PSEA-16`, `P-PSEA-23` y limpiar referencias cruzadas.
- [ ] **Paso 4:** Corregir citas normativas en `P-PSEA-10` a `13` (`EN 14212` en SO₂, `ISO 13528:2022`).
- [ ] **Paso 5:** Ajustar `P-PSEA-06` (equipos según ronda), `P-PSEA-17`/`18` (roles básicos CALAIRE), familia `F-PSEA-11` (insumos H/E → `pt_app`), `P-PSEA-05` y `F-PSEA-20`.
- [ ] **Paso 6:** Actualizar `P-PSEA-02` (única lista maestra + reglas breves de control documental), depurar `01_bloque_general/` y `EA-CIL2026` (solo Word/PDF) y sincronizar `calaire-app`.
