# Evaluación pre-cierre — Ola F — tercera ronda — claude-fable-5.2

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.9 |
| F2 | 8.6 |
| F3 | 8.4 |
| F4 | 8.6 |
| **Global (media)** | 8.63 |

Árbol evaluado: rama `fix/olaF-pre-fin`, commit `7985793`, en el worktree `/home/w421/.t3/worktrees/calaire-app/fix-olaF-pre-fin`. Todas las rutas son relativas a ese worktree.

## Comprobaciones ejecutadas

| Comprobación | Resultado |
|---|---|
| `pnpm test` (una ejecución) | 71/71 archivos, 557/557 pruebas, 8,68 s |
| `npx tsc --noEmit` | Sin errores |
| `pnpm lint` | Sin errores |
| `pnpm sgc:validate-documents` | Válidos F-PSEA-19, F-PSEA-20 y F-PSEA-21 |
| Búsqueda de `storage.store(` y `generateUploadUrl` en `convex/`, `src/` y `scripts/` | Sin usos fuera de pruebas |

No ejecuté build, e2e, Convex, Drive ni migraciones, como pide el brief. Leí completos `src/server/files.ts`, `src/lib/subir-archivo.ts`, los dos componentes de subida, `convex/archivos/limpieza.ts`, `papelera.ts`, `vinculo.ts`, `servidor.ts`, `convex/_lib/driveNode.ts` y `convex/pt/certificate_generation.ts`. De `convex/archivos/index.ts` leí las líneas 1–520 y 930–1415. De la migración (`convex/archivos/migracion.ts`, `src/server/archivos-migracion.ts`) solo leí fragmentos: mi juicio sobre ella se apoya más en sus pruebas que en lectura línea a línea.

No encontré ningún defecto de código bloqueante. Lo que impide un 9 es que nada se ha probado en un entorno real, que hay un paso de despliegue del que depende que las descargas existentes sigan funcionando, y que quedan huecos funcionales reconocidos.

---

## F1 — Servicio común de archivos

### Qué comprobé
- **Lo pedido por el plan está hecho.** `iniciarSubida`, `confirmarSubida`, `urlDescarga` y `retirar` existen en `src/server/files.ts:295`, `:467`, `:474` y `:482`. La sesión es resumable, el proxy está en `/api/archivos/[id]` y el objeto `archivos` está en `convex/schema.ts:1055`.
- **Secreto servidor a servidor.** Las funciones de `convex/archivos/index.ts` que leí empiezan por `exigirServidor` (`convex/archivos/servidor.ts:29`), con comparación en tiempo constante y mínimo de 32 caracteres. Una prueba con AST (`src/server/sin-convex-storage.test.ts:51`) exige el secreto antes de cualquier `storage.getUrl`.
- **SSRF.** `esUrlSesionDrive` (`src/lib/archivos.ts:96`) se aplica al guardar la sesión (`convex/archivos/index.ts:240`), al crearla y antes de cada trozo o consulta de estado, con `redirect: 'manual'` (`src/server/google-drive.ts:415`, `:434`).
- **Vínculo entre registro y binario.** `verificarVinculo` (`src/server/files.ts:190`) exige `appProperties.calaireArchivoId` igual al id del registro, con caché por par de identificadores.
- **Cabeceras de descarga.** Siempre `attachment`, `nosniff` y `private, no-store` (`src/server/files.ts:564-570`). `Range`, `Content-Range` y el 416 se reenvían (`:51`, `:685`). `contentDisposition` sanea el nombre (`src/lib/archivos.ts:113`).
- **Trozos.** Límites, múltiplo de 256 KiB, avance estricto (`src/server/files.ts:709`), consulta de estado ante respuestas ambiguas (`:408-429`), recuperación del último trozo por `calaireArchivoId` cuando la sesión caduca (`:432-446`) e idempotencia (`convex/archivos/index.ts:259`, `:313`).
- **Cuerpo acotado.** `leerCuerpoAcotado` corta el stream aunque falte `Content-Length` (`src/server/files-http.ts:21`). La cabecera `X-Inicio-Trozo` es obligatoria (`src/app/api/archivos/subidas/[uploadId]/route.ts:14`).
- **Autorización.** `evaluarAccesoArchivo` (`convex/archivos/index.ts:109`) solo deja cachear al equipo; el participante se revalida en cada petición (`:446`, `src/server/files.ts:175`).

