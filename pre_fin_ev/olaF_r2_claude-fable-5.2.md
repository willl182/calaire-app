# Evaluación pre-cierre — Ola F — segunda ronda — Claude Fable 5.2

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.6 |
| F2 | 8.4 |
| F3 | 8.2 |
| F4 | 8.4 |
| **Global (media)** | 8.40 |

Árbol evaluado: `fix/olaF-pre-fin` en `838b6a2`, worktree `/home/w421/.t3/worktrees/calaire-app/fix-olaF-pre-fin`. Todas las rutas con línea de este documento son de ese commit. El árbol quedó limpio tras las comprobaciones (`git status --short` vacío).

## Comprobaciones ejecutadas

| Comprobación | Resultado |
|---|---|
| `pnpm test` (una ejecución completa, con otros evaluadores usando la máquina) | **1 fallo de 466** en 68 archivos: `src/server/sin-convex-storage.test.ts` › «los lectores de URLs firmadas de Convex verifican primero el secreto de servidor», por tiempo agotado a los 5000 ms (tardó 6423 ms). |
| `npx vitest run src/server/sin-convex-storage.test.ts` (dos veces, archivo aislado) | 4 de 4 en ambas. La prueba señalada tardó en total 4,70 s y 2,57 s: pasa, pero muy cerca del tope. |
| `pnpm lint` | Código 0. |
| `npx tsc --noEmit --incremental false` | Código 0. |
| `pnpm sgc:validate-documents` | Código 0 (F-PSEA-19, F-PSEA-20 y F-PSEA-21 válidos). |
| `git merge-base --is-ancestor 838b6a2 main` | No integrado en `main` (hecho esperado según el brief). |

No ejecuté build, `convex dev/run`, migraciones, Playwright ni llamadas a Drive. Todo lo que sigue se apoya en lectura de código y en las pruebas con dobles; **nada de este corte está comprobado contra Drive, Convex o un navegador reales**, y `F5.md` lo reconoce.

## Valoración general

El corte mejoró mucho respecto de `0bd3a12`. Los cuatro bloqueantes de la primera ronda están cerrados en el código: descarga de casos del participante, publicación de F-PSEA-19 con PDF en Drive, enrutamiento de agentes a `agent/index` e importador SGC. El ciclo de vida (compensación, retiro en la misma mutación de dominio, papelera reintentable, cron de huérfanos) y la migración en tres fases están implementados con criterio conservador: fallan cerrado ante la duda.

No llega a 9 por tres razones:

1. **Sin verificación real.** La migración no se ha ejecutado ni en seco, los índices nuevos no están desplegados y no hay recorrido en navegador ni contra Drive para este corte.
2. **Quedan huecos verificables en el código:** la papelera de certificados fallidos no es reintentable, hay binarios heredados que la depuración nunca alcanzará, el cron de huérfanos puede quedarse atascado y la suite tiene una prueba que falla bajo carga.
3. **Alcance sin cerrar:** anexos, registros y evidencias SGC siguen sin formulario de subida.

---

## F1 · Servicio común de archivos

### Comprobado
- `convex/archivos/index.ts`, `servidor.ts`, `vinculo.ts`, `limpieza.ts`, `papelera.ts`; `src/server/files.ts`, `google-drive.ts`, `files-http.ts`; `src/lib/archivos.ts`, `subir-archivo.ts`; rutas `/api/archivos/[id]` y `/api/archivos/subidas/[uploadId]`; `src/proxy.ts`.

