# Evaluación pre-cierre — Ola F — segunda ronda — Claude Opus 5.5

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.6 |
| F2 | 8.5 |
| F3 | 7.9 |
| F4 | 8.5 |
| **Global (media)** | 8.38 |

**Árbol evaluado:** `fix/olaF-pre-fin`, commit `838b6a2`, sin integrar en `main`. Revisión estática del código más las comprobaciones de la tabla. No se probaron navegador, Drive, Convex ni WorkOS reales.

| Comprobación | Resultado |
|---|---|
| `pnpm test` (una ejecución completa) | **465 de 466, código 1.** Falla por tiempo `src/server/sin-convex-storage.test.ts:50` (hallazgo F4-1) |
| Ese archivo aislado (3 ejecuciones) | 4 de 4 cada vez; las pruebas suman entre 4,05 y 4,66 s, con un límite de 5 s por prueba |
| `npx tsc --noEmit --incremental false` | Código 0 |
| `pnpm lint` | Código 0 |
| `pnpm sgc:validate-documents` | Código 0 |

No encontré ningún bloqueante de seguridad: no hay acceso a archivos ajenos, SSRF ni exposición de identificadores de Drive al participante. Lo que separa al código del 9 son errores que se comportan distinto en producción, un formulario que se bloquea y binarios que quedan sin limpiar.

---

## F1 · Servicio común de archivos — 8.6

**Comprobado.** Existen las cuatro operaciones del plan: `iniciarSubida`, `confirmarSubida`, `urlDescarga` y `retirar` (`src/server/files.ts`), además de la sesión reanudable, el proxy `/api/archivos/[id]` y el objeto común. El objeto es una tabla `archivos` referenciada por id, en lugar del objeto embebido del diagnóstico; es una mejora, porque centraliza permisos y ciclo de vida.

**Puntos fuertes**
- Todas las funciones de `convex/archivos/index.ts` exigen secreto de servidor e identidad. El secreto se compara en tiempo constante y falla cerrado (`convex/archivos/servidor.ts`).
- El binario de Drive debe llevar el `calaireArchivoId` de su registro antes de servirse (`src/server/files.ts:187`).
- Los permisos que dependen de una publicación no se guardan en caché (`convex/archivos/index.ts:94`).
- La subida se recupera de fallos ambiguos consultando a Drive el desplazamiento real, y recupera el binario terminado si la sesión desapareció (`src/server/files.ts:379`).
- `Range`, 206, 416, `nosniff` y CSP están cubiertos con pruebas del handler.

**Hallazgos**

1. **Importante · La traducción de errores depende de un texto que Convex oculta en producción.**
   - **Dónde:** `src/server/files.ts:88`. `traducirErrorConvex` decide entre 401, 403, 404, 409 y 410 con expresiones regulares sobre `error.message`. Las funciones de `convex/archivos/` lanzan `Error` normal, no `ConvexError`.
   - **Qué falla:** en un despliegue de producción, Convex sustituye ese texto por `[Request ID: …] Server Error`. El propio repositorio contempla ese formato en `src/app/(protected)/dashboard/rondas/[id]/sgc/mensajes.test.ts:15`. Ninguna expresión coincide y todo acaba en 500.
   - **Efecto:** una subida ya cancelada o un retiro sin permiso devuelven 500 en vez de 409 o 403, y el cliente reintenta los 5xx (`src/lib/subir-archivo.ts`). El mensaje «La subida caducó; vuelva a subir el archivo» lanzado desde `convex/archivos/vinculo.ts:51`, `:119` y `convex/fichas/index.ts:479` tampoco llega al usuario.
   - **Cómo verificarlo:** simular en `files.test.ts` un `fetchMutation` que rechace con `[Request ID: abc] Server Error`.
   - **Corrección:** lanzar `ConvexError({ codigo, mensaje })` en `convex/archivos/*` y traducir por `error.data.codigo`. `convex/pt/scores.ts` y `convex/pt/cases.ts` ya usan `ConvexError`.