### Puntos fuertes
- El diseño falla cerrado: sin secreto, sin vínculo o con un progreso inválido no se sirve ni se confirma nada.
- La casuística de la subida reanudable está bien cubierta en `src/server/files.test.ts`.
- El cliente tiene tope absoluto de peticiones y espera exponencial (`src/lib/subir-archivo.ts:143-147`).

### Hallazgos

**Importante**

1. **Los archivos de Drive subidos con F1–F3 dejan de descargarse al desplegar esta rama.**
   - Qué falla: `src/server/files.ts:542-545` responde 404 si el binario no lleva `calaireArchivoId`. Esa propiedad se introdujo en `d14b0e5` (F4), que no es ancestro de `main`. F1–F3 sí están en `main`, así que todo archivo subido con ese código carece de ella.
   - Cómo verificarlo: `git log -S"calaireArchivoId" --oneline --reverse -- src/server/files.ts` y `git merge-base --is-ancestor d14b0e5 main`.
   - Estado del remedio: la reconciliación existe (`src/server/archivos-migracion.ts:1110`), pero nunca se ha ejecutado, ni en seco. Esos registros no tienen huellas guardadas, así que todos pasan a aprobación manual en lotes de 20 (`_workspace/progreso/F5.md`, «Vínculos de Drive»).
   - Corrección: ejecutar el ensayo en desarrollo y adjuntar el inventario; convertir el paso en una condición previa comprobable del despliegue (por ejemplo, una consulta que cuente los activos de Drive aún sin acreditar); documentar el tiempo estimado según ese inventario.

**Menor**

2. **El equipo conserva hasta 30 s el permiso de un archivo retirado por otro usuario** (`src/server/files.ts:145`, `:169-183`). `olvidarPermisos` (`:165`) solo actúa en la instancia que retira. Corrección: bajar el TTL a pocos segundos o incluir una marca de versión del registro en la clave.
3. **Carrera de carpetas homónimas entre instancias** (`src/server/files.ts:212-220`). Buscar y crear no es atómico. Corrección: persistir el id de carpeta por ruta en Convex, como ya se hace para certificados.
4. **`traducirErrorConvex` clasifica por expresiones regulares sobre el mensaje** (`src/server/files.ts:93-99`). Cualquier error que contenga «acceso» se convierte en 403. Corrección: usar solo los códigos estructurados de `errorArchivo` y tratar el resto como 500.
5. **La firma no distingue DOCX de XLSX** (`src/server/files.ts:362-363`, ambos `PK`), y para texto solo comprueba bytes nulos (`:374`). El riesgo es bajo porque la descarga es adjunto con `nosniff`. Corrección: mirar `[Content_Types].xml` en el primer trozo.
6. **Lecturas completas en memoria sin tope propio.** `leerArchivo` (`src/server/files.ts:638`) y `leerBinarioHeredado` (`:737`) cargan el cuerpo entero. Corrección: aceptar un máximo de bytes y cortar el stream.
7. **La ruta de trozos no declara `maxDuration`** (`src/app/api/archivos/subidas/[uploadId]/route.ts`), y un trozo puede esperar 90 s más 15 s de consulta de estado (`src/server/google-drive.ts:164-165`). No comprobé el plan de alojamiento. Corrección: declarar `maxDuration` o reducir el plazo.
8. **La guardia de Storage es una expresión regular por línea** (`src/server/sin-convex-storage.test.ts:12`). Un alias como `const s = ctx.storage; s.store(...)` la evade. Corrección: usar el mismo recorrido AST que la prueba de `getUrl`.
9. **`F1.md` describe un estado que ya no existe y no remite a F5.** Cita `?ver=1 → inline`, `abrirDescarga(id, { range, inline })`, «`/api/*` queda protegido por `authkitProxy`» y «falta un cron» (`_workspace/progreso/F1.md:21`, `:41`, `:42`). Corrección: añadir la misma nota de fidelidad que tienen F3 y F4.

---

## F2 — SGC