### Puntos fuertes
- **Secreto servidor a servidor bien aplicado.** Todas las funciones públicas de `convex/archivos/index.ts` empiezan por `exigirServidor`, con comparación en tiempo constante sobre SHA-256 y fallo cerrado si falta la variable (`convex/archivos/servidor.ts:25-33`). Se conserva además la identidad del usuario.
- **SSRF cerrado en tres puntos:** al guardar la URL de sesión (`convex/archivos/index.ts:219`), al recibirla de Drive (`src/server/google-drive.ts:389`) y antes de cada `fetch` con `redirect: 'manual'` (`google-drive.ts:408`, `:426`).
- **Vínculo binario↔registro** por `appProperties.calaireArchivoId`, con caché por par de ids (`src/server/files.ts:187-196`).
- **Subida robusta:** consulta del estado de la sesión ante reintento o desplazamiento ambiguo (`files.ts:398-419`), recuperación del binario si la sesión desaparece (`files.ts:422-436`), avance monótono en Convex (`index.ts:250-267`), último trozo idempotente (`files.ts:386-389`), topes de vueltas en servidor y cliente, espera exponencial cancelable (`src/lib/subir-archivo.ts:127-136`).
- **Descarga correcta:** `Range` reenviado, 206 y 416 con `Content-Range`, `Accept-Ranges` solo si el origen lo anuncia, `nosniff`, `private, no-store`, `Content-Disposition` RFC 5987, CSP `sandbox` para lo que se muestra en línea (`files.ts:556-567`, `:676-683`).
- **Permisos por entidad** con distinción entre permiso estable y permiso de publicación, que no se cachea (`index.ts:94-118`, `:426`).
- Cuerpo acotado aunque falte o mienta `Content-Length` y cabecera `X-Inicio-Trozo` obligatoria (`src/server/files-http.ts:20-45`, `subidas/[uploadId]/route.ts:13-14`).

### Hallazgos

**Importante**

1. **El cron de huérfanos puede atascarse.** `convex/archivos/limpieza.ts:174-189` toma siempre los primeros 200 activos sin vincular por `confirmadoAt` ascendente. Los que se conservan (`referenciadoSinVincular`, `omitidosPorVerificacion`, líneas 246-255) no cambian de estado y vuelven a ocupar la cabeza del índice en cada corrida; además solo se reprograma si hubo retiros o reparaciones (línea 280). Con 200 filas conservadas, los huérfanos posteriores no se retiran nunca.
   - *Verificar:* test con 200 archivos activos sin `entidadId` referenciados de forma ambigua más uno realmente huérfano y más reciente: `retirados` queda en 0 de forma indefinida.
   - *Corrección:* paginar con cursor persistido (o avanzar `desde` al `confirmadoAt` del último revisado) y reprogramar mientras `filas.length === LOTE`.

2. **Sin verificación contra Drive real en este corte.** Quedan sin comprobar: disponibilidad de `md5Checksum`/`sha256Checksum` en la respuesta resumable, comportamiento de la consulta `bytes */total`, búsqueda por `appProperties` y consistencia del listado de carpetas. Todo el diseño de recuperación depende de ello (`F5.md`, «No verificado»).
   - *Corrección:* un script de humo contra el Drive de desarrollo (subida de 9 MB en trozos, reintento del último trozo, descarga con `Range`, papelera) y dejar su salida en el reporte.

**Menor**

3. **Caché de permisos de 30 s no se invalida al retirar desde Convex.** `retirar()` solo limpia la instancia que lo ejecuta (`src/server/files.ts:162-164`, `:475`) y `retirarArchivoVinculado` (`convex/archivos/vinculo.ts:157-175`) no puede avisar a Next. Un gestor o el dueño directo pueden seguir descargando hasta 30 s un ARL, informe o definitivo ya reemplazado. Corrección: bajar el TTL a unos 5 s o incluir en la clave un contador de versión que `accesoArchivo` devuelva.
4. **Validación de firma incompleta.** `validarFirma` (`files.ts:355-370`) no comprueba `image/webp`, `application/vnd.ms-excel` ni los tipos de texto, y para DOCX/XLSX solo mira `PK`. El riesgo real es bajo porque todo se sirve como adjunto con `nosniff`, pero el control es más débil de lo que sugiere el nombre. Corrección: añadir `RIFF….WEBP` y la firma OLE `D0 CF 11 E0`, y rechazar bytes NUL en tipos de texto.
5. **Carrera de carpetas entre instancias sigue abierta.** `buscarOCrearCarpeta` (`files.ts:209-217`) y `carpeta` (`convex/_lib/driveNode.ts:157-174`) buscan, crean y vuelven a buscar; dos instancias pueden crear homónimas. Está documentado como parcial. Corrección: persistir el id de carpeta por ruta en Convex, como ya se hace con `certificadosDriveFolderId`.
6. **`leerContenidoDeUrl` no acota el tamaño de lo heredado.** `files.ts:635-643` y `:722-727` leen el binario completo con un plazo de 120 s y sin tope de bytes. El ZIP de casos sí aplica presupuesto, pero la exportación F-PSEA-21 lee fotos sin límite.
7. **Argumentos `ahora` de prueba en funciones públicas.** `reclamarCopiaADrive`, `marcarCopiadoADrive`, `candidatosDepuracionStorage`, `registrarVerificacionDrive` y `depurarStorageMigrado` aceptan `ahora` (`index.ts:614`, `:667`, `:741`, `:884`, `:929`). Next no lo envía (`files.ts:1392`), pero quien tenga el secreto y rol admin puede adelantar el reloj y saltarse la espera de siete días. Corrección: quitarlo de la superficie pública o ignorarlo fuera de pruebas.
8. **Mantenibilidad.** `src/server/files.ts` tiene 1495 líneas y mezcla servicio de archivos con las fases 2 y 3 de la migración; `driveNode.ts` define dos clases de error HTTP equivalentes (`:39` y `:259`). Corrección: mover la migración a `src/server/archivos-migracion.ts` y unificar la clase.