2. **Menor · Lo migrado no aprovecha la caché de permisos hasta la fase 3.** `accesoArchivo` devuelve `storageUrl` aunque el proveedor ya sea Drive (`convex/archivos/index.ts:421`), y Next no cachea si hay `storageUrl` (`src/server/files.ts:172`). Cada `Range` de un PDF migrado vuelve a consultar Convex. **Corrección:** devolver `storageUrl` solo cuando `proveedor === 'convex'`.

3. **Menor · La firma del contenido no cubre todos los tipos admitidos.** `FIRMAS_ARCHIVO` (`src/server/files.ts:355`) omite `image/webp` y `application/vnd.ms-excel`, que los casos PT aceptan. El riesgo es bajo por `nosniff` y la CSP. **Corrección:** añadir las firmas RIFF/WEBP y OLE2.

4. **Menor · La vista en línea no tiene consumidores.** Ningún componente usa `?ver=1`. La CSP `sandbox` con PDF (`src/server/files.ts:564`) sigue sin probarse en navegador, como reconoce F5. **Corrección:** probarla o retirar la opción.

---

## F2 · SGC — 8.5

**Comprobado.** F-PSEA-19, F-PSEA-20, F-PSEA-21, evidencias, definitivos y versiones oficiales registran `archivoId` y rechazan un `storageId` nuevo. Los componentes nombrados en el plan usan `<SubidaArchivo>`. Las descargas heredadas pasan por `/api/sgc/archivos/...`, sin entregar URL firmadas al cliente.

**Puntos fuertes**
- El retiro del archivo desplazado ocurre en la misma mutación que cambia la referencia y comprueba el dueño (`convex/archivos/vinculo.ts`, `retirarArchivoVinculado`).
- Una sola regla de publicación sirve al listado, al proxy y a la descarga (`convex/sgc/shared.ts`, `definitivoSgcVisibleParaParticipante`). También reconoce el acta y el recurso heredados como el mismo binario.
- El participante recibe siempre rutas de la aplicación. El campo `webUrl` que usa `mi-dashboard/page.tsx:146` lo construye `convex/sgc/drive.ts:221-224`, y los enlaces externos de Drive se excluyen.

**Hallazgos**

1. **Importante · En producción, los fallos al registrar muestran un texto genérico en inglés.**
   - **Dónde:** las acciones relanzan el error en `f-psea-19/actions.ts:43`, `f-psea-21/actions.ts:81` y `sgc/_acciones/drive.ts:271`. `SubidaArchivo` muestra `error.message` (`src/components/ui/SubidaArchivo.tsx:149`).
   - **Qué falla:** Next omite en producción el mensaje de un error lanzado por una server action. El usuario leería «El archivo se subió, pero no se pudo registrar: An error occurred in the Server Components render…». El texto está en el cliente de producción de React incluido en Next.
   - **Relacionado:** `src/app/(protected)/ronda/[codigo]/casos/actions.ts:74` también relanza; el participante acaba en la pantalla de error general, sin saber que el caso se cerró.
   - **Corrección:** devolver `{ ok: false, error }` desde estas acciones, como ya hace `iniciarSubidaSegura`, y que `onSubido` lance el mensaje en el cliente.

2. **Menor · El acta firmada heredada pierde su referencia al reemplazarse.** La política documentada en `convex/archivos/vinculo.ts` conserva el PDF firmado como historial. `convex/sgc/actaInicio.ts:238` pone `pdfStorageId: null` sin crear un registro `archivos`. Si el acta aún no pasó por la fase 1, el PDF anterior queda en `_storage` sin ningún registro que lo señale. Lo mismo ocurre en `actualizarActaInicio`. **Corrección:** crear el registro heredado antes de vaciar el campo, o exigir la fase 1 antes de habilitar la edición.

3. **Menor · La exportación de F-PSEA-21 no limita la memoria.** `f-psea-21/actions.ts:138` carga en paralelo todas las fotos, de hasta 10 MB y dos por instrumento, con un mínimo de siete instrumentos. Puede superar 140 MB antes de generar PDF y XLSX. El ZIP de casos sí tiene presupuesto. **Corrección:** reutilizar un presupuesto agregado y leer con concurrencia limitada.