### Qué comprobé
- **Los cuatro componentes del plan usan el servicio común.** `F20Control.tsx:23`, `f-psea-19/ActaArchivos.tsx:22`, `f-psea-21/InstrumentosEditor.tsx` y `registro/FormularioRegistro.tsx:371` montan `SubidaArchivo`. No queda ningún `<input type="file">` que suba binarios fuera de él: `FileInput` solo se usa para CSV que se procesan sin guardarse.
- **Acta F-PSEA-19** (`convex/sgc/actaInicio.ts:195-262`). Exige `archivoId`, contrasta tamaño y tipo con el registro, vincula con comprobación del subidor, retira el DOCX desplazado y conserva el PDF firmado anterior.
- **Visibilidad para el participante.** `definitivoSgcVisibleParaParticipante` (`convex/sgc/shared.ts:204`) se aplica igual en el listado, en el proxy (`convex/archivos/index.ts:58-74`) y en la descarga directa (`convex/sgc/actaInicio.ts:296`).
- **Rol `consulta` y tipos Markdown y texto.** `convex/archivos/index.ts:92-103` y `src/app/(protected)/dashboard/sgc/documentos/actions.ts:149`.
- **Compensación.** Si el registro de dominio falla, la acción retira el archivo solo si sigue sin vincular (`src/server/archivos-compensacion.ts:14`).

### Puntos fuertes
- Las mutaciones de dominio toman los metadatos del registro, no del formulario.
- Un recurso compartido no puede retirar el archivo de otra entidad (`convex/archivos/vinculo.ts:159-176`).
- Lo heredado se sirve por rutas propias que autorizan antes de resolver Storage (`src/server/sgc/descargas.ts:7`).

### Hallazgos

**Importante**

1. **Evidencias, anexos y registros SGC no tienen formulario de subida.**
   - Qué falta: el plan pide migrar `documentoSgc*` y `registrosSgc`. El esquema, los índices y la migración los cubren (`convex/archivos/migracion.ts:84-89`), pero la interfaz no. Las evidencias solo entran por la API de agentes, con tope de 4 MiB (`src/server/agent-router/archivos.ts:21`), aunque el dominio admite 10 MiB.
   - No es una regresión: en la base de la ola (`1b698de`) `subirEvidenciaAction` existía sin ningún formulario que la usara.
   - Corrección: un formulario de evidencias con `CampoArchivo` y su acción, o dejar constancia explícita de que el alcance se reduce a agentes.
2. **El importador `scripts/upload-sgc-document-versions.mjs` no se ha ejecutado de punta a punta** (lo reconoce F5) y pasa el secreto en `argv` (`scripts/upload-sgc-document-versions.mjs:25-29`), visible en la lista de procesos de la máquina. Corrección: una ejecución `--dry-run` y otra real en desarrollo; pasar el secreto por una vía que no sea `argv`, por ejemplo una acción HTTP firmada.

**Menor**

3. **`F20Control` no declara `accept` ni `tamanoMaximo`** (`F20Control.tsx:23`), así que hereda los tipos por defecto y 100 MiB. Usa además un `id` fijo (`f20-archivo`), igual que `ActaArchivos.tsx:22` (`acta-pdf-firmado`); se duplicarían si el componente se monta dos veces. Corrección: `useId` y límites explícitos.
4. **Los PDF firmados anteriores de F-PSEA-19 no se pueden ver desde la interfaz.** Se conservan activos, pero no hay listado del historial (F5 lo marca como parcial). Corrección: listar el historial en la página del acta para el equipo.
5. **La descarga oficial bajo `/dashboard/sgc/documentos/.../download` sigue detrás del middleware de WorkOS.** Sin sesión redirige en lugar de devolver 401 JSON (`src/proxy.ts:15-19` no la exceptúa). Corrección: moverla bajo `/api/sgc/`.

---

## F3 — PT, certificados, fichas y ARL, casos y migración de `_storage`