---

## F2 · SGC

### Comprobado
- `convex/sgc/actaInicio.ts`, `drive.ts`, `instrumentosRonda.ts`, `evidencias.ts`, `documentos.ts`, `shared.ts`; `src/server/sgc/descargas.ts`, `drive-visibility.ts`; acciones de F-PSEA-19/20/21, evidencias, definitivos y documentos oficiales; ruta `/api/sgc/archivos/[tipo]/[id]/[archivo]`.

### Puntos fuertes
- Todas las altas exigen `archivoId` (`exigirArchivoNuevo`, `vinculo.ts:64-67`) y contrastan tipo y tamaño con el registro, incluidas fotos de F-PSEA-21 (`instrumentosRonda.ts:213`) y definitivos (`drive.ts:554-572`).
- El retiro del archivo desplazado ocurre en la misma mutación que cambia la referencia y comprueba el dueño, de modo que un recurso no retira el PDF que pertenece al acta (`vinculo.ts:165`, `actaInicio.ts:172`, `:242-244`).
- Regla de publicación única para listado, proxy y descarga directa (`shared.ts:178-193`, `convex/archivos/index.ts:41-58`), que cubre estado del recurso, ronda visible y coincidencia del definitivo. El caso del acta y el recurso con dos `archivoId` tras migrar está resuelto con `mismoBinarioActaRecurso` (`shared.ts:157-176`).
- Lo heredado ya no sale como URL firmada al navegador: se sirve por rutas propias tras autorizar (`src/server/sgc/descargas.ts:7-27`). La guardia `sin-convex-storage.test.ts:50-75` lo vigila.
- Rol `consulta` recupera los documentos públicos (`index.ts:76-87`, `documentos.ts:103-128`) y se admiten `.md`/`.txt`.

### Hallazgos

**Importante**

1. **Anexos, registros y evidencias SGC siguen sin flujo de subida.** El plan pide migrar `documentoSgc*` y `registrosSgc`. No hay ninguna referencia a `documentoSgcAnexos` ni `registrosSgc` en `src/` fuera de un test, y ningún `.tsx` usa `iniciarSubidaEvidenciaAction` ni `subirEvidenciaAction` (`src/app/(protected)/dashboard/rondas/[id]/sgc/_acciones/evidencias.ts:22`, `:48`). Solo existen esquema, migración y acción exportada.
   - *Verificar:* `grep -rn "iniciarSubidaEvidenciaAction" src --include=*.tsx` no devuelve nada.
   - *Corrección:* añadir el formulario de evidencias con `CampoArchivo`, o dejar por escrito la decisión de que esas tres vías quedan fuera de la Ola F y retirar la acción sin llamadores.

2. **Sin recorrido en navegador.** F-PSEA-19 (generar, firmar, publicar, despublicar), F-PSEA-21 (fotos, exportar) y definitivos no se han probado con sesión real. Los bloqueantes de la primera ronda estaban justo en esas pantallas.

**Menor**