4. **Menor · Evidencias, anexos y registros SGC siguen sin formulario de subida.** F5 lo declara. No es una regresión, pero la acción de evidencias no tiene entrada en la interfaz.

---

## F3 · PT, certificados, fichas, casos y migración — 7.9

**Comprobado.** Informe, casos, ARL y certificados van a Drive. No queda ninguna llamada a `storage.store` ni a `generateUploadUrl` en `convex/`. La migración tiene tres fases, con ensayo en seco por defecto. No se ha ejecutado en ningún entorno.

**Puntos fuertes**
- La descarga de documentos de caso del participante ya funciona con Drive y con lo heredado, y tiene prueba propia.
- Los certificados reservan un intento exclusivo. Un fallo tardío no pisa uno ya generado.
- La fase 2 verifica tamaño y resumen antes de cambiar el proveedor. La fase 3 vuelve a comprobar Drive y todas las referencias conocidas antes de borrar, y falla cerrado.

**Hallazgos**

1. **Importante · Guardar la ficha del participante puede bloquear el botón sin ningún mensaje.**
   - **Dónde:** `src/app/(protected)/ronda/[codigo]/registro/FormularioRegistro.tsx:115` espera `guardarListasAction` sin `try/catch`. La acción (`registro/actions.ts:68`) tampoco captura errores.
   - **Qué falla:** si Convex rechaza el guardado, `setListSaving(false)` no se ejecuta. El botón queda en «Guardando…» y deshabilitado hasta recargar, y se pierden los datos no guardados.
   - **Por qué es de la Ola F:** la ola añade rechazos nuevos. El cron retira un PDF de ARL sin vincular después de 24 h, y el PDF solo se vincula al guardar la lista. Quien sube el PDF, deja la pestaña abierta y guarda al día siguiente recibe el rechazo de `convex/fichas/index.ts:479`.
   - **Contraste:** la acción equivalente del equipo, `adminGuardarListasAction`, sí captura el error.
   - **Corrección:** `try/catch` en la acción con `{ error }`, `finally` en el componente y una prueba con una subida caducada.

2. **Importante · Los certificados descartados no entran en la cola de papelera.**
   - **Dónde:** `convex/pt/certificates.ts:231` (`markFailed`) y `:316` (`retirarDescartado`) pasan el archivo a `retirado` sin `papeleraPendiente: true`. El campo no aparece en ningún archivo de producción de `convex/pt/`.
   - **Qué falla:** la única limpieza es inmediata y silencia el error: `moverAPapeleraDrive(...).catch(() => {})` en `convex/pt/certificate_generation.ts:210`, `:228` y `:236`. Si Drive falla en ese momento, el PDF queda en Drive para siempre, porque el cron solo lee `papeleraPendiente`.
   - **Casos afectados:** también la decisión `incierto`, y una subida que Drive completó pero cuya respuesta superó el plazo. En este último caso no hay `driveFileId`, justo lo que la cola sabe buscar por `calaireArchivoId`.
   - **Fidelidad:** F5 da por corregido el «binario sin confirmar». La corrección es parcial.
   - **Corrección:** marcar `papeleraPendiente`, `papeleraIntentos: 0` y `papeleraError: null` en ambos puntos, y añadir la aserción a la prueba de `convex/archivos-pt.test.ts:131`.