### Qué comprobé
- **Certificados** (`convex/pt/certificate_generation.ts`). Acción `'use node'`, sin recurso a Storage (`:137`). Usa intento exclusivo, registro pendiente antes de subir para que el binario lleve `calaireArchivoId`, relectura ante confirmación ambigua (`:22`) y descarte encolado en papelera (`convex/pt/certificates.ts:215`).
- **Descarga del certificado** (`src/app/(protected)/ronda/[codigo]/resultados/certificado/route.ts`). Reenvía `Range` y solo audita la petición inicial.
- **Casos** (`src/app/(protected)/ronda/[codigo]/casos/actions.ts:34-76`). Valida caso, pertenencia y estado antes de tocar Drive, usa `caso.codigo` como carpeta y compensa al fallar. La descarga responde 404 uniforme.
- **ARL** (`convex/fichas/index.ts:445-499`). Solo PDF de hasta 10 MiB, del mismo participante y sin pertenecer a otra ficha; un `storageId` solo se conserva si ya existía. La descarga autoriza antes de resolver (`:118-139`).
- **Migración.** Fase 1 con `sinBinario` fiable también en seco (`convex/archivos/migracion.ts:269`). Fase 3 revalida en la misma transacción antes de `ctx.storage.delete` (`convex/archivos/index.ts:1058-1075`): antigüedad, SHA-256 de cada copia contra el original, referencias por índice, por `archivoId` de registros retirados y por enlaces persistidos. Inventario de solo lectura (`:1208`) y borrado por id con confirmación literal (`:1268`).

### Puntos fuertes
- La depuración de `_storage` falla cerrado ante cualquier búsqueda incompleta, y el borrado y la limpieza de referencias van en una sola transacción.
- La generación de certificados resiste los fallos simulados en `convex/archivos-pt.test.ts` (carreras, respuesta perdida, carpeta en papelera).

### Hallazgos

**Importante**

1. **La migración no se ha ejecutado nunca, ni en seco, en ningún entorno** (F5, «No verificado»).
   - Qué implica: son diez pasos manuales (`_workspace/progreso/F5.md`, «Orden operativo»), nueve por `POST` con cookie de sesión y uno con `convex run`. Termina en un borrado irreversible.
   - Supuestos sin comprobar: el formato de `_storage.sha256`, el formato de las URL de `getUrl` para el barrido de enlaces, que Drive devuelva `sha256Checksum` y que `version` aumente exactamente en 1 por cada `PATCH`.
   - Corrección: ejecutar el ensayo completo de fases 1, 2 y 3 en desarrollo con datos reales copiados; adjuntar los informes; fijar esos supuestos con una prueba de contrato contra un archivo de prueba; añadir un guion que encadene las llamadas con cursores.
2. **Un lote de certificados lanza hasta 200 generaciones a la vez y la subida no reintenta.**
   - Qué falla: `convex/pt/certificates.ts:114` y `:152` programan cada certificado con `runAfter(0)`. `subirArchivoDrive` (`convex/_lib/driveNode.ts:185-207`) no reintenta ni espera ante 429 o 5xx. Un límite de cuota deja el certificado `fallido` hasta el reintento manual por ronda.
   - Corrección: escalonar el lote (por ejemplo, 10 cada pocos segundos) y reintentar 429 y 5xx con espera exponencial dentro de la acción.
3. **Los dos últimos commits de corrección no tuvieron revisión independiente** (`6d6a0cb` y `4d95546`, según F5). `4d95546` toca el barrido de enlaces y los plazos de la fase 2, que es código que decide borrados. Corrección: una revisión dirigida de esos dos diffs.

**Menor**

4. **El ZIP del expediente lee cada documento completo antes de descontarlo del presupuesto** (`expediente.zip/route.ts:56-60`). Las versiones sin `size` no cuentan en la comprobación previa (`:39`). Corrección: leer con tope igual al saldo restante.
5. **El resolver de informes PT no compara `evaluacion.rondaId` con `archivo.rondaId`** (`convex/archivos/index.ts:65-68`). Hoy la escritura de dominio fija la ronda, así que solo falta la defensa adicional.
6. **`validarYNormalizarArchivosArl` no comprueba `entidadTipo` de un archivo sin vincular** (`convex/fichas/index.ts:488-489`). Un participante puede adjuntar como ARL un PDF propio iniciado para un caso. No hay fuga, porque el archivo es suyo, pero el vínculo queda incoherente. Corrección: exigir `entidadTipo` nulo o `fichasRegistro`.
7. **La fase 2 materializa hasta 64 MiB por archivo en memoria** (F5 lo reconoce). Corrección: subir en streaming por trozos desde la respuesta de Storage.

---

## F4 — Pendientes y seguridad