3. **Binarios heredados que la depuración nunca alcanzará.** Al reemplazar un archivo heredado se anula el `storageId` sin crear registro `archivos`: `actaInicio.ts:213` y `:238`, `instrumentosRonda.ts:401-405`. La fase 3 solo parte de filas de `archivos` (`index.ts:758-767`), así que esos binarios quedan en `_storage` para siempre si el reemplazo ocurre antes de la fase 1. Corrección: ejecutar la fase 1 antes de abrir la app a los usuarios, o registrar el `storageId` desplazado en una tabla de pendientes de borrado.
4. **PDF firmado histórico sin acceso desde la interfaz.** Al invalidar el acta, el PDF anterior queda `activo` y vinculado pero ningún registro lo referencia (`actaInicio.ts:162-163`). Es una decisión documentada, pero el «historial» solo es recuperable conociendo el id. Corrección: listar los archivos activos con `entidadTipo: 'sgcActasInicio'` en la pantalla del acta.
5. **`requireAuth` seguido de `redirect` en una ruta de descarga** (`dashboard/sgc/documentos/[id]/versiones/[versionId]/download/route.ts:10-12`, `:24`): una petición sin sesión o sin archivo recibe HTML de redirección en lugar de un estado HTTP coherente con el resto de handlers.

---

## F3 · PT, certificados, fichas (ARL), casos y migración

### Comprobado
- `convex/pt/cases.ts`, `scores.ts`, `certificates.ts`, `certificate_generation.ts`; `convex/_lib/driveNode.ts`; `convex/fichas/index.ts`; `convex/archivos/migracion.ts`; `convex/migrations.ts`; `copiarHeredadosADrive` y `depurarStorageHeredado` en `src/server/files.ts`; rutas de casos, informe, certificado, ZIP y `/api/admin/archivos/migrar-heredados`.

### Puntos fuertes
- **Certificados:** intento exclusivo con vigencia, confirmación condicionada al intento, relectura antes de compensar una confirmación ambigua (`certificate_generation.ts:24-43`), carpeta resuelta una vez por lote y guardada en la ronda (`:52-91`), invalidación si la carpeta desaparece (`:160-176`). Sin Drive, el certificado falla con mensaje claro y no escribe en `_storage`.
- **Casos:** validación del caso antes de tocar Drive y de nuevo al registrar, con compensación dentro del `try` (`ronda/[codigo]/casos/actions.ts:44-77`); el archivo debe ser del participante del caso (`cases.ts:284-287`).
- **ARL:** metadatos derivados del registro, PDF de hasta 10 MB, pertenencia al participante y a la ficha (`fichas/index.ts:445-496`); retiro de los soportes desvinculados (`:499-516`).
- **Migración:** fase 1 idempotente con inventario global en seco; fase 2 con reclamo por archivo, verificación de tamaño y resumen, y relectura antes de compensar; fase 3 fail-closed con revalidación en Convex de todas las referencias por índice (`migracion.ts:475-646`) y solo rol `admin` estricto.

### Hallazgos

**Importante**

1. **La papelera de certificados descartados no es reintentable.** `markFailed` (`convex/pt/certificates.ts:229-238`) y `retirarDescartado` dentro de `markResultDrive` (`:316-326`) marcan el archivo `retirado` sin `papeleraPendiente`. La action intenta la papelera una sola vez y traga el error (`certificate_generation.ts:183`, `:210`, `:227`, `:236`, todos con `.catch(() => {})`). Si Drive falla en ese momento, el PDF queda en Drive sin registro activo y sin que el cron lo recoja; lo mismo si la subida multipart agotó el plazo después de crear el archivo, porque no se busca por `calaireArchivoId`. Es inconsistente con el resto del ciclo de vida.
   - *Verificar:* test con `moverAPapeleraDrive` rechazando: el archivo queda `retirado`, `papeleraPendiente` ausente y `listarPapeleraPendiente` no lo devuelve.
   - *Corrección:* añadir `papeleraPendiente: true, papeleraIntentos: 0` en ambos parches cuando `requierePapeleraDrive` o hubo intento de subida, y dejar que `procesarPapeleraPendiente` lo resuelva.