3. **Importante · La migración no puede vaciar `_storage`.**
   - **Retirados:** la fase 2 solo lee archivos `convex` + `activo` (`convex/archivos/index.ts:506`) y la fase 3 solo `drive` + `activo` (`:760`). Si un archivo migrado se retira antes de la fase 3, su original no se borra nunca, salvo que otro archivo activo comparta el mismo `storageId`.
   - **Sin referencia:** al reemplazar algo heredado que no pasó por la fase 1, el dominio vacía el campo y el binario queda suelto: `convex/pt/scores.ts:160`, `convex/sgc/instrumentosRonda.ts:223`, `convex/sgc/actaInicio.ts:238` y la sustitución de filas de ARL en `convex/fichas/index.ts:551`.
   - **No hay inventario:** ningún código de producción recorre la tabla de sistema `_storage`, así que estos binarios no aparecen en ningún informe.
   - **Por qué importa:** incluye documentos personales de seguridad social que el usuario creyó eliminar.
   - **Corrección:** añadir a la fase 3 los `retirado`/`fallido` con `storageId` y un inventario en seco de `_storage` que liste los binarios sin referencia.

4. **Importante · La copia a Drive puede dejar duplicados permanentes.**
   - **Dónde:** el bucle de `src/server/files.ts:983` procesa hasta 50 archivos sin presupuesto de tiempo, con `maxDuration = 300` en el endpoint.
   - **Qué falla:** si la función se corta tras crear el binario (`:1023`) y antes de guardar su id, la reserva caduca a los 10 minutos y el siguiente intento sube otra copia. La respuesta, con el cursor, también se pierde. F5 lo declara como límite.
   - **Corrección:** detener el lote con margen antes de los 300 s y devolver el cursor. Antes de subir, buscar con `findGoogleDriveFileByCalaireId`, que ya existe, y adoptar la copia si coinciden tamaño y resumen.

5. **Menor · La migración sigue sin un ensayo en seco en un entorno real.** Los índices anidados sobre `sgcDriveRecursos.definitivo` tampoco se han desplegado, según F5.

---

## F4 · Pendientes y seguridad — 8.5

**Comprobado.** F4.0 a F4.7 y S1 a S4 tienen código. Los enrutadores de agentes resuelven ya `agent/index`. Los formularios envían solo el id del archivo, y las tareas programadas cubren subidas abandonadas, huérfanos y papelera.

**Puntos fuertes**
- La limpieza de huérfanos comprueba todas las referencias de dominio, repara el vínculo si el dueño es inequívoco y falla cerrado si no puede comprobarlo.
- Los agentes solo mandan un binario a la papelera cuando Convex confirma el descarte.
- `CampoArchivo` invalida el archivo anterior al elegir otro y bloquea el envío durante la subida. `SubidaArchivo` gestiona foco, cancelación y nombre accesible, con pruebas de DOM.
- Las rutas excluidas del middleware en `src/proxy.ts` validan la sesión en sus handlers.

**Hallazgos**

1. **Importante · La suite no es estable: `pnpm test` terminó en rojo.**
   - **Dónde:** `src/server/sin-convex-storage.test.ts:50` carga TypeScript con `await import('typescript')` dentro de la prueba, y Vite lo transforma dentro del plazo de 5 s.
   - **Evidencia:** falló por tiempo en la ejecución completa, en una máquina de 16 núcleos. Aislada pasa, con 4,05 a 4,66 s.
   - **Efecto:** es la guardia que impide exponer URL firmadas. Una CI más lenta la hará fallar a menudo. Contradice el «466 de 466» de F5 como resultado reproducible.
   - **Corrección:** importar `typescript` de forma estática, como hace `src/frontera-cliente-servidor.test.ts:3`, y fijar un plazo explícito.

2. **Menor · Dos instancias pueden crear carpetas homónimas en Drive.** `buscarOCrearCarpeta` (`src/server/files.ts:209`) busca y crea por separado. Desordena, pero no pierde archivos. **Corrección:** guardar el id de carpeta por ruta en Convex con una reserva, como ya se hace con los certificados.

3. **Menor · El error de autenticación de agentes depende del texto.** `src/server/agent-router/archivos.ts:40` devuelve 401 solo si el mensaje menciona la API key. Con el texto oculto de producción responderá 400. Es la misma causa que F1-1 y se corrige igual.