### Qué comprobé
- **F4.0, nada nuevo a Storage.** `exigirArchivoNuevo` (`convex/archivos/vinculo.ts:66`) y la guardia de pruebas. El endpoint antiguo de agentes responde 400.
- **Subida por trozos en formularios.** `CampoArchivo` envía solo `archivo_id`, y el servidor toma los metadatos de Convex (`src/server/files.ts:578`). El margen de `next.config.ts:8` es de 4 MB y el CSV se limita a 3 MiB.
- **Ciclo de vida.** Crons en `convex/crons.ts:11-20`. El retiro de huérfanos comprueba 17 índices de dominio y repara los dueños inequívocos (`convex/archivos/limpieza.ts:64-177`, `:254-270`). La papelera es reintentable, con tres búsquedas vacías espaciadas antes de cerrar por ausencia (`:445`).
- **Agentes** (`src/server/agent-router/archivos.ts:59-118`). El binario solo va a la papelera si Convex confirma el descarte.
- **Middleware.** `src/proxy.ts:15-19` deja que los handlers respondan 401 JSON.
- **Accesibilidad.** El nombre accesible empieza por el texto visible (`SubidaArchivo.tsx:190`). El foco va a «Cancelar» al empezar y vuelve al selector al terminar (`:68-110`). Hay `role="status"` y `role="alert"`, `aria-required`, `aria-invalid` y `<progress>` con etiqueta.

### Puntos fuertes
- Los tres críticos de la revisión de seguridad están cerrados, con pruebas negativas en `convex/archivos-seguridad.test.ts`.
- `F5.md` es un reporte honesto. Sus referencias de línea coinciden con el código en las 20 que contrasté (por ejemplo `src/server/files.ts:169`, `:190`, `:366`, `:389`, `:609`, `:709` y `convex/archivos/index.ts:429`, `:982`, `:1121`, `:1208`, `:1268`, `:1340`). Distingue bien entre lo corregido, lo parcial y lo no abordado.

### Hallazgos

**Importante**

1. **Nada de la ola se ha verificado en un entorno real** (F5, «No verificado» y «Verificación en entorno de desarrollo: pendiente»).
   - Qué falta: navegador, Drive real, expiración de sesión de WorkOS, despliegue de índices (incluidos los dos anidados de SGC) y crons. Toda la evidencia son dobles HTTP, DOM simulado y `convex-test`.
   - Antecedente: `convex-test` no detectó el índice duplicado que sí rechazó `codegen` (`7ff5f2e`).
   - Corrección: una pasada en desarrollo con lista de comprobación (subir, cancelar, reanudar tras corte, descargar con `Range`, retirar y ver la papelera, generar un lote de certificados, sesión caducada a mitad de subida) y registrar los resultados en F5.
2. **El hallazgo #12 sigue parcial** (ver F1-3) y la cuota del lote de certificados sigue sin medir (ver F3-2).
3. **La API de agentes cambia de contrato.** El binario se limita a 4 MiB y el endpoint antiguo devuelve 400 (`src/server/agent-router/archivos.ts:21`, `src/server/agent-router/index.ts:107`). Corrección: subida por trozos para agentes, o al menos anotar en F5 que se avisó a los integradores.

**Menor**

4. **La papelera no avisa si Convex no tiene credenciales de Drive.** `procesarPapeleraPendiente` devuelve cero en silencio (`convex/archivos/papelera.ts:31`) y la cola crece. Corrección: un `console.error` o un contador consultable.
5. **Los huérfanos anteriores al 26-11-2026 nunca se retiran solos** (`convex/archivos/limpieza.ts:21`, `:219`). Dependen de un ensayo manual que no se ha hecho. Corrección: ejecutarlo y decidir.
6. **`CampoArchivo` borra la selección al construir `FormData`, aunque la acción falle después** (`src/components/ui/CampoArchivo.tsx:64-72`, `:104`). El usuario tiene que volver a subir el archivo, y no hay control para quitar un archivo ya subido sin elegir otro. Corrección: conservar el id hasta conocer el resultado de la acción.
7. **El secreto del importador viaja en `argv`** (ver F2-2).

---

## Estado de los hallazgos #1–#17 de `REVISION-F-gemini.md`