2. **La migración no se ha ejecutado en ningún entorno, ni en seco.** No hay inventario real de binarios faltantes, originales compartidos ni tamaños. Los dos índices anidados de `sgcDriveRecursos` (`convex/schema.ts:542-544`), de los que depende el borrado seguro, no están desplegados.
   - *Corrección:* ejecutar `migrarStorageAArchivos` con `tabla: "todas"` en seco en desarrollo y adjuntar el resumen.

3. **La fase 2 lee cada binario completo en memoria, hasta 200 MiB.** `leerBinarioHeredado` (`files.ts:722-727`) más dos resúmenes y la subida por trozos, dentro de una función con `maxDuration` de 300 s. Un archivo grande puede agotar memoria o tiempo y dejar una copia en Drive pendiente de reconciliar. Corrección: bajar el tope por archivo a un valor probado o copiar en streaming con resumen incremental.

**Menor**

4. **Cada petición al certificado escribe auditoría.** `getMineDownload` es una mutación que registra `pt.certificado.descargado` (`certificates.ts:487-496`) y la ruta la llama en cada GET, incluidos los `Range` de un visor de PDF. Corrección: auditar solo cuando no hay cabecera `Range` o cuando empieza en 0.
5. **Errores sin capturar en la ruta del certificado.** `getRondaByCodigo` y `getMyPtCertificateDownload` están fuera del `try` (`ronda/[codigo]/resultados/certificado/route.ts:9-11`); si falta el secreto o el usuario es un gestor sin fila de participante, la respuesta es un 500 genérico de Next.
6. **Lotes de 200 generaciones simultáneas.** `programarLoteCertificados` programa hasta 200 actions con `runAfter(0)` (`certificates.ts:113`, `:128-157`). No está comprobado frente a las cuotas de Drive ni a la concurrencia de actions de Node; lo señalo como riesgo, no como defecto verificado.
7. **Informe heredado reemplazado queda sin depurar** (`scores.ts:162`, `informeStorageId: null`), mismo patrón que el hallazgo 3 de F2. Igual para el ARL heredado sustituido.
8. **Un mismo archivo puede registrarse como dos versiones de un caso.** `vincularArchivo` admite volver a vincular a la misma entidad (`vinculo.ts:124`) y `addDocumentVersion` no comprueba si el `archivoId` ya está en otra versión (`cases.ts:271-297`).

---

## F4 · Pendientes y seguridad

### Comprobado
- Estado de los hallazgos #1–#17, guardias (`sin-convex-storage.test.ts`, `frontera-cliente-servidor.test.ts`), componentes `SubidaArchivo` y `CampoArchivo`, API de agentes (`src/server/agent-router/archivos.ts`, `convex/agent/archivos.ts`), punto de entrada de la migración, `next.config.ts`, `.env.example`, fidelidad de `F4.md` y `F5.md`.

### Puntos fuertes
- No queda ninguna escritura en Convex Storage en `convex/**` (guardia en verde) y las vías antiguas responden con un error claro.
- **Componentes:** el envío se bloquea durante la subida o si falta el archivo, el id se conserva hasta que se construye el `FormData` (`CampoArchivo.tsx:76-107`), el archivo desplazado se descarta, el foco vuelve al selector tras cancelar (`SubidaArchivo.tsx:60-99`), hay `role="alert"`, `aria-live`, `<progress>` con nombre accesible y objetivos de 44 px. Hay pruebas con DOM simulado.
- **Agentes:** el binario solo va a la papelera si Convex confirma el descarte (`agent-router/archivos.ts:79-107`), y las funciones exigen API key y secreto.
- `F5.md` es honesto: marca como parcial o no abordado lo que lo está y separa lo probado con dobles de lo no verificado.

### Hallazgos

**Importante**

1. **La suite no está en verde de forma fiable.** `src/server/sin-convex-storage.test.ts:50` importa `typescript` y analiza todo `convex/` sin fijar tiempo de espera; `vitest.config.ts` no define `testTimeout`. En mi ejecución completa falló por tiempo (6423 ms frente a 5000 ms) y aislada tardó 4,70 s la primera vez. `F5.md` afirma «466 de 466». Con la máquina cargada, como ocurre en CI, es un falso rojo en la guardia de seguridad más importante.
   - *Reproducir:* `pnpm test` con otra carga de CPU en paralelo.
   - *Corrección:* pasar un tiempo de espera explícito (p. ej. 30 000 ms) a esa prueba e importar `typescript` de forma estática.

