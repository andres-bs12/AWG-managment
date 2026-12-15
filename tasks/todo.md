# Tareas AWG

## Sábado 12 dic (lo primero)

- [x] **Desplegado el 12 dic 00:27 (`e516a02`)** por orden del dueño: Sales sin cancelados, con «Total · n sales», filtros Due y Cancelled y botón Clear (PR #41). Detalle en AGENTS.md.
- [ ] **Dueño:** aprobar la mezcla del PR #41 en `main` (producción ya corre ese commit).
- [ ] **Dueño:** 4 pedidos cancelados conservan dinero recibido (Sales → Payment «Cancelled», filas «Cancelled · €x paid»): comprobar si falta algún reembolso.

## Viernes 11 dic (lo primero)

- [x] **Mezclado y desplegado el 11 dic 23:12 (`346bd07`)** por orden del dueño: PR #37 (correos), #39 (Track y pie), #38 (huecos por cantidad) y #40 (la tienda web pinta en el hueco más temprano). Detalle en AGENTS.md.
- [ ] **Dueño:** probar en el iPad real arrastrar un adorno con el dedo a otro hueco en New sale → «Free slots» (solo está probado con eventos sintéticos).
- [ ] **Dueño:** mirar la Agenda de los próximos días: desde el PR #40 los pedidos web ocupan primero los días más cercanos, y un checkout sin pagar retiene un hueco cercano hasta que se paga o caduca.
- [ ] El checkout de recogida del mock no crea sesión de pintura (hueco antiguo, solo afecta a pruebas locales).

## Miércoles 9 dic (lo primero)

Contexto en [AGENTS.md → Domingo 6 dic, mediodía](../AGENTS.md).

- [x] **Desplegado el 9 dic 15:14 (`e2942ea`) y mezclado a `main` (PR #33)** por orden del dueño: el teléfono recuerda su formulario, Track enlaza a él, límite de tiempo en las fotos, selector nativo y contacto nuevo en Track. Detalle en AGENTS.md.
- [ ] **Dueño (pregunta del 9 dic) · ¿El código del pedido debe bastar para llegar al formulario?** Hoy Track ofrece «Jetzt ausfüllen» solo en el teléfono que ya abrió el enlace del QR (el enlace se guarda en ese teléfono). Si la clienta escribe su código en otro teléfono, o borró los datos del navegador, Track no le da el formulario. Darlo solo con el código necesita backend y una decisión: el formulario muestra el nombre y el teléfono que el staff apuntó en la venta, y el código es más corto y más visible que el enlace. Opción prudente: permitirlo solo mientras el formulario no se haya enviado nunca.
- [x] **9 dic, correcciones del dueño (misma rama):** contacto de Track = título + botón «Instagram» con sus colores + botón con el correo; aviso «Die Fotos öffnen sich nicht?…» quitado.
- [ ] **Dueño · Probar en un iPhone real tras desplegar:** abrir el formulario por QR, tocar «Foto hinzufügen», salir de Safari con el selector abierto, volver y tocar otra vez; después cerrar la pestaña y abrir artwithgab.com (debe llevar al formulario). Es lo que no se puede probar sin teléfono: este Mac no tiene Xcode.
- [ ] **Dueño · ¿Qué vio la clienta del 6 dic?** (no pasaba nada al tocar, el recuadro decía «Fotos werden gelesen…» sin terminar, o eligió la foto y no apareció). Con eso se sabe cuál de las causas posibles fue.
- [ ] **Propuesta, sin hacer:** dejar enviar el formulario sin foto (la clienta la manda después por el enlace) para que un selector roto nunca bloquee el pedido. Decide el dueño.
- [ ] **Propuesta, sin hacer:** instalar Xcode en el Mac (gratis, unos 12 GB) para probar en un Safari de iPhone simulado antes de cada despliegue del formulario.
- [ ] **Diagnóstico:** el servidor no registra fallos de fotos del navegador. Un evento anónimo (`form_photo_failed` con el motivo, sin datos personales) diría la próxima vez qué pasó; necesita un cambio de backend.
- [ ] **Home no dice que falta el formulario:** si la clienta llega a Home por un enlace interno (el logo) con el formulario sin enviar, el camino de vuelta es «Bestellung verfolgen» → su pedido → «Jetzt ausfüllen». Una línea en Home («Deine Fotos fehlen noch · Jetzt ausfüllen») lo haría evidente; es interfaz nueva en la portada: decide el dueño.
- [ ] **Revisión de Gemini, no aplicado:** vida más corta (48–72 h) para un enlace sin enviar. Se dejó en 45 días a propósito (la clienta que rellena días después); revisar si el dueño prefiere menos por privacidad en teléfonos compartidos.
- [ ] **Observado en la copia local, sin tocar (no es de esta rama):** si la página cambia de dirección mientras se carga una pantalla nueva, Vite deja un error «Unable to preload CSS» en la página que se abandona. Inofensivo ahí, pero una pestaña abierta durante un despliegue pide archivos que ya no existen: comprobar que la app recarga sola en ese caso (`vite:preloadError`).
- [ ] **Envío sin límite de tiempo:** el `fetch` que envía el formulario no tiene tope; con señal muy mala «Wird gesendet…» puede quedarse mucho rato. No es lo del 6 dic; revisar con cuidado (un tope corto cortaría subidas lentas que sí avanzan).

## Domingo 6 dic (lo primero)

Contexto en [AGENTS.md → Domingo 6 dic](../AGENTS.md).

- [ ] **Dueño · Probar el formulario QR en un iPhone real** (Safari y, si se puede, el navegador de Instagram): un pedido real del puesto, una captura de pantalla de una foto y una foto de cámara; debe guardar y verse en Track, en la ficha y en «Left to paint». Es lo único que no pude probar: en producción no creo pedidos sin tu sí.
- [ ] **Dueño · Reconectar el conector de Claude** (claude.ai → Conectores → AWG → desconectar y conectar): una sesión abierta antes del despliegue no ve `next_free_stock_piece` ni los parámetros nuevos de `record_stock_sale`.
- [x] **Mezclar los PR #31 y #32 en `main`**: hecho el 6 dic por orden del dueño; `main` y producción (`3bc1e25`) llevan el mismo código.
- [ ] **Dueño · Sesiones atrasadas:** AWG4KQHCB y AWGDLYXBD tienen su sesión del sábado 5 dic sin pintar; AWGLNR5GQ espera el formulario del cliente y se pinta el lunes 7 dic.
- [ ] **Dueño · Decidir el límite de Caddy** (`request_body max_size 60MB` en el servidor, por debajo de los 64 MB de nginx): hoy no molesta porque el navegador no arma envíos de más de 56 MB. Subirlo a 68 MB es una línea y un `systemctl reload caddy`; lo hago con tu sí.
- [ ] **Fotos que viajan tal cual (revisión de Argon, hallazgo 4):** una foto que el navegador no puede redibujar se guarda en memoria como texto base64 (hasta ~200 MB de pico con una de 32 MB) y puede recargar la pestaña en un teléfono con poca memoria. Guardar el `Blob` y mostrarlo con `URL.createObjectURL`. Caso raro (HEIC en un navegador que no lo dibuja).
- [ ] **Conector (revisión de Argon, hallazgo 5):** `confirm=true` no está atado a la vista previa (igual que en las demás herramientas de escritura). Token corto de confirmación ligado a pieza, puesto, método y precio.
- [ ] **`/buy`, error sin campo en la revisión (Argon, hallazgo 1c):** un 413 sin campo se muestra al final del paso sin llevar el foco. Con el tope de 56 MB ya no debería ocurrir; llevar el foco igualmente.

## Sábado 5 dic (lo primero)

Contexto en [AGENTS.md → Sábado 5 dic](../AGENTS.md).

- [x] **Desplegar el arreglo del screenshot «too large»**: en producción desde el 6 dic 00:35 (`b6e05c4`); la captura del incidente se acepta en vivo.
- [ ] **Dueño · Pedido del incidente:** comprobar en su ficha que la foto que llegó es la buena (el envío «no se hizo correctamente»).
- [x] **Desplegar «Left to paint» y los contadores por día**: en producción desde el 6 dic 01:15 (`3bc1e25`), con los arreglos de la revisión de Argon.
- [ ] **«Left to paint» en teléfono:** con nombre de mercado largo, la línea de sesión y entrega ocupa hasta tres líneas a 360 px (corta en los separadores, sin desbordar). Si molesta en uso real, separar sesión y entrega en dos líneas.
- [ ] **Foto de pieza de stock (staff):** `prepareMarketPhoto` aún comprueba 25 MB y formato antes de redibujar. No afecta a clientes; unificar con `lib/photoPrepare.ts`.
- [ ] **Más de 60 fotos nuevas en un pedido** (11 adornos o más con casi 6 fotos cada uno): el servidor responde `TOO_MANY_PHOTOS` y el formulario dice que se quiten algunas. Si llega a pasar, subir las fotos al añadirlas en vez de todas al enviar.
- [ ] **Capturas de `/buy` (a11y-visual):** la ayuda de fotos ya no dice «Bis zu 10 MB pro Foto.»; se regeneran con las pendientes del 2 dic.

## Miércoles 2 dic (lo primero)

Contexto en [AGENTS.md → Martes 1 dic, tarde](../AGENTS.md).

- [x] **Desplegado 2 dic 11:49:** `74b29a7` (PR #30: formulario QR en una pantalla, límite de letras por defecto 10). Copia previa `~/backups/pre-deploy-20261202T1146.sql.gz`.
- [x] **Mezclado 2 dic:** PR #30 en `main` por orden del dueño; `main` vuelve a ser lo que está en producción.
- [ ] **Dueño · Límite de letras:** en Stock, «Name on the back (max. letters)» sigue en 6; guardar 10 para que rija el límite nuevo.
- [ ] **Dueño · Pedidos atrasados, vistos el 2 dic 11:55 sin tocar:** AWGSWD5T5 (6 adornos, Post con fecha 1 dic) sigue sin formulario y sin pintar. Revisar también AWG23FDA2 y AWGDHBDX2.
- [ ] **Cabecera y pie con texto al 200 % en teléfonos de 320 px:** se desbordan con las fuentes del CI (visto al probar el formulario, 1 dic). Sin arreglar.
- [ ] **Track con texto al 200 %:** un precio del recibo se sale 7 px en teléfonos de 360 px. Sin arreglar.
- [ ] **Capturas de `/buy` (a11y-visual):** las de referencia son del 20 nov; regenerarlas en CI.
- [ ] **Limpieza:** tokens sin uso `--size-task-marker` e `--icon-check-on-primary`; worktrees y ramas de agentes del 1 dic.

## Domingo 29 nov (lo primero)

Contexto en [AGENTS.md → Domingo 29 nov](../AGENTS.md).

- [x] **Desplegado 29 nov 11:48:** `5688d95` (PR #23: cambio de puesto de pintura con «Move pickups», salida de una venta ya creada, formulario cancelado, descuento en el formulario). Copia previa `~/backups/pre-deploy-20261129T1147.sql.gz`.
- [ ] **Dueño · Mezclar el PR #23 en `main`** para que `main` vuelva a ser lo que está en producción (y el PR #22, que solo registra el despliegue del 27 nov).
- [ ] **Dueño · Hoy en Agenda:** engranaje → «Gaby paints at» → Weihnachtsmarkt Kurpark Baden → «Move pickups & switch» (mueve las 4 recogidas de hoy que faltan por pintar).
- [ ] **Dueño · Pedido duplicado del 28 nov:** AWGXJS36D (2 bolas, depósito 40 €) y AWGKP7WWK (1 bola, formulario y foto) son la misma compra. No cancelar el de la foto sin su orden. Cobrar y entregar sobre 36D; decidir después qué se hace con 7WWK.
- [ ] **Dueño · AWGDHBDX2** (FRANCIS, 28 nov 19:59, sin pagar ni formulario): confirmar si es una venta abandonada.
- [ ] **Sales por método de pago:** guardar cada cobro con su método (depósito en efectivo + resto con tarjeta hoy sale todo como tarjeta; una rebaja tras cobrar no registra la devolución). Hallazgo de Codex, 29 nov.
- [ ] **Correo al bajar el precio de un pedido sin pagar:** hoy no sale ninguno; decidir con el dueño si quiere una confirmación actualizada.
- [ ] **Factura tras dos cambios de precio**, **«Sold at» mueve recogidas pendientes de piezas terminadas** y **sesiones fuera del nuevo horario al cambiar de puesto**: hallazgos de Codex, 29 nov, sin arreglar.
- [ ] **Cambiar la recogida de un pedido ya creado** (puesto, día y hora) desde su ficha: no existe; hoy solo se puede cancelando y rehaciendo, o moviendo todas las del día con «Move pickups».

## Traspaso 2026-11-27 (lo primero)

Contexto y porqué en [AGENTS.md → Estado y siguientes tareas](../AGENTS.md#estado-y-siguientes-tareas).

- [x] **Hecho 27 nov:** «Gaby paints at» = FRANCIS el 27, 28 y 29 en producción (Agenda).
- [x] **Desplegado 27 nov ~02:10:** `main` 72eb858 (V20–V24), CI completo en verde; ver AGENTS.md.
- [x] **Hecho 2026-11-27 · Ventas del 26 nov** (por API del staff, sin tocar stock): AWG93Y5A7 y AWG8R9T2K → «Sold at» → Change → Weihnachtsmarkt Kurpark Baden. AWG93Y5A7 → Change junto al total → 90 €.
- [ ] **Dueño · Desplegar `main`** (PRs #16–#19 y #21 integrados y con CI completo en verde el 27 nov; sin migraciones): fuera del horario de mercado con `deploy/deploy.sh`; antes, vaciar `SHOP_DELIVERIES_FROM` en el `.env` del servidor si vale 2026-11-30. Ver AGENTS.md → Estado, paso 4.
- [ ] **Dueño · Stock Medium:** contar y cargar las bases Medium en Stock (empiezan en 0; hasta entonces Medium sale agotado). Revisar también Beige mate Big, que sale agotada.
- [ ] **Dueño · Foto de vista previa para Google:** revisar la propuesta pendiente.
- [ ] **Despliegue · Recogida web:** el dueño la abrió el 27 nov (PR #21). Al desplegar, comprobar en `/opt/awg/.env` que `SHOP_DELIVERIES_FROM` está vacío (si dice `2026-11-30`, la recogida web no se abre) y después que `POST /api/shop/pickup-days` devuelve días.
- [x] **Total del paso 1 de `/buy`:** solo las Kugeln hasta elegir la entrega (dueño, 27 nov; PR #21).
- [ ] **Agentes · UI:** pasar la «Lista de revisión de UI» de AGENTS.md sobre cada pantalla y captura antes de enseñarla (el dueño corrigió muchos errores simples el 26 nov).

## Pendientes tras v3.2.0 (2026-11-22)

- [ ] **Asesor · Datenschutz:** ¿hay que nombrar a Anthropic? Con el conector MCP, Andrés y Gaby consultan pedidos (nombre, teléfono, dirección) desde claude.ai.
- [ ] **Asesor · Datenschutz:** Brevo añade a los correos un píxel de apertura y enlaces con seguimiento de clics, y no se puede apagar sin plan Enterprise. ¿Hay que mencionarlo o pedir otra solución?
- [ ] **Dueño · Mercados reales:** cargar los mercados del 25–29 nov (nombre, puesto, coste, días y horarios) en Markets o por el conector.
- [ ] **Dueño · Precio del nombre:** en producción está en 5 € (guardado en Stock el 21 nov); cambiarlo allí si no era lo previsto.

- [ ] **Dueño · Correos:** confirmar si habrá recogida el viernes 27 de noviembre, cuando hay mercado.
- [ ] **Dueño y asesor · AGB:** confirmar el plazo publicado de siete días para avisar de un adorno dañado.
- [ ] **Asesor · Datenschutz:** revisar si corresponde mencionar el Data Privacy Framework (DPF) de Cloudflare.
- [x] **Stripe (dueño 2026-11-22):** claves live desde el 23 nov; configuración live de «Send link» terminada el 11 dic y un pago real verificado (`AWGSSEVCZ`). La compra con 4242 en modo de pruebas se verificó antes (`AWG5CFZGE`).
- [ ] **Mercados:** decidir si hace falta un campo opcional de dirección para el enlace de Google Maps. Actualmente se busca el nombre del mercado en Viena.

## Preventa (2026-12-14)

- [ ] Dueño: tras desplegar, poner en Stock → «Web shop pre-order» la fecha en que Gaby vuelve a pintar (1 mar 2027) y contar las bases que se venden en preventa. Entra sola al llenarse la temporada o pasar Navidad; «Start now» la enciende ya.
- [ ] Asesor: ¿los AGB deben nombrar el plazo de entrega de los pedidos en preventa (la web solo dice el mes de envío, «ab März 2027»)?
- [x] Staff: sección Pre-orders con filtros y etiqueta «Pre-order» en la ficha (15 dic, PR aparte, sin desplegar).
- [ ] Deliveries: marcar los pedidos en preventa.
- [ ] Antes de enero: Painting days y Statistics terminan en `SHOP_SEASON_END` (24 dic); permitir planificar los días de pintura de la preventa.
- [ ] Sitio de arte de Gaby en artwithgab.com (Home nuevo, galería; las Kugeln como sección de temporada): diseño sin empezar.