4. **Menor · El secreto del importador viaja en los argumentos del proceso.** `scripts/upload-sgc-document-versions.mjs:25` lo documenta. Cualquier usuario de la misma máquina puede verlo mientras se ejecuta. **Corrección:** llamar a Convex por HTTP desde el script en lugar de usar la CLI.

5. **Menor · La API de agentes sigue limitada a 4 MiB por evidencia**, frente a los 10 MB de la aplicación. Está documentado.

**Fidelidad de los reportes.** F5 es detallado y declara la mayoría de los límites. Discrepancias encontradas: la suite no es estable, los binarios de certificados solo se corrigieron en parte, y no menciona los originales de `_storage` de archivos retirados.

---

## Estado de los hallazgos de `REVISION-F-gemini.md`

| # | Estado | Evidencia |
|---|---|---|
| 1 | Cerrado | Secreto en crear y confirmar (`convex/archivos/index.ts:145`, `:285`), vínculo exigido al servir (`src/server/files.ts:187`) y CSP en línea (`:564`) |
| 2 | Cerrado | `esUrlSesionDrive` al guardar en Convex y antes de cada envío o consulta; redirección manual en `src/server/google-drive.ts` |
| 3 | Cerrado | `sesionSubida` y `accesoArchivo` exigen el secreto. Las funciones públicas que resuelven URL firmadas también |
| 4 | Cerrado | `exigirPermisoRetiro` impide al participante retirar algo vinculado |
| 5 | Cerrado | Se comprueba el definitivo vigente, su estado y la ronda en cada petición; ese permiso no se cachea |
| 6 | Cerrado | Sin `storage.store` ni `generateUploadUrl` en producción; `exigirArchivoNuevo` rechaza `storageId` |
| 7 | Cerrado | `documentoSgcPublicoParaConsulta` y `TIPOS_DOCUMENTO_SGC` |
| 8 | Cerrado | `casoParaSubida` valida antes de Drive y otra vez al registrar, dentro de la compensación |
| 9 | Cerrado | Avance estricto y tope de vueltas; los archivos vacíos se excluyen de la copia |
| 10 | Cerrado | Último trozo idempotente y recuperación del binario antes de responder 410 |
| 11 | Cerrado | Cabecera obligatoria y `leerCuerpoAcotado` |
| 12 | Parcial | Certificados resueltos con carpeta guardada por ronda; sigue la carrera entre instancias (F4-2) |
| 13 | Cerrado | `sinBinario` también en seco y cursor en la fase 2. Los límites de F3-3 y F3-4 son distintos |
| 14 | Cerrado | Los formularios suben por trozos; el CSV se limita a 3 MiB con cuerpo de 4 MB |
| 15 | Cerrado en código | Rutas excluidas en `src/proxy.ts` y 401 JSON en el handler; sin probar con WorkOS real |
| 16 | Cerrado | `exigirMetadatos` en los dominios señalados; ARL deriva los datos del registro |
| 17 | Cerrado | Foco, limpieza del selector, nombre accesible y descarte. El texto del error en producción es un problema aparte (F2-1) |

**Total:** 16 cerrados, 1 parcial y 0 abiertos.

---

## Qué haría falta para un 9 o más

1. **Desbloquear el guardado de la ficha del participante** y mostrar el error (F3-1). Es el fallo más visible y el arreglo es pequeño.
2. **Hacer que los errores lleguen al usuario en producción:** `ConvexError` con código en `convex/archivos/*` y resultados `{ error }` en las acciones de registro (F1-1, F2-1, F4-3).
3. **Poner los certificados descartados en la cola de papelera** (F3-2).
4. **Estabilizar la prueba de URL firmadas** para que `pnpm test` sea fiable (F4-1).
5. **Completar la depuración de `_storage`:** archivos retirados e inventario de binarios sin referencia (F3-3, F2-2).
6. **Evitar duplicados en la fase 2** con presupuesto de tiempo y búsqueda previa por `calaireArchivoId` (F3-4).
7. **Verificar en desarrollo** el despliegue de los índices, la migración en seco, una subida y una descarga con sesión real y los formularios en navegador.