2. **F4 y los ajustes no están integrados ni verificados en entorno.** `838b6a2` no es ancestro de `main`; no hay build de este corte, ni prueba en Chrome/Firefox de la expiración de sesión durante una subida, ni llamada real a la API de agentes. Lo cuento como riesgo de cierre, no como defecto de código.

**Menor**

3. **Mensajes y códigos de error de la API de agentes.** `errorAgente` devuelve el mensaje crudo con 400 para cualquier error no reconocido (`agent-router/archivos.ts:45`). En producción Convex redacta los errores que no son `ConvexError`, así que el agente recibirá un «Server Error» con 400 para fallos que son del servidor. Corrección: usar `ConvexError` en `convex/agent/archivos.ts` y responder 5xx cuando no sea un error de validación.
4. **Secreto del importador en `argv`.** `scripts/upload-sgc-document-versions.mjs:25-33` pasa `servidor` en la línea de comandos del proceso hijo, visible para otros usuarios de la máquina. Está documentado como no abordado. Corrección: ejecutarlo solo en una máquina de un único usuario y rotar el secreto después, o sustituir `convex run` por `ConvexHttpClient`.
5. **Subida de agentes limitada a 4 MiB** cuando la app admite 10 MB (`agent-router/archivos.ts:21`), y la vía antigua responde 400. Requiere coordinar con los integradores antes de desplegar.
6. **`?ver=1` no lo usa ninguna pantalla.** `grep -rn "ver=1" src` solo encuentra un comentario; la rama en línea con CSP `sandbox` (`files.ts:558-564`) es código sin uso y sin probar en navegador. Corrección: usarla o quitarla.
7. **Accesibilidad de `CampoArchivo`.** El requisito solo se anuncia con un texto oculto «(obligatorio)» (`CampoArchivo.tsx:132`); el selector no lleva `aria-required` ni `aria-invalid` cuando aparece el aviso.

### Estado de los hallazgos #1–#17 de `REVISION-F-gemini.md`