| # | Estado | Evidencia |
|---|---|---|
| 1 | Cerrado | Secreto y lista blanca de tipo y tamaño en `convex/archivos/index.ts:179-185`; vínculo en `src/server/files.ts:190`; adjunto con `nosniff` en `:564-568`; sin vista en línea. Efecto colateral en F1-1. |
| 2 | Cerrado | `convex/archivos/index.ts:240`, `src/lib/archivos.ts:96`, `src/server/google-drive.ts:415` y `:434` con `redirect: 'manual'`. |
| 3 | Cerrado | `sesionSubida` y `accesoArchivo` exigen secreto (`convex/archivos/index.ts:253`, `:432`); prueba AST en `src/server/sin-convex-storage.test.ts:51`. |
| 4 | Cerrado | `exigirPermisoRetiro` en `convex/archivos/index.ts:154-164`. |
| 5 | Cerrado | `convex/archivos/index.ts:58-63` y `convex/sgc/shared.ts:204`; el participante no se cachea (`:446`). |
| 6 | Cerrado | Sin `storage.store` ni `generateUploadUrl`; `convex/pt/certificate_generation.ts:137` falla sin Drive; `convex/archivos/vinculo.ts:66`. |
| 7 | Cerrado | `convex/archivos/index.ts:92-103`; `dashboard/sgc/documentos/actions.ts:149`. |
| 8 | Cerrado | `ronda/[codigo]/casos/actions.ts:34-60` valida antes de Drive; compensa en `:76`. |
| 9 | Cerrado | `src/server/files.ts:709-713`, `:619`, `:717`; `src/lib/subir-archivo.ts:143-147`. |
| 10 | Cerrado | `convex/archivos/index.ts:259`; `src/server/files.ts:396-399` y `:432-446`. |
| 11 | Cerrado | `api/archivos/subidas/[uploadId]/route.ts:14-15`; `src/server/files-http.ts:21-48`. |
| 12 | **Parcial** | Certificados con carpeta persistida (`convex/pt/certificate_generation.ts:51`) y promesas compartidas por instancia (`src/server/files.ts:205`, `:235-253`). La carrera entre instancias sigue (`:212-220`; `convex/_lib/driveNode.ts:150-167`). |
| 13 | Cerrado | `convex/archivos/migracion.ts:269-294` en seco; paginación con cursor en `convex/archivos/index.ts:509`. |
| 14 | Cerrado | `next.config.ts:8`; `CampoArchivo` y `SubidaArchivo` en todos los formularios de archivo; CSV a 3 MiB. |
| 15 | Cerrado en código | `src/proxy.ts:15-19`. Sin probar con WorkOS real. |
| 16 | Cerrado | `exigirMetadatos` en `convex/archivos/vinculo.ts:89`; `convex/fichas/index.ts:484-486`; `convex/sgc/actaInicio.ts:205-207`, `:233-236`. |
| 17 | Cerrado en DOM simulado | `SubidaArchivo.tsx:68-110` (foco), `:128-130` (limpieza), `:190` (nombre accesible), `:167-170` (descarte). Sin navegador ni lector de pantalla. |

## Regresiones sobre las Olas A–E

No encontré ninguna en lo que revisé. `pnpm test` completo pasa, y la subida de evidencias sin formulario ya estaba así antes de la ola.

## Qué haría falta para un 9 o más

1. **Ejecutar la reconciliación de vínculos en seco en desarrollo** y convertirla en condición previa del despliegue (F1-1). Sin esto, las descargas de archivos de Drive ya existentes devuelven 404.
2. **Verificar en un entorno real**: navegador, Drive, WorkOS, índices y crons de Convex, con resultados anotados en F5 (F4-1).
3. **Ensayar la migración completa** (fases 1, 2 y 3 en seco y en real sobre una copia) y fijar con pruebas de contrato los supuestos de Drive y de `_storage` (F3-1).
4. **Escalonar el lote de certificados y reintentar 429 y 5xx** en `subirArchivoDrive` (F3-2).
5. **Revisar de forma independiente `6d6a0cb` y `4d95546`** (F3-3).
6. **Formulario de subida de evidencias SGC**, o reducción explícita del alcance, y subida por trozos para agentes (F2-1, F4-3).
7. **Persistir los ids de carpeta por ruta** para cerrar el hallazgo #12 (F1-3).
8. **Menores de bajo coste**: TTL de permiso del equipo, `traducirErrorConvex` solo por códigos, tope en `leerArchivo` y en el ZIP, `entidadTipo` en ARL, `useId` y límites en `F20Control`, aviso cuando la papelera no tiene Drive, nota de fidelidad en `F1.md`, secreto del importador fuera de `argv`.