| # | Estado | Evidencia |
|---|---|---|
| 1 | Cerrado | Secreto en crear y confirmar (`convex/archivos/index.ts:158`, `:288`), lista blanca de tipo y tamaño (`:161-164`), formato del id de Drive (`:294`), vínculo por `appProperties` (`files.ts:187-196`), CSP y adjunto forzado (`files.ts:558-564`). |
| 2 | Cerrado | `esUrlSesionDrive` al guardar (`index.ts:219`), al recibir (`google-drive.ts:389`) y antes de enviar o consultar (`:408`, `:426`), con `redirect: 'manual'`. |
| 3 | Cerrado | `sesionSubida` y `accesoArchivo` exigen secreto (`index.ts:232`, `:411`); lo heredado se sirve por rutas propias y la guardia `sin-convex-storage.test.ts:50-75` vigila los lectores de URL firmadas. |
| 4 | Cerrado | `exigirPermisoRetiro` (`index.ts:133-143`): quien no es gestor solo retira lo propio sin vincular. |
| 5 | Cerrado | `publicadoPorEntidad.sgcDriveRecursos` usa la regla común y comprueba el definitivo vigente (`index.ts:42-47`); los permisos de publicación no se cachean (`index.ts:426`, `files.ts:172`). |
| 6 | Cerrado | Sin `storage.store` ni `generateUploadUrl` en `convex/**` (guardia en verde); certificado sin Drive falla (`certificate_generation.ts:127`); altas con `exigirArchivoNuevo`. |
| 7 | Cerrado | `documentoSgcPublicoParaConsulta` (`index.ts:76-87`) y `tiposPermitidos: TIPOS_DOCUMENTO_SGC` (`dashboard/sgc/documentos/actions.ts:147`). |
| 8 | Cerrado | `casoParaSubida` antes de Drive y al registrar, carpeta con `caso.codigo`, compensación (`ronda/[codigo]/casos/actions.ts:30-38`, `:52`, `:66`, `:73`). |
| 9 | Cerrado | Avance estricto y topes (`files.ts:614`, `:707-714`, `subir-archivo.ts:142-146`, `:203-204`); heredados vacíos excluidos (`files.ts:984-987`). |
| 10 | Cerrado | Último trozo idempotente (`index.ts:238`, `files.ts:386-389`); 404/410 de Drive comprueba el binario y, si no existe, responde 410 (`files.ts:422-436`); el cliente no reintenta (`subir-archivo.ts:174-178`). |
| 11 | Cerrado | Cabecera obligatoria (`subidas/[uploadId]/route.ts:13-14`) y lectura acotada (`files-http.ts:20-45`). |
| 12 | Parcial | `driveNode` valida la búsqueda, usa unidad compartida y sanea nombres (`driveNode.ts:131-155`); certificados con carpeta persistida; Next comparte promesas y caduca la caché (`files.ts:199-254`). Dos instancias aún pueden crear carpetas homónimas (`files.ts:209-217`). |
| 13 | Cerrado en código | `sinBinario` fiable en seco (`migracion.ts:226-227`, `:248-249`); fase 2 paginada con cursor (`index.ts:489-582`). Sin ejecutar en ningún entorno. |
| 14 | Cerrado | Formularios con `CampoArchivo` y subida por trozos; `bodySizeLimit: '4mb'` (`next.config.ts:8`); CSV limitado a 3 MiB (`src/lib/archivos.ts:8`). |
| 15 | Cerrado en código | Rutas de archivos fuera del redireccionamiento del middleware (`src/proxy.ts:15-18`); las cinco rutas bajo `src/app/api` validan sesión y responden JSON. Falta probar la expiración con WorkOS real. |
| 16 | Cerrado | `exigirMetadatos` (`vinculo.ts:87-96`) en casos, informe, evidencias, versiones, fotos (`instrumentosRonda.ts:213`) y definitivos (`drive.ts:554-562`); ARL normalizado (`fichas/index.ts:445-496`). |
| 17 | Cerrado con DOM simulado | Foco, limpieza del selector, nombre accesible con el texto visible y descarte tras fallo de registro (`SubidaArchivo.tsx:60-99`, `:120-124`, `:150-153`, `:173`). Falta navegador real y los atributos del hallazgo 7. |

### Fidelidad de los reportes
- `F5.md` es fiel al código en todo lo que contrasté, con una excepción: la validación «466 de 466» no se reproduce bajo carga (hallazgo 1).
- `F4.md` y `F2.md`/`F3.md` llevan correcciones de fidelidad explícitas y coherentes con el código actual.
- No encontré regresiones sobre las Olas A–E: la guardia de frontera cliente/servidor pasa y `tsc` y `lint` están limpios.

---

## Qué haría falta para un 9 o más

Por orden de prioridad:

1. **Papelera de certificados reintentable** (F3-1): `papeleraPendiente` en `markFailed` y `retirarDescartado`, con prueba del fallo de Drive.
2. **Suite fiable** (F4-1): tiempo de espera explícito en `sin-convex-storage.test.ts:50` y una ejecución completa en verde bajo carga.
3. **Ensayo real en desarrollo**, con la salida en el reporte: inventario global de la fase 1 en seco, fase 2 en seco, despliegue de índices, subida y descarga con `Range` contra Drive, y recorrido en navegador de F-PSEA-19, F-PSEA-21, casos, ARL, informe y certificado.
4. **Cron de huérfanos sin atasco** (F1-1): cursor o ventana que avance.
5. **Cerrar el alcance del SGC** (F2-1): formulario de evidencias, y decisión escrita sobre anexos y registros.
6. **Binarios heredados desplazados** (F2-3, F3-7): fase 1 antes de abrir la app, o registro de pendientes de borrado.
7. **Fase 2 con memoria acotada** (F3-3).
8. Menores de bajo coste: quitar `ahora` de las funciones públicas, auditoría del certificado solo en la primera petición, `try` completo en la ruta del certificado, `ConvexError` y códigos 5xx en agentes, `aria-required`/`aria-invalid`, decidir sobre `?ver=1`, partir `files.ts`.
9. Integrar en `main` con build del corte.
