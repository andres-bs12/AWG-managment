# Reglas aprendidas — ArtWithGab

**Creado:** 2026-11-12 (v3.1). **Lectura obligatoria** antes de diseñar, arreglar o revisar cualquier cosa del proyecto, junto con `AGENTS.md` y, para UI pública, `docs/design-system.md`.

Este archivo destila lo que salió mal y lo que el dueño corrigió una y otra vez desde v1.0 hasta v3.1.0. No repite el sistema de diseño: dice **qué revisar** y **qué no volver a hacer**. Cada vez que el dueño corrija algo nuevo, añade aquí la regla (una línea, con fecha) en la sección que corresponda.

## 0. Cómo trabajar

1. **Antes de tocar nada:** `git status`, leer `AGENTS.md`, este archivo y el contrato del componente en `docs/design-system.md`. No sobrescribir cambios locales ajenos.
2. **Buscar todas las copias.** Un texto vive en `frontend/src/i18n/LocaleContext.tsx` en **EN y DE** (y a veces en staff, e-mails del backend o specs E2E). Al quitar o cambiar un texto: `grep` de la clave y del texto en ambos idiomas, quitar la clave, el JSX, el CSS que solo usaba ese elemento y actualizar la aserción E2E (que compruebe que ya no aparece).
3. **Quitar un elemento cambia el espacio.** Al borrar un bloque, comprobar que el hueco entre sus vecinos sigue siendo el token correcto (el elemento borrado a veces aportaba el margen).
4. **Revisión proporcional al cambio (dueño, 2026-11-12).** No repasar todo el proyecto por un cambio pequeño: un texto quitado se verifica con build/lint, la prueba que lo cubre y las capturas de esa pantalla. La revisión amplia (todas las pantallas, suite E2E completa, auditoría cruzada) se hace cuando el cambio toca componentes compartidos, flujos, backend o seguridad, y **siempre antes de desplegar**. El agente decide el alcance y lo dice en el resumen.
5. **E2E en verde no es una revisión de UX.** Después de cualquier cambio público: capturas de cada pantalla afectada (directamente o por texto/componente compartido) a 360 y 1280 px, leídas una por una, antes de decir «listo».
6. **Decir la verdad sobre lo verificado.** Si no se corrió Playwright, navegador, PostgreSQL, Stripe real o iPhone real, decirlo explícitamente. Nunca afirmar que se envió un e-mail, que un pago está confirmado o que una auditoría aprobó algo si no ocurrió.
7. **Versiones:** cada versión nueva lleva número (`frontend/package.json` + etiqueta git `vX.Y.Z` al desplegar). Rama `release/vX.Y` en GitHub; **no desplegar a producción (artwithgab.com) sin orden explícita del dueño.** Subir a GitHub sí está permitido cuando lo pide.
8. **Auditoría cruzada:** nunca revisa el mismo LLM que escribió el código. Opus planifica y verifica; el reparto está en `docs/agent-routing.md`.
9. Código, comentarios e identificadores en inglés; respuestas al dueño en español latinoamericano.
10. **Qué es cada rama (dueño, 2026-11-18).** `main` = lo que está en producción (artwithgab.com); solo se mueve al desplegar, mezclando la `release/vX.Y` que se despliega (y su etiqueta `vX.Y.Z`). `release/vX.Y` = la versión en desarrollo, hoy `release/v3.1`. `feat/...` = cambios de una persona, salen de la `release` y vuelven a ella por PR. Nadie sube directo a `main`.
11. **Versión base antes de crear la subrama (dueño, 2026-11-18).** Quien haga cambios (Gabriella u otro agente) debe **comprobar siempre desde qué versión ramificar**: `git fetch` y `git branch -r | grep release` para ver las ramas `release/vX.Y`, y confirmar en `AGENTS.md` cuál es la versión en desarrollo (hoy `release/v3.1`; `main` es producción y **no** es la base de trabajo). Después `git checkout release/vX.Y && git pull` y solo entonces `git checkout -b feat/nombre`. El PR apunta a esa misma `release/vX.Y`. Si hay duda sobre la versión, preguntar al dueño antes de empezar.

## 0.1 Flujo rápido y barato (dueño, 2026-11-12: «ahorrar tokens, resultados de alta calidad»)

**Niveles de prueba** (scripts en `frontend/package.json`):

| Cuándo | Qué | Tiempo |
|---|---|---|
| Después de cada edición | `npm run check` (tsc + lint + tests Node) y **solo** la spec de la pantalla tocada en un proyecto: `npx playwright test e2e/<spec> --project=desktop` | 1–2 min |
| Al cerrar un bloque | `npm run test:changed` (specs cambiadas en desktop, mobile y staff 360) | 3–8 min |
| Cada push a `release/*` o `main` (automático) | CI `e2e-quick`: todas las specs en desktop, mobile, phone-360x640 y staff-phone-360x640 (~270 pruebas) | ~10 min |
| **Al final de la versión, antes de desplegar** (obligatorio) | CI `e2e-full`: suite completa (~717) repartida en 4 máquinas. Se lanza a mano: GitHub → Actions → CI → «Run workflow», o `gh workflow run CI --ref release/vX.Y`; luego `scripts/ci-wait.sh`. No se despliega sin este run en verde para el commit exacto que se sube; `deploy/deploy.sh` lo comprueba y se niega a desplegar si falta (solo emergencias: `AWG_SKIP_CI_CHECK=1`) | ~12 min |

**Reglas del flujo:**
1. **Quien cambia un comportamiento actualiza su prueba en el mismo encargo** y la corre. Nunca dejar pruebas viejas para el final (v3.1 acumuló 54 fallos por esto).
2. **Un archivo, un agente.** Repartir por conjuntos de archivos que no se tocan; cada agente arranca su propio servidor en un puerto propio (`PW_PORT`), así nadie espera a nadie.
3. **Modelo según la tarea:** Haiku para trabajo acotado/mecánico; Opus para auditorías visuales y pantallas complejas; Codex (si tiene créditos) para auditar código escrito por Claude o implementar lo complejo; GLM-5.3 para auditar backend. Fable solo como último recurso.
4. **Una auditoría amplia por versión** (al empezar) y **una auditoría cruzada de código** al final. No auditar después de cada cambio.
5. **Informes cortos:** cada agente entrega ≤ 250 palabras (archivos, decisiones, resultados, rutas de capturas). El PM no lee transcripciones ni logs completos: solo resúmenes y como mucho 2 capturas por área.
6. **Capturas visuales** (`a11y-visual`) se regeneran y revisan **una vez**, al final de la versión.
7. **Commit y push de respaldo** al terminar cada bloque grande (en la rama `release/vX.Y`), sin desplegar.
8. Plantilla de encargo: `docs/agent-routing.md` → «Plantilla de encargo».
9. **Después de cada push, vigilar el CI hasta su resultado:** `scripts/ci-wait.sh` en segundo plano (sale con error si el run falla o no aparece). Una lista vacía de `gh run list` es un error que se investiga, nunca «todavía no corrió». No se dice «subido» ni se cierra el turno sin informar el resultado del CI; si falla, se corrige en el mismo turno. (Dueño, 2026-11-12: el E2E falló en GitHub y nadie se enteró.) `ci-wait.sh` espera todos los runs del commit: el del PR salta `e2e`, así que un run verde solo no prueba nada; mirar que `e2e-quick` (o `e2e-full` antes de desplegar) aparezca como `success`, no `skipped`.
10. **Varios agentes a la vez, en ramas de `release/vX.Y`** (dueño, 2026-11-12):
    - Cada agente trabaja en **su propio worktree** con una rama que sale de `release/vX.Y` (por ejemplo `feat/v3.1-<tema>`). Nunca en la carpeta principal ni en la rama `release/vX.Y` directamente mientras otro agente la usa.
    - Puerto propio para Playwright: `PW_PORT=5201` (5202, …); 5199 queda para la sesión principal. Coordinar las ejecuciones según la regla 11.
    - Archivos separados: antes de empezar, el encargo dice qué archivos toca; dos agentes no editan el mismo archivo.
    - En su rama el CI corre backend + frontend (tsc, lint, Node) en cada push; la suite E2E completa **no** corre ahí: correr `npm run test:changed` local, o lanzarla en GitHub → Actions → CI → «Run workflow» eligiendo la rama.
    - Al terminar: `git merge release/vX.Y` en su rama (nunca rebase ni force-push), `npm run check`, push de su rama, `scripts/ci-wait.sh`, y solo entonces se integra en `release/vX.Y` (merge o PR hacia `release/vX.Y`). Nunca desplegar.
    - **Limpieza (dueño, 2026-11-13):** al integrar una rama, el PM borra su worktree y su rama (`git worktree remove`, `git branch -d`). Un agente que no avanza (sin informe ni cambios en su worktree tras ~45 min, o cortado por el límite de uso y no retomado) se retoma con un mensaje o se detiene; nunca quedan sesiones ni worktrees muertos.
    - Seguir el resto de §0.1 (pruebas de lo que cambia en el mismo encargo, informe ≤ 250 palabras) y leer `AGENTS.md` y este archivo al empezar.
11. **Una ejecución de Playwright por máquina a la vez** (retrospectiva v3.1). Si hay que compartir la máquina, limitar cada ejecución a `PW_WORKERS=3`.
12. **Mantener al menos 15 GB libres** antes de ejecutar Playwright. Limpiar `test-results/` al terminar de revisar la evidencia que haga falta conservar.
13. **Validar geometría solo en CI.** Las fuentes de Linux cambian los saltos de línea y los separadores huérfanos. Revisar `e2e-quick` antes de dar por verde un cambio visual.
14. **El PM escribe los casos límite** de cada encargo que cambia un flujo.
15. **El encargo indica «actualiza los selectores E2E que cambies».** Quien modifica la UI actualiza los selectores y ejecuta sus specs según la regla 1.
16. **Los fallos de Playwright se leen de la lista numerada del informe** (`  1) [proyecto] › spec:línea`), nunca con un filtro de nombres de proyecto: un `[a-zA-Z]+` dejó fuera `staff-phone-360x640` y la noche del 11 dic informé «7 fallos, todos de una prueba» cuando eran tres pruebas distintas.

## 1. Textos (copy) — lo que el dueño más corrige

- **Menos es más.** El dueño quitó repetidamente frases de relleno o de «tranquilidad»: la lista «Handbemalt · abends · Stripe», el aviso «sin reembolso» bajo el nombre (2026-11-12) y la promesa «Once your payment is confirmed, I paint your ornaments in time for your delivery day» del checkout (2026-11-12). **No añadas frases que expliquen el proceso, prometan plazos o tranquilicen** si el cliente no las necesita para decidir. Ante la duda, no la pongas y pregunta.
- **Nunca prometer lo que el sistema no garantiza** (P6 del sistema de diseño): una fecha de la API no es una reserva, volver de Stripe no es pago confirmado, una petición no es un e-mail entregado. La página de gracias solo menciona el e-mail si `confirmationEmail` es `true`.
- **Nunca repetir la misma frase en una pantalla** (incluido texto solo para lectores de pantalla que se anuncia junto).
- **Singular/plural siempre**: «Kugel/Kugeln», «Abholtag/Liefertag», «Gestalte Kugel 1 von 2» solo con 2+; con una sola Kugel no hay «Kugel 1 von 1» ni resumen de nombre.
- **Alemán por defecto**, «du/dein», Gaby en primera persona sin empalagar; inglés británico. Nunca texto inglés del servidor en una página alemana (traducir códigos con `lib/apiError.ts`).
- **Texto legal:** los textos publicados son la referencia. Los cambios pendientes de revisión del asesor se registran en `tasks/todo.md`.
- **Cada acción dice lo que hace** («Kugel Luna ändern», no «Ändern» suelto); una sola acción «… ändern» por tarjeta de revisión.
- **Sin etiquetas de estado que suenan raras** (2026-12-11): «Already agreed» / «Schon vereinbart» le pareció «rarísimo»; lo
  acordado se muestra como filas simples («Abholung», «Rest bei der Abholung»), sin título encima.
- **El botón de pago no nombra al proveedor** (2026-12-11): «Weiter zur Zahlung · 25,00 €» / «Weiter zur Anzahlung · …»,
  nunca «Mit Stripe bezahlen», y sin línea «Sicher bezahlen mit Stripe» debajo.
- **No solo se pintan mascotas** (2026-12-11): textos neutros («dein Motiv», «Fotos für die Kugel», «your ornament»);
  nunca «dein Tier», «your pet» ni «Haustier» en textos al cliente, al staff ni en títulos de la web. Los dibujos de
  gato y perro son solo ejemplos.
- **No explicar lo que la pantalla ya muestra** (dueño, 2026-12-11, sobre los huecos de New sale: «utilizas muchísimo
  texto para sobreexplicar, ya te dije que tienes que arreglar eso»): «Pickup today 17:00», no «Pickup today, Fri 18 Dec
  from 17:00» (la fecha de hoy ya está delante); «Post Tue 22», no «It leaves by Post on…». Una etiqueta se escribe en
  su forma más corta y se usa igual en la ficha, el diálogo y el aviso. Un diálogo de confirmación lleva el título con
  la pregunta y, como mucho, una línea con lo único que cambia («Post Tue 22 stays.»); nada de «No e-mail is sent…».
- **Ningún precio ni tarifa escrito a mano** (2026-12-11): precios de las bolas, recargo por nombre y Post se editan en
  Stock y cambian en todas partes; las pantallas los leen del servidor y un pedido ya creado conserva su precio.

## 1.1 Enlaces con etiquetas UTM (dueño, 2026-12-15)

Todo enlace a `artwithgab.com` que se escriba para que lo vea un cliente lleva etiquetas UTM en minúsculas, sin espacios ni datos personales. Aplica a publicaciones, bio de Instagram, anuncios, correos, QR, flyers, tarjetas y textos que se preparen para Gaby. Así Statistics → «Where web orders come from» y la herramienta MCP `get_sales_stats` muestran qué canal trajo cada venta.

- Formato: `https://artwithgab.com/buy?utm_source=<canal>&utm_medium=<tipo>&utm_campaign=<campaña>`.
- Canales fijos: `instagram` (`bio`, `story`, `reel`, `post`), `meta` (`paid`), `google` (`cpc`), `email` (`newsletter`, `clientes`), `qr` (`puesto`, `tarjeta`, `flyer`), `partner` (`veterinaria`, `peluqueria`). Campaña con año: `preventa-2027`, `navidad-2027`, `retratos-2027`.
- Sin etiquetas solo el enlace que se comparte en persona (WhatsApp, a un amigo): cuenta como «Direct».
- Nunca etiquetas en enlaces de pedidos (`/track`, `/form`, `/pay`) ni en los correos automáticos de un pedido: no son marketing.
- Antes de hacer publicidad, confirmar que la versión desplegada guarda el origen (V28 o posterior).

## 2. Espaciado y geometría

- **Solo tokens** (`--space-1…10` = 4/8/12/16/24/32/48/64/80/96). Prohibido 10, 14, 18, 20 px o tolerancias «±2 px». El centrado es exacto por construcción.
- **Ritmo de formulario:** label→hint 4 · label/hint→control 8 · control→error 8 · campo→campo 24 · grupo→grupo 32 · sección→sección 32 con divisor de 1 px centrado · título de sección→contenido 16 · tarjeta→tarjeta 16 · botones en grupo 12 · **último contenido→barra de acciones 24** (también al final de la tarjeta).
- **Un solo dueño del espacio:** el padre pone el `gap`; los hijos no tienen márgenes externos. Nunca sumar márgenes a gaps ni cancelarlos con márgenes negativos (salvo el caso documentado: filas táctiles de 44 px con `margin-block` negativo para no romper el ritmo de 32).
- **Relacionado más cerca que no relacionado** (al menos un paso de la escala). Nada pegado (botón «+ Kugel» contra una ficha).
- **Sin huecos muertos:** ningún `min-height` (columnas sticky de alto de pantalla) debe estirar una fila y dejar espacio antes de las acciones. Medir el hueco a 360/768/1280.
- **Padding simétrico** y ópticamente centrado; chips de un grupo con la misma altura.
- **Objetivos táctiles ≥ 44 px**, controles 48 px, botones grandes de staff 56 px. La «x» de quitar foto no tapa la foto: glifo pequeño en la esquina con área de 44 px que sobresale.
- **Ningún texto se sale de su tarjeta** (dueño, 2026-11-12, Statistics): toda celda de texto lleva `min-width: 0` y `overflow-wrap: anywhere`, y las pruebas comparan el ancho del texto con el de su contenedor a 320/360/390/1280 px. Nada de pistas largas dentro de tiles estrechos: van en una línea aparte o en un (?).
- **Páginas densas en móvil se filtran, no se apilan:** si una pantalla pasa de unas dos pantallas de teléfono, agrupar con un filtro segmentado (p. ej. Sales · Customers · Website) y mostrar todo junto solo desde 1024 px. Tiles de una fila con la misma altura.
- **Medir, no mirar:** `getBoundingClientRect` y estilos computados en el navegador.

## 3. Color y selección

- **Un único estilo de selección:** borde `--color-selected` (#14553a) + fondo `--color-selected-surface` (#e9f4ee). Nunca azul para seleccionar (azul = carrito/precio, `--color-cart-*`), nunca borde negro grueso, sin ✓, sin anillo extra dentro.
- **Colores de adorno:** `red`/`green`/`beige` con acabado `shiny`/`matte`; gris y blanco solo para datos antiguos. Usar el mapa compartido de colores con etiquetas antiguas.
- **Contraste** según §2.3 del sistema de diseño; texto sobre la escena del Home en blanco con sombra azul y casillas azul marino casi opacas.
- **Esquinas suaves en todo** (radios `--radius-*`), nada a 90°.
- Sin decoración sin explicación (círculos, puntos, flechas → en tarjetas seleccionables). Expandir/colapsar con chevron.

## 4. Móvil, Safari e iPhone

- **Probar todas las páginas públicas** a 320×480, 360×640, 375×553, 393×659, 412×780, 440×741, 768×1024, iPad 820×1180/1180×820 y 1280×800. CTAs completamente visibles, nada recortado, sin scroll horizontal.
- **Playwright/WebKit no emula el safe-area del iPhone** (`env(safe-area-inset-bottom)` es 0 allí, ~34 px en un iPhone real). Cualquier padding con safe-area se quita cuando el elemento no está en el borde (p. ej. barra acoplada al final de la tarjeta).
- **Barras de Safari iOS 26:** las capas fijas a pantalla completa van con z-index negativo (`WinterBackdrop` −2, `Snowfield` −1) dentro de `.shell` con `isolation: isolate`. No subir esos z-index, no pintar fondos en capas fijas que toquen el borde, no usar franjas fijas/sticky para teñir (Safari las vuelve opacas, probado y revertido). Scroll del documento, no de un contenedor.
- **Barra de acciones fija en su sitio (dueño, 2026-11-12):** nunca sticky ni flotante en ningún tamaño; va en el flujo como última fila de la tarjeta (mismo ancho, esquinas a ras) y se alcanza con scroll. No volver a medir `visualViewport` para recolocarla.
- **Nada cambia de altura encima de un campo mientras se escribe (dueño, 2026-11-12):** si un control aparece con la primera letra (p. ej. Vorne/Hinten de la vista previa) o un texto cambia de líneas (fichas «Kugel 2» → nombre), el campo baja y Safari recentra el cursor (salto). Reservar el espacio (`visibility: hidden`, alturas fijas de 2 líneas). La spec `public-mobile` «typing the back name keeps the page still» lo mide.
- **Hover solo para punteros finos** (`@media (hover: hover)`): en iPad/iPhone el hover se queda pegado tras tocar.
- **La página reconoce al teléfono que vuelve (dueño, 2026-12-06):** una clienta que cerró el formulario sin enviarlo no puede volver al puesto a escanear el QR. Home la lleva a su formulario (una vez por pestaña, para no encerrar a nadie: `lib/formReturn.ts`), el botón de seguimiento de Home abre su pedido, y Track le ofrece «Jetzt ausfüllen» si falta el formulario o «Fotos oder Angaben ändern» si ya lo envió y aún admite cambios. Tras enviar, el formulario sustituye su entrada en el historial: sin ese enlace en Track no había camino de vuelta. Tres límites que salieron de la revisión (8 dic): (1) Home solo lleva al formulario cuando **la visita empieza en Home** (dirección escrita, marcador, enlace de fuera; `location.key === 'default'`); un enlace de dentro del sitio que lleva a Home, como el logo del propio formulario, muestra Home y nunca rebota. (2) Solo cuenta **el último pedido que el teléfono abrió o envió** (`seenAt`): un enlace viejo sin enviar no se impone después de enviar uno más nuevo; es justo el caso del 6 dic (venta cancelada y rehecha). (3) Lo que responde el servidor corrige lo que el teléfono cree: Track marca como resuelto un formulario enviado desde otro dispositivo o ya cerrado (`settleFormLink`) y olvida el de un pedido cancelado.
- **Toda espera del navegador lleva límite de tiempo.** La lectura de una foto (abrirla, redibujarla, escribirla) no tenía ninguno: si el teléfono congela o descarta ese trabajo (la clienta sale del navegador justo después de elegir la foto, o la página vuelve de la caché de atrás/adelante), «Foto hinzufügen» y «Senden» quedaban muertos hasta recargar. `within` en `lib/photoPrepare.ts`: 15 s por paso y 40 s por foto, contados solo con la página visible; al vencer, la foto se suelta con «Bitte füge es noch einmal hinzu» y el resto de esa selección no se intenta. El tiempo es el del reloj, no una cuenta de ticks (un teléfono en ahorro de batería ejecuta los temporizadores varias veces más despacio y el límite se alargaba otro tanto), con un tope de 1 s por tick para que una página congelada diez minutos cueste un segundo. **Soltar una foto también detiene su trabajo** (`AbortSignal` hasta `normalizePhoto` y el `FileReader`): si siguiera dibujando por detrás mientras la clienta reintenta, habría dos fotos de cámara decodificadas a la vez y el teléfono recarga la página.
- **El toque abre el selector de fotos de forma nativa, nunca por código.** El botón llamaba a `input.click()` sobre un input oculto; hay reportes de 2026 de Safari en iPhone que no siempre lo respeta, y un toque no puede depender del estado de la página. En `PhotoTiles` el `<input type=file>` va invisible (`opacity: 0`) exactamente encima del recuadro: el toque o clic cae en el input y el navegador abre su selector. El botón visible sigue siendo el control de teclado y lector de pantalla (`tabIndex=-1` y `aria-hidden` en el input). Mientras se leen fotos el input va `disabled`. En las pruebas, lo que hay bajo el recuadro enfocado es ese input, no algo que lo tape.
- **Safari en iPhone puede dejar el selector de fotos sin abrir, y la página no puede abrirlo.** Fallo conocido de WebKit (bugs 209613, 196287 y 300806: tras interrumpir el selector, salir del navegador con él abierto o volver atrás desde «Foto aufnehmen», los toques siguientes no hacen nada, a veces ni tras recargar; se arregla cerrando Safari). No se pudo confirmar en el teléfono de la clienta del 6 dic ni reproducir: este Mac no tiene Xcode (sin simulador de iOS) y Playwright/WebKit no usa el selector nativo. **La página no muestra ningún aviso para ese caso (dueño, 2026-12-09: «ese texto sobra, no quiero que ese problema pase»):** el aviso «Die Fotos öffnen sich nicht?…» y `lib/pickerTaps.ts` se quitaron. Si pasa en el puesto, el staff lo resuelve de palabra: cerrar Safari del todo y volver a escanear; Home lleva de vuelta al formulario. Al cerrar el selector sin elegir, el foco vuelve al botón visible (el input lleva `aria-hidden`).
- `crypto.randomUUID` no existe en HTTP plano por LAN en iPhone: usar el fallback `uid()`.
- Las capturas visuales antiguas pueden pasar por error: cuando cambia la UI, borrarlas, regenerarlas y revisarlas a ojo. No subir tolerancias ni relajar reglas axe.

## 5. Estructura de la tienda y del formulario (decisiones vigentes)

- `/buy`: tres pantallas (diseño → entrega → revisión), sin subpasos en móvil; una Kugel = una página. «Weiter» lleva al primer campo que falta de la primera Kugel incompleta.
- Con 2+ Kugeln: fichas lado a lado «In deiner Bestellung»; con una sola, solo «Weitere Kugel hinzufügen». Las etiquetas reflejan lo que escribió el cliente (nombre en vez de «Kugel 1»).
- Vista previa: gato/perro ilustrado, **nunca la foto subida**; fondo teñido por el color; giro de esfera; nombre en cursiva artística. En móvil la vista previa grande no es sticky.
- Solo el nombre pagado del reverso es editable (máx. de letras editable en Stock, 5 por defecto desde 2026-11-23; nunca escribir el número fijo en código ni en copy); también es `petName`. No volver a pedir el nombre del animal por separado.
- Tarjetas de revisión compactas: un «… ändern» junto al título, atributos combinados («Rot · Glänzend»), sin repetir el nombre, fotos sin título.
- **Un solo modelo de entrada en un formulario** (2026-12-11, «hay muchos modelos distintos de input, es rarísimo»):
  lo que el staff ya puso aparece prellenado en los mismos campos (fotos en las casillas, nombre, contacto, dirección),
  nunca como bloques de resumen con «Ändern» mezclados con campos. Los datos que el cliente no edita (tamaño, color,
  acabado) van en una tarjeta informativa. Varios «Change» con estilos o posiciones distintas en una pantalla son un
  error.
- **Filas etiqueta–valor con valores largos** (2026-12-11, «se ve muy mal así»): en móvil, un valor largo (lugar, día y
  hora) va debajo de su etiqueta, a la izquierda y a todo el ancho; solo los importes cortos van a la derecha. Cada
  parte («ab 16:00», «Sa., 12. Dez.») se mantiene unida; la línea solo se corta en los « · ».
- Un atajo «Frühester Termin» + calendario, no varios atajos casi iguales.
- Restricciones explicadas una vez, junto a la decisión, con (?) (p. ej. envíos solo dentro de Austria). Ayudas (?) junto a lo que explican, nunca sueltas bajo un párrafo.
- `/form` se usa en el iPad del puesto por gente mayor: extremadamente claro; tras guardar, ir a `/track/CODE`.
- Escala de valoración: opciones de igual ancho en una fila, etiquetas de los extremos bajo 1 y 5, se bloquea tras responder.
- Datos demo con el camino feliz (sin colores agotados salvo para probar ese estado).

## 6. Seguridad — no repetir

- **Nada de secretos en commits**; `.env` solo de root en el servidor.
- **El servidor calcula precios y valida todo**; el cliente nunca decide importes ni disponibilidad.
- **Toda reserva de tiempo de pintura/stock toma `ScheduleLock`** (fila 1). Métricas usan su propia fila (2). No tomar el lock antes de autorizar (era un oráculo de existencia).
- **Endpoints públicos que envían e-mail son un relay en potencia:** pedidos web `PENDING`/`REVIEW` no aceptan escrituras públicas (409 `PAYMENT_PENDING`) ni reciben correo; correos de edición agrupados (1 por pedido/15 min); cupos de lista de espera (3/cliente/h, 30/h, 200/día) comprobados antes de buscar al suscriptor; nunca meter texto libre del cliente en saludos de correos que puede disparar un tercero.
- **Rate limits pensados para IPv6** (/64), fallos de login por cuenta+cliente (no bloquear al staff real por cuenta), presupuesto global contra enumeración en Track, limpieza periódica (no `removeIf` por petición).
- **Cuerpos acotados:** nginx 64 KiB por defecto, 64 MiB para checkout y formularios (dentro, cada foto hasta 32 MiB si viaja sin redibujar, 60 fotos como mucho) y 6 MiB para la ruta de fotos de stock; webhook comprueba cabeceras antes de leer (256 KiB); JVM con techo de heap y salida en OOM.
- **Logs sin datos personales:** de SMTP solo clase de excepción y código.
- **Tokens del formulario (regla del dueño, 2026-12-06, sustituye a «solo tras éxito»):** el teléfono de la clienta guarda el enlace de su formulario **desde que lo abre** (`noteFormOpened`, marcado `sent: false` hasta enviarlo), con la misma caducidad de 45 días, que abrir de nuevo no alarga. Quien tiene el enlace ya puede leer el formulario, así que guardarlo en ese mismo teléfono no da acceso nuevo. Lo que no cambia: el iPad del puesto (`?staff=1`) y un navegador con sesión de staff no guardan nada ni reciben redirecciones; logout **y login** de staff borran `awg-form-token:*`, y `readFormToken` no devuelve nada en un navegador con sesión de staff aunque quede un enlace de antes; un enlace cancelado, caducado o no válido se olvida (`forgetFormLink`); un formulario que ya no admite cambios no crea entrada en un teléfono que no la tenía. Cada entrada lleva `savedAt` (inicia los 45 días y no se mueve) y `seenAt` (última vez que el teléfono lo abrió o envió; solo ordena).
- URL de checkout aceptada solo si es del mismo origen o `https://checkout.stripe.com`.
- Fotos JPEG/PNG se decodifican completas antes de guardarse; truncadas se rechazan (`PHOTO_INVALID`).
- **Migraciones Flyway:** nunca editar ni reutilizar números ya aplicados en producción (V1–V17). Un cambio de entidad necesita migración nueva. Backup antes de cada despliegue. Para un campo Java `Integer` usa `INTEGER`, nunca `SMALLINT` (caída del 26 nov: Hibernate validate no arrancó). `PostgresSchemaTests` (CI) arranca contra PostgreSQL real con Flyway + validate: si falla, no se despliega.
- **Clientes viejos abiertos:** un iPad o una pestaña cargada antes del despliegue sigue enviando el JSON antiguo. Un campo nuevo en una petición debe ser opcional en el backend con un valor seguro (p. ej. tamaño ausente = Big, precio ausente = se conserva el guardado), nunca un 400 que bloquee ventas.
- Build de producción solo con `VITE_DATA_SOURCE=http`; `build:mock` nunca se despliega.
- Tras desplegar algo que toca pagos: la compra de prueba 4242 sigue pendiente (ver `docs/checklist-lanzamiento.md`).
- Al pasar valores por `ssh host comando args`, citarlos con `printf %q`: ssh une los argumentos y el shell remoto expande `$…`. Un hash bcrypt sin citar quedó guardado roto y bloqueó el login (2026-11-22, `deploy/reset-staff-password.sh`).

## 6.1 Dinero y estados: lista de control antes de pedir revisión (lección de Neon, Send link, 2026-12-10)

Neon encontró 10 defectos reales en el backend de pago online que escribió Claude, y 14 pruebas en verde no vieron
ninguno: todas probaban un paso a la vez, sin nada que ocurra **entre** dos pasos. El dueño pidió aprender por qué
pasaron. Causa de cada uno y regla que lo evita:

1. **Guardar y luego lanzar un error en la misma transacción borra lo guardado.** `start()` registraba un pago
   recién confirmado por Stripe y después lanzaba 409: el rollback deshacía el pago. Regla: un camino que rechaza
   (lanza) nunca registra antes efectos que deben quedar; si descubre que algo externo ya pasó (pago completado),
   rechaza **sin registrarlo** y deja que el webhook o el job lo registren contra el estado intacto.
2. **Bloquear solo el código nuevo no basta: hay que bloquear a todos los que escriben el mismo campo.** Los caminos
   nuevos tomaban `ScheduleLock`, pero «Mark paid», cambiar el precio y entregar escribían los mismos campos sin él, y
   `Order` no tiene `@Version`. Regla: para cada campo compartido, listar con `grep` **todos** los métodos que lo
   escriben y comprobar que todos toman el mismo lock y releen tras tomarlo (`lockSchedule()` y luego
   `findForHandover`). (Corrección: `Order` sí tiene `@jakarta.persistence.Version`; un `grep "@Version"` no lo
   encontró por el nombre completo. La versión impide sobrescribir en silencio, pero `start()` no modificaba el
   pedido, así que no lo protegía de crear un cobro con datos viejos. Buscar anotaciones por la palabra sola.)
3. **Cambiar el estado antes de llamar a algo que lo lee.** Se borraba la petición de pago y después se cerraba la
   sesión de Stripe, que comparaba contra la petición ya borrada y mandaba un pago bueno a revisión. Regla: antes de
   llamar a un método, leer qué estado consulta; reconciliar lo externo **antes** de cambiar lo local.
4. **Un estado nuevo sin recorrer todas las puertas.** «Review» dejaba el pedido pagable otra vez y cobrable en la
   entrega. Regla: al añadir un estado, hacer la tabla estado × punto de entrada (staff, cliente, webhook, job,
   entrega, pintura, correo) y decidir cada celda con una prueba.
5. **Llamadas externas antes de validar.** Stripe caducaba una sesión y luego una validación devolvía 400: la base de
   datos se deshacía, Stripe no. Regla: validar todo lo que puede fallar **antes** de la primera llamada externa.
6. **No modelar todos los estados del proveedor.** Se supuso que «complete» siempre trae dinero; con métodos
   diferidos (SEPA) llega `complete` + `unpaid` días antes del dinero. Regla: enumerar los estados reales de la API
   externa (y su documentación en el propio repo, aquí `StripeClient`) antes de escribir el `switch`.
7. **El plan prometía algo que el código no hacía** (guardar el e-mail que Stripe pide en «solo pago»). Regla: antes
   de la revisión, repasar cada promesa del plan y señalar la línea que la cumple.
8. **Usar un indicador parecido en lugar del hecho real.** «Formulario enviado» no significa «confirmación
   enviada»: salían dos confirmaciones. Y el correo, que corre después del commit, releía campos que otra petición ya
   había cambiado. Regla: guardar el hecho («confirmación enviada») en el momento en que ocurre, y que lo que corre
   después del commit use una foto tomada al publicar el evento, no el estado actual.
9. **Transiciones que terminan un estado sin terminarlo.** Bajar el precio hasta pagado o a 0 € dejaba la espera de
   pago activa. Regla: listar todas las formas de salir de un estado (pago, precio, cancelación, entrega, parar) y que
   cada una lo cierre.
10. **Una regla de negocio comprobada solo al entrar.** «Post solo paga completo» se validaba al pedir el pago, pero
    cambiar la entrega a Post después la rompía. Regla: una invariante se comprueba en **cada** mutación que puede
    romperla.

11. **(Al arreglarlo) leer fresco tras un lock sin trucos de JPA.** Probé `entityManager.clear()`, `refresh` con lock y
    `detach`: los tres rompieron pruebas (borran cambios aún no escritos de una transacción envolvente o dejan copias
    sueltas; `refresh` con lock y cascada lanza un NPE interno de Hibernate 7). Regla: resolver el token a un id con
    una consulta escalar (`findIdByFormToken`), tomar el lock y cargar el pedido **una sola vez** con
    `findForHandover`; nada cargado antes del lock.

12. **(Segunda pasada) repetí el punto 4:** añadí el estado `PROCESSING` (SEPA) y no lo pasé por la tabla de
    puertas: el staff podía cancelar o cobrar mientras el dinero venía en camino, y el job nunca lo revisaba. Regla:
    cada estado nuevo de un arreglo vuelve a pasar por la tabla del punto 4 antes de pedir la revisión.
13. **Tragarse un error externo para «no bloquear»** dejó Stripe y la base de datos en desacuerdo (una página de
    pago viva tras cancelar o cambiar el precio). Regla: si la llamada externa que mantiene la coherencia falla, la
    acción falla (502) y se reintenta; nunca se sigue como si hubiera ido bien.
14. **Un job que recorre varios elementos en una sola transacción** retiene sus locks (aquí el contador de facturas)
    al pasar al siguiente y puede bloquearse con otra petición. Regla: una transacción por elemento
    (`TransactionTemplate`), como `RetentionService`.

15. **(Tercera pasada) un estado de seguridad que bloquea a personas sin salida:** el pago SEPA «en camino»
    bloqueaba al staff hasta 10 días si el aviso de fallo se perdía (Checkout sigue `complete` aunque el banco lo
    rechace). Regla: todo bloqueo tiene una salida que el staff controla; si el dinero llega tarde, va a revisión y
    nunca se pierde. Y un estado «revisión» no debe mezclar «hay dinero que revisar» con «no llegó nada»: se
    distinguen por `paidAt`.

**Pruebas que faltaban y ahora son obligatorias en código de dinero:** «el pago llega mientras el staff hace X»
(una por cada acción del staff), «doble toque», «el webhook no llega» (job), «estado del proveedor intermedio»,
y un test por cada celda de la tabla del punto 4. **Proceso:** el autor repasa esta lista antes de pedir la revisión
cruzada; la revisión la hace otro modelo y, si dice «not safe to ship», hay segunda pasada solo sobre los arreglos.

- **Lecciones de la revisión nocturna de Gemini (2026-12-11):**
  16. Quitar un requisito al crear (dirección de Post opcional en New sale) obliga a revisar cada paso posterior que
      lo daba por hecho: la entrega a Correos, la lista de envíos y el formulario bloqueado tras empezar a pintar
      (sin camino para añadir la dirección, el pedido quedaba atascado). Toda regla que la UI ya aplica (cobrar el
      resto antes de enviar) la aplica también el servidor.
  17. Un bloqueo nuevo en un camino compartido (el panel de pago) rompe otros caminos que lo usaban por dentro: el mock
      cobraba al entregar a través del panel. Buscar todas las llamadas antes de bloquear.
  18. Un flag interno (`noEmail`) no sale en vistas públicas; la vista del staff y la pública se construyen aparte.
  19. Un bloqueo se aplica a lo que de verdad está bloqueado: por adorno, no por pedido (con dos adornos, empezar a
      pintar uno no impide subir la foto del otro), y nunca se ignora un cambio en silencio si la pantalla lo permite.
  20. Una condición sobre «filas en revisión» mira también si el pedido sigue marcado: las filas resueltas se quedan
      en la base para siempre.
- **Lecciones de la prueba con Stripe real (sandbox, 2026-12-11):**
  21. Un borrador local se borra en cuanto el servidor guarda el formulario, sea cual sea la página siguiente. El
      camino «guardar y pagar» salía a Stripe sin borrarlo; el borrador se había escrito con las fotos aún locales
      (sin ninguna guardada) y, al volver de Stripe sin pagar, tapaba las fotos del servidor: «0 von 6 Fotos».
  22. El mock no sale del sitio: todo flujo que va a otra página y vuelve (Stripe, WhatsApp) se prueba una vez contra
      el proveedor real en modo prueba antes de desplegar. 1463 pruebas en verde no vieron el punto 21. Para Stripe:
      backend local con la clave `sk_test_` del sandbox, `stripe listen --forward-to` y Playwright en un navegador
      sin sesión de staff (un navegador con `awg-staff-token` no guarda el enlace del cliente y Track no confirma).

## 7. Staff

- Inglés, formato de dinero inglés, botones grandes de 56 px, diálogos con una **X arriba a la derecha** (44 px), Escape y toque fuera para cerrar sin actuar; ya no hay botón «Not yet» (dueño, 2026-11-12: le hacía perder tiempo), sin texto repetido (fecha/subtítulo/colores junto a muestras).
- Separadores (·) nunca empiezan una línea (`StaffText`). Hover solo en dispositivos con hover.
- Lo que el staff guarda se guarda solo (autoguardado) y avisa de conflictos (`STOCK_CHANGED`, `@Version`).
- **Un flujo, dos preguntas** (Send link, 2026-12-10): los tipos de cliente (mayores, QR en el puesto, QR a casa,
  WhatsApp/Instagram) no son flujos separados; New sale pregunta *quién llena los datos* («Customer details», un solo
  lugar y un solo botón) y *cómo paga* («Here» o «Send link»). Nunca dos acciones de «llenar el formulario» en una
  pantalla ni pedir el mismo dato dos veces.
- **La dirección de Post nunca se pide en New sale:** la pone el staff en «Customer details» (clientes mayores) o el
  cliente en su formulario.
- **«No e-mail» / «No phone»:** casillas discretas solo en el formulario del staff, para clientes mayores; nunca un
  correo inventado (llegaría a un desconocido o rebotaría y dañaría el envío).
- **Dar las dos formas de elegir cuando el dueño quiere rapidez** («leave me both options»): lo automático por defecto y
  lo manual al lado con una pastilla («Suggested | Free slots»), con la elección visible siempre arriba.
- **Con un enlace de pago abierto no se registra dinero desde el panel de pago** (dueño, 2026-12-11: «si es por Stripe
  con el link no podría yo hacer record payment con cash»): el cliente podría pagar dos veces. Se cobra solo al
  entregar («Mark picked up» → Cash/Card, cobra y entrega a la vez) o tras «Stop online payment». El servidor lo
  rechaza con `ONLINE_PAYMENT_OPEN`; solo se acepta registrar dinero que ya llegó online y está en revisión.
- **No inventar restricciones de negocio:** «Post solo paga completo» le quitó al staff el depósito que el dueño sí
  quería. Una regla que quita una opción al staff la decide el dueño, no el agente.
- **Huecos de pintura por cantidad (dueño, 2026-12-11: «ya dijimos que pinta 3, por tiempo no funciona mucho»).** En
  New sale → «Free slots» un día tiene N huecos, no horas:
  - Cada hueco es una ficha en un sitio fijo; la que se toca se queda donde estaba. «Free» sin hora: la hora la da el
    servidor y solo importa para la recogida en mercado.
  - Los pedidos se reconocen **por la foto**, no por el código: ficha = foto + cómo se entrega («Pickup today 17:00»,
    «Post Tue 22») + código en pequeño. En teléfono, solo la foto; un toque muestra el resto y «Move to another slot».
  - Sin contador «2 of 4 free»: solo «Today» y «Full». Tres días al principio y «Show 3 more days»; nunca scroll infinito.
  - La ficha con detalles sale al dejar el ratón quieto ~0,6 s, no al pasar por encima.
  - Al tocar el hueco del último adorno con recogida en mercado se pregunta la hora ahí mismo: horas imposibles
    bloqueadas («not painted yet», «already past»), la sugerida marcada, un toque la fija.
  - Un adorno ya reservado se mueve **arrastrándolo** (ratón: directo; dedo: mantener pulsado, como en la Agenda) o con
    toque → «Move to another slot». Siempre pregunta antes; si se recoge ese mismo día avisa, y si no llegaría a la
    hora solo se mueve junto con una hora más tarde (nunca después del cierre). Después de su entrega: «Not possible».
  - **Nada cambia de sitio al empezar a arrastrar** (ni barras que aparecen ni botones que desaparecen): la lista
    saltaba bajo el dedo y el adorno caía en otro hueco. El desplazamiento automático solo arranca cuando el puntero
    viaja hacia el borde, y mueve el contenedor que de verdad hace scroll (la página staff no usa el de la ventana).
- **Pedido entregado = solo lo útil (dueño, 2026-11-26).** En el detalle de un pedido ya entregado (`order.handedOver`) no se muestran controles que ya no aplican: ni «Production», ni «No reference photo», ni «Adjust production status», ni el bloque «Handover» de cada adorno, ni «Cancel order» deshabilitado. Un personalizado conserva solo «View reference». **Una acción aparece una sola vez por pantalla:** «Undo handover» vive solo abajo del todo, discreto y en rojo (donde iría «Cancel order»), porque solo sirve para corregir errores. El panel Pickup no se repite: el resumen de arriba ya dice «Picked up» con mercado, día y hora. No hay desplegable «Order info» (el canal va en «Sold at», con «Web shop» para la web; la forma de pago en la cabecera de Payment, «Paid · Cash»), el resumen tiene una celda «Sold at» separada por línea con «Change» a la derecha (sin panel abajo), igual que la celda del total para cambiar el precio, las tarjetas no dejan huecos vacíos, «Customer form» desaparece al entregar y «Correct payment» es un botón, no un desplegable.

## 8. Registro de correcciones nuevas

Añadir aquí, con fecha, cada corrección nueva del dueño hasta integrarla en la sección de arriba.

- 2026-12-11 (dueño, código del pedido en Track): **una acción pequeña junto a un dato es un icono discreto, no un
  botón con borde.** «Code kopieren» era un botón secundario grande al lado del código y parecía una acción principal;
  ahora es un icono de copiar sin borde con área táctil de 44 px, que conserva su nombre (`aria-label` y `title`). El
  anillo de foco de un icono pegado a un texto necesita su hueco (8 px aquí; con 0 el anillo tapaba el último carácter).
- 2026-12-11 (dueño, pie público): **el pie son dos líneas centradas en cualquier ancho**: la nota arriba y debajo una
  sola línea con Impressum, AGB, Datenschutz e Instagram. Antes, en escritorio, todo iba en una fila. **Un cambio de
  altura en el pie se paga en Home**: las reservas de `HomePage.module.css` cuentan el pie, así que se vuelve a medir
  Home en una rejilla de tamaños (también apaisado bajo y 560–719 px) comparando el scroll de antes y de después.
- 2026-12-11 (dueño, acciones al final de Track en escritorio, «horrible»: tres acciones en una columna de 384 px y
  cada etiqueta partida en dos líneas): **ninguna etiqueta de acción se parte en mitad de su frase.** Una fila de
  acciones lleva `white-space: nowrap` en cada acción y `flex-wrap`, así salta por acciones enteras; al añadir una
  acción a una fila existente se mide la fila con la etiqueta más larga en DE y EN. En Track: botón en la primera línea
  y los dos enlaces discretos juntos en la segunda. La prueba `form-return` cuenta las líneas de cada acción.
- 2026-12-10/11 (Send link, revisión del prototipo con el dueño; reglas integradas en §1, §5 y §7): además, **un
  prototipo para el dueño empieza donde empieza el flujo real** («desde los ítems») y se parece a la app real; sus
  datos de ejemplo ejercitan la función (la primera versión de «Free slots» no tenía ningún hueco libre que tocar); se
  prueba con clics reales, también saliendo de una pantalla sin pulsar Guardar (así se perdía lo escrito y el enlace
  seguía diciendo «Form, then payment» con todo lleno) y cambiando de ficha u opción (un script que toca el elemento
  equivocado no prueba nada). Las listas de fechas van en orden y cada hora con su día. Ninguna frase explicativa bajo
  un título («Everything is optional. It saves as you type…»).
- 2026-12-11 (dueño, paso 2 de New sale: «Choose the pickup hour no tiene sentido estar abajo, parece una opción del
  producto, no una decisión técnica»): **la pantalla sigue el orden real del trabajo.** En el puesto se elige primero el
  hueco de pintura (Free slots) y de ahí sale cuándo está listo y cuándo se recoge o se envía; la recogida va después y
  solo ofrece lo posible. Un dato que depende de otra decisión nunca va abajo como si fuera una opción más del
  producto. Y la primera pregunta del paso 3 es cómo paga el cliente; los datos del cliente van debajo.

- 2026-11-12 (v3.1): Statistics en móvil: texto que se salía de los tiles y página demasiado larga → filtro por secciones y resumen compacto (§2).
- 2026-11-12 (v3.1): diálogos de staff se cierran con X, Escape o toque fuera; «Not yet» eliminado.
- 2026-11-12 (v3.1): quitar del checkout la promesa de plazo de pintura tras el pago (EN y DE). Regla general en §1.
- 2026-11-12 (v3.1): el CI falló tras un push (runner Ubuntu 26.04) y no se detectó porque `gh run list` vacío se tomó como «no empezó». Regla 9 de §0.1 y `scripts/ci-wait.sh`.
- 2026-11-18 (dueño): **Gabriella (colaboradora) trabaja en subramas y entrega por pull request hacia `release/v3.1`.** Cuando haya cambios suyos, el agente no mezcla nada por su cuenta: revisa el PR (diff, CI, reglas de este archivo), resume los hallazgos al dueño y **le pregunta antes de mezclar**.
- 2026-11-20 (dueño): en New sale, distinguir Custom y Finished con iconos y acentos consistentes. Poner «‹ Back» antes del título y pedir confirmación antes de descartar el borrador.
- 2026-11-20 (dueño): pintura y recogida de una misma Kugel en el mismo día requieren que Gaby esté en ese puesto. New sale desde el otro puesto empieza el plan al día siguiente. La tienda usa el inicio de entregas también para recogidas. En una venta vacía solo se muestran las dos opciones con iconos y un mínimo de 120 px de alto en iPad.
- 2026-11-20 (dueño): New sale muestra el progreso numerado y marca los pasos completados con ✓ cuando hay piezas en el borrador. Sales usa el buscador de cabecera y muestra el puesto de venta registrado, o «Web shop».
- 2026-11-20 (dueño): Ready libera el resto de la sesión en la fecha de pintura, con fin redondeado hacia arriba a 15 minutos. Si se termina antes del inicio, quedan registrados los 15 minutos previos al fin redondeado. Al volver a To paint se conserva ese horario.
- 2026-11-20 (dueño): el calendario de Agenda y sus entregas usan tarjetas neutras con etiquetas de estado y nombre de cliente. La línea de hora actual queda encima y deja pasar los toques. Los marcadores de sesiones Ready futuras dejan libre la cuadrícula. Mostrar el puesto automático efectivo en el engranaje y usar el mismo resumen de reservas activas en la vista normal, la tarjeta de Gaby y el engranaje.
- 2026-11-26 (dueño): un pedido no personalizado y entregado mostraba «Undo handover» dos veces (panel Pickup y cada adorno) y «Production · No reference photo». Vista de pedido entregado simplificada (§7).
- 2026-11-27 (dueño): pedido personalizado en curso: recogida común solo en el resumen, sin «Ready for pickup.» repetido, sin «Waiting for reference photos» en una pieza Ready, estado de producción como tres botones.
- 2026-11-26 (dueño): «errores de UI simples y frecuentes» al revisar el detalle de pedido (duplicados, huecos, datos apilados sin línea, desplegables innecesarios). Lista de revisión de UI en AGENTS.md («Lista de revisión de UI»): pasarla sobre cada captura antes de enseñarla.
- 2026-11-29 (dueño, incidente real): una venta con pedido ya creado nunca se abandona en silencio. Salir de ella (‹ Back o «New sale» de la barra) pregunta qué hacer y dice que el pedido y su QR siguen vivos; cambiar piezas o fecha cancela el pedido y crea otro con QR nuevo. Caso límite obligatorio en cualquier cambio de New sale: «creo el pedido, el cliente pide otra cosa, lo rehago».
- 2026-11-29 (dueño: «no borres el que tiene la foto»): nunca cancelar ni borrar en producción un pedido con datos del cliente (formulario, foto, pago) sin su orden explícita para ese pedido. Se propone y se espera.
- 2026-11-29: una regla que bloquea por «recogida el mismo día» solo cuenta piezas por pintar. Entregadas y terminadas no bloquean nada. Al escribir una validación sobre pedidos, probarla con un pedido entregado antes de tiempo y con uno terminado.
- 2026-11-29: toda línea de precio que ve el cliente (formulario QR, Track, correo) debe sumar el total: con descuento del puesto lleva la línea «Rabatt».
- 2026-11-29: nada de datos de clientes (nombre, teléfono, correo) en el repositorio: en documentos, pruebas y mensajes de commit se usa solo el código del pedido.
- 2026-11-29 (dueño): **una recogida ya acordada no depende de dónde esté Gaby.** Los adornos se llevan de un puesto a otro por la noche o por la mañana antes de abrir, así que cambiar «Gaby paints at» nunca bloquea por recogidas existentes ni las mueve. La regla «pintar y recoger el mismo día solo donde pinta Gaby» vale solo al prometer algo nuevo (venta nueva o llevar una sesión a otro día).
- 2026-11-29 (dueño): **«Paint sessions» muestra solo lo que falta por pintar.** Una pieza pintada o entregada sale del calendario (sin tarjeta ni marcador), aunque se terminara antes de su hora; su entrega se ve en «Pickups and deliveries» del día y del mercado donde se entrega.
- 2026-11-29 (dueño): **una pantalla de trabajo no se recarga sola.** La foto de referencia al pintar se recargaba y perdía el zoom con cada refresco de datos (cada minuto, al volver a la app). Un efecto que carga una imagen o reinicia una vista depende del id o la URL, nunca del objeto que llega en cada respuesta; y un refresco de fondo que falla no sustituye lo que ya se ve por un error.
- 2026-11-29 (incidente real, formulario QR): **una validación de fotos se prueba con fotos de teléfonos reales.** El decodificador del JDK avisa por bytes de relleno que las cámaras escriben y el servidor trataba cualquier aviso como foto rota; la clienta volvía al paso 1 sin poder enviar. Rechazar solo lo que de verdad pierde datos, y mandar desde el cliente una copia redibujada (JPEG, 2400 px).
- 2026-11-29 (dueño: «son mayores, tiene que ser claro»): **un envío que falla se ve sin buscarlo.** El mensaje recibe el foco (y con él el scroll) junto a donde está la persona; nunca queda solo arriba de la página, fuera de pantalla.
- 2026-11-29 (Gaby en el puesto): **lo que Gaby coloca a mano manda sobre los márgenes del plan automático.** A mano una sesión puede terminar a la hora de recogida y un adorno de Post puede pintarse el día en que sale; los márgenes (15 min, un día antes) son solo para lo que la app promete sola.
- 2026-11-29 (dueño): el staff puede cambiar el día de entrega de un producto y llevar una sesión a otro día sin cancelar el pedido.
- 2026-11-29 (dueño): **un botón que mueve el trabajo de otro cliente nunca actúa al primer toque.** «Make room» en una tarjeta de Agenda se tocaba sin querer y movía la sesión; ahora propone y espera la confirmación. Regla general: acción automática sobre una reserva existente = vista previa + confirmar.
- 2026-11-29 (dueño): la regla de «mismo día solo donde pinta Gaby» es solo para **hoy**; para otro día se pinta donde esté y se lleva al puesto antes de abrir.
- 2026-11-29 (dueño): el staff tiene su propia nota por adorno. **Nunca reutilizar para el cliente un DTO de staff**: un campo interno nuevo se filtraría al formulario público (pasó con `staffNote`; se separó `customerItem`).
- 2026-11-29 (Gaby): **la acción principal de una tarjeta se ve; no se esconde tras un gesto.** Mover una sesión a otro día o cambiarle la duración existía a medias (arrastrar, o un botón solo visible con teclado). Ahora hay un botón «Move» visible que abre un único diálogo con día, inicio y fin.
- 2026-11-29 (Gaby): **sin margen de manipulación entre pintar y entregar.** La pintura puede terminar a la hora exacta de recogida, en ventas nuevas y al mover. No reintroducir colchones de tiempo que el puesto no pidió.
- 2026-12-01 (dueño: «solo me da opción de cambiarlo de hora, no de día»): **un límite que depende de otro dato no esconde la opción: se pregunta.** «Move» ocultaba los días posteriores a la entrega, así que un adorno con Post o recogida hoy no podía cambiar de día y nadie sabía por qué. Ahora ofrece todos los días desde hoy; si el día elegido queda después de la entrega, lo dice y pregunta («Change the Post day?») con el botón que la cambia ahí mismo, y vuelve al movimiento.
- 2026-12-01 (dueño: «debe marcarme en rojo los que no se han hecho»): **lo que no se hizo se ve sin buscarlo.** Una sesión cuya hora pasó y sigue sin pintar va en rojo, su día lleva un punto rojo en la franja de días y un aviso arriba de Agenda lleva a cada día. Antes quedaba en un día pasado que nadie abría (el 1 dic había 7 adornos así con Post ese mismo día). Regla en `lib/agendaOverdue.ts`: cualquier sesión sin terminar de un día pasado; hoy, solo la que no se empezó y ya pasó su hora.
- 2026-12-01 (dueño: «que no esté molestando al cliente con mensajes de se ha cambiado, se ha vuelto a cambiar»): **reorganizar el trabajo interno no notifica al cliente.** Mover una sesión o cambiar el día o el modo de entrega no envía correo; Track muestra el dato nuevo. El diálogo lo dice («No e-mail is sent; Track shows the new day.») porque es justo la duda del staff al cambiar. No añadir avisos al cliente a cambios que pueden repetirse.
- 2026-12-01 (dueño, pedido con recogida en un mercado ya terminado): **un mercado que cierra no deja pedidos atrapados.** Una recogida pendiente puede pasar a Post y un adorno de Post a recogida, desde «Change pickup»/«Change Post day». A mano, el día de Post es cualquier día hábil (el dueño lleva el paquete), no solo los días de recogida de Correos; el plan automático sigue usando esos días.
- 2026-12-01 (dueño): **lo que el staff hace en la app, también por el conector.** Mover una sesión y cambiar una entrega existen como herramientas MCP con vista previa y `confirm=true`.
- 2026-12-01 (dueño: «no sabían que ya todo estaba preseleccionado, solo era llenar los otros datos»): **un formulario dice primero qué falta, y lo ya decidido se ve cerrado.** Lo elegido en el puesto va en una línea con su etiqueta («Schon gewählt»), nunca como etiqueta y valor que parecen campos ni junto a una vista previa de configurador. El primer campo que hay que llenar cabe en la primera pantalla del teléfono.
- 2026-12-01 (formularios «enviados» que no llegaron): **el primer botón grande de un formulario del cliente envía.** «Weiter» llevaba a una revisión con un ✓ arriba y el envío real quedaba fuera de pantalla; la gente cerraba ahí. Un paso de revisión solo se justifica cuando hay algo que decidir en él (pagar, en `/buy`).
- 2026-12-01 (dueño: «el círculo sin seleccionar parece un botón», y después «esa sangría es horrible, no la uses»): **una marca de estado no puede parecer un control ni costar ancho.** Mientras falta no se marca nada; al completarse aparece un ✓ verde al final de la línea del título. Un anillo vacío se lee como casilla para tocar y una columna de marcas a la izquierda roba el ancho que un teléfono necesita. **En móvil no se sangra el contenido de un formulario** ni se mete en un recuadro dentro de otro; el único recuadro es el de lo ya decidido.
- 2026-12-01 (dueño: «eso es solo para los clientes que escanean»): **el texto de una página se escribe para quien de verdad llega a ella.** El formulario QR lo abre alguien que acaba de comprar en el puesto: título de dos palabras y una frase con lo que falta, sin explicar lo que ya sabe.
- 2026-12-01 (dueño, aviso de fotos: «es mucho en mobile»): **un aviso en móvil es una frase que dice qué hacer.** Cuatro líneas dentro de un formulario son demasiado; la causa sobra si la acción es clara.
- 2026-12-01 (error mío): **antes de enseñar una vista previa, comprobar qué carpeta sirve.** `preview_start` con `frontend` arranca la carpeta principal, que está en una rama vieja; el dueño vio primero una versión antigua. Usar la configuración que sirve el worktree (`frontend-proto`) y confirmar con `lsof -p <pid> -d cwd`.
- 2026-12-01 (dueño: «eso suena muy seco, debe ser más amigable»): **corto no es seco.** El texto de arriba de un formulario del cliente da las gracias y dice para qué son los datos, en la voz de Gaby («Danke für deine Bestellung! Damit ich dein Tier malen kann…»). El título nombra lo que la persona reconoce («Deine Bestellung»), no una pieza interna («Deine Kugel» le sonó raro).
- 2026-12-01 (dueño): **ejemplos dentro de los campos, sobre todo en la nota.** Cada campo vacío muestra un ejemplo («z. B. …») en gris; la etiqueta sigue siendo la etiqueta. La nota opcional va al final, abierta y con un ejemplo de qué escribir.
- 2026-12-01 (dueño: «ese límite es estúpido, ellos no saben cuánto pesan sus fotos»): **nunca un límite técnico en una ayuda.** Ni megas ni formatos: el cliente no puede comprobarlos. Si algo falla, el error dice qué hacer («elige otra»). Tampoco se repite en la ayuda lo que el contador de abajo ya dice, ni se avisa por adelantado de algo que quizá no pase («las fotos se pierden al recargar»).
- 2026-12-01 (dueño: «no me gustan los checks verdes; que el check quede dentro y no cambie el tamaño»): **el estado correcto de un campo se muestra en el propio campo.** Borde y fondo verdes, sin mover ni agrandar nada. Nada de marcas junto a los títulos. **Actualizado 2026-12-11
  (dueño: «quita el check verde, la gente lo estaba clicando y los confundía; con el cambio de color es suficiente»):
  ningún ✓ dentro del campo, ni en el formulario QR ni en la tienda; solo el color.**
- 2026-12-01 (dueño: «debe ser bien accesible para gente mayor»): **el formulario QR se lee un paso más grande** (texto 18 px, ayudas 16 px, fotos 104 px) y el botón de añadir foto es un cuadrado como una foto, con su texto. Se hace cambiando los tokens dentro del formulario, no tocando cada componente.
- 2026-12-01 (dueño: «la separación con la línea debería ser mayor»): **32 px a cada lado de una línea separadora.** 24 px se ven apretados con el texto más grande.
- 2026-12-01 (proceso, error mío): **las pruebas de pantalla se escriben cuando el dueño deja de cambiar el diseño.** Delegué la reescritura de las pruebas mientras él seguía corrigiendo la vista previa: cuatro mensajes de alcance al agente y pruebas rehechas dos veces. Primero se cierra el diseño con él en la vista previa (son minutos por ronda), después se prueban una vez.
- 2026-12-02 (CI, primera corrida roja del PR #30): **con texto al 200 %, una palabra larga ensancha toda la columna.** El título «Deine Bestellung» medía más que un teléfono de 360 px con las fuentes del CI y empujaba el formulario entero fuera de la pantalla. Los hijos directos de la columna llevan `min-width: 0` y un título puede partirse (`overflow-wrap: break-word; hyphens: auto`). Las fuentes del Mac son más estrechas: esta prueba solo falla en CI, así que un cambio de título o de tamaño de texto se da por bueno con la corrida completa, no en local.
- 2026-12-02 (error mío, segunda corrida roja): **una prueba nueva comprueba lo que cambió, no la página entera.** Añadí a la prueba del formulario un control de desbordamiento de toda la página a 320 px; falló por la cabecera y el pie, que ya se desbordaban antes de este cambio, y costó otra corrida completa. Un defecto ajeno que aparece así se apunta en `tasks/todo.md`; no se mete en la prueba del cambio.
- 2026-12-02 (despliegue): **las imágenes salen del commit probado, sin archivos locales.** `frontend/` entra entero en la imagen (`COPY . .`): un archivo sin rastrear que git ignora también entra. Antes de `deploy/deploy.sh`, mirar `git status --short --ignored -- frontend awg-tracking` y apartar lo que no sea `node_modules`, `target`, `data` o `test-results`.
- 2026-12-01 (proceso): **el dueño quiere ver los cambios en su teléfono.** Su teléfono rechaza HTTP y un certificado propio le da «no es privado»; hace falta un enlace HTTPS de verdad (túnel) o desplegar. Tenerlo resuelto antes de pedirle que mire.
- 2026-12-05 (incidente real, dueño: «eso nunca jamás puede pasar»): **un archivo no se rechaza por algo que el propio formulario va a arreglar.** Una clienta mandó desde su iPhone el screenshot de su foto y el formulario respondió «too large»: el control de 10 MB miraba el archivo original *antes* de redibujarlo como JPEG pequeño, y un screenshot de una foto es un PNG de 16 bits de 12 a 17 MB (`IMG_7979.PNG`, el del incidente: 12,5 MB). Ahora primero se redibuja siempre (2400 px, 1 MB como mucho) y el peso o el formato del original solo cuentan si el navegador no puede abrirlo (tope 32 MB). Una validación va después de la transformación que la vuelve innecesaria, nunca antes.
- 2026-12-05 (por qué no se vio antes): **una prueba de fotos usa un archivo con el peso de uno real.** La prueba del 29 nov redibujaba un PNG plano de 4000 × 3000, que pesa unos KB; la única prueba con más de 10 MB era la que *exigía* el rechazo. `screenshotPng()` en `e2e/helpers.ts` genera un PNG como el de un iPhone (16 bits, más de 10 MB) y `PW_REAL_PHOTO=/ruta/al/archivo` prueba un archivo real en WebKit sin subirlo al repositorio. El WebKit de Playwright no estaba instalado en el Mac (`npx playwright install webkit`): las pruebas de teléfono solo corrían en CI.
- 2026-12-05: **las fotos se leen de una en una.** Varias fotos de cámara decodificadas a la vez pueden agotar la memoria del teléfono; el navegador recarga la página y se pierde lo escrito (`readPhotos`).
- 2026-12-05: **un envío rechazado por tamaño dice qué hacer.** Un 413 del proxy llega sin JSON y salía como «inténtalo de nuevo», que falla siempre igual. Ahora lleva código (`TOO_LARGE`, `PHOTO_TOO_LARGE`, `TOO_MANY_PHOTOS`) y el texto dice qué quitar. Ningún texto de fotos nombra megas ni formatos, tampoco en `/buy`.
- 2026-12-05 (revisión de Gemini): **MockMvc no pasa por Tomcat: los límites del contenedor se prueban con el servidor real.** Tomcat rechaza por su cuenta más de 50 partes por petición y una cabecera de parte de más de 512 bytes (un nombre de archivo largo con tildes), y Spring lo devuelve como 413 «Photos are too large»: el mismo mensaje del incidente por dos causas que no tienen que ver con el peso. Ninguna prueba con MockMvc lo ve, porque MockMvc arma la petición multipart sin Tomcat. Regla: cada límite de subida tiene una prueba en `MultipartLimitsServerTests` (puerto real, petición HTTP armada a mano) y esa prueba se comprueba en rojo con los valores viejos (`SERVER_TOMCAT_MAX_PART_COUNT=50 SERVER_TOMCAT_MAX_PART_HEADER_SIZE=512B SPRING_SERVLET_MULTIPART_MAX_FILE_SIZE=10MB ./mvnw test -Dtest=MultipartLimitsServerTests`). Los límites del contenedor van siempre por encima de los de la aplicación, para que responda ella con su código y su campo.
- 2026-12-05 (revisión de Gemini): **un error de foto nombra su adorno.** El servidor respondía `photos` a secas y los dos formularios lo ponían siempre en el primer adorno; con seis adornos la clienta veía el error en la foto equivocada. Ahora el campo es `items[n].photos`. En `/buy`, con las seis fotos puestas ya no hay botón de añadir: el foco cae en el bloque de fotos.
- 2026-12-05 (revisión de Gemini): **mientras se lee una foto, el botón del paso espera.** En `/buy` «Weiter» seguía activo y respondía «Füge mindestens ein Foto hinzu» por la foto que se estaba leyendo. Ahora dice «Fotos werden gelesen…» y se reactiva solo, igual que en el formulario QR.
- 2026-12-05 (dueño: «ya no pago Codex, usa Gemini»): **Codex no se lanza.** La revisión cruzada del código de Claude la hace Gemini con `agy` (Neon high, modo por defecto, diff pegado en el prompt, «never edit»). `docs/agent-routing.md` lo recoge.
- 2026-12-05 (E2E): **una prueba que arma y redibuja una foto de 20 MB lleva `test.slow()`.** En caliente tarda 5–8 s; varias a la vez con el servidor recién arrancado tardaron 24–33 s y cruzaron los 30 s. No era un fallo del producto.
- 2026-12-05 (CI): **una prueba con fechas fijas de la temporada fija también su reloj.** `tests/mock-sales-and-painting.test.mjs` abría solo el 3 dic para pintar y empezó a fallar ese día: el siguiente push a `main` habría dado rojo y bloqueado cualquier despliegue. Se fija con `t.mock.timers.enable({ apis: ['Date'], now })`.
- 2026-12-05 (dueño: «debe ser súper UX, fácil de entender»): **un número en pantalla es el mismo que la pantalla lista al tocarlo.** El primer contador de la caja en los días de la Agenda contaba lo que faltaba por entregar (6) y la Agenda de ese día decía «7 pickups ↓»: dos números para lo mismo. Ahora el pincel cuenta las sesiones del tablero y la caja las tarjetas de «Pickups and deliveries», hechas o no. Antes de enseñar un contador, abrir la pantalla a la que lleva y contar.
- 2026-12-05 (UI staff): **una etiqueta de estado va en la línea del título, no en una columna propia.** En «Left to paint» la etiqueta ocupaba una columna a la derecha de toda la fila y en un teléfono dejaba 150 px para el texto: tres líneas partidas por dato. Con la etiqueta en la línea del título, las demás líneas usan todo el ancho.
- 2026-12-05 (E2E): **las capturas de revisión se escriben solo con `PW_SHOTS=1`.** Varios specs antiguos reescriben sus PNG en cada corrida y ensucian `git status`; restaurarlos (`git checkout -- tasks/audit-results/...`) antes de hacer commit.
- 2026-12-05 (conector MCP): **el conector no adivina dónde está el dueño.** «I'm at» se guarda en cada dispositivo y el servidor no lo conoce. Una herramienta que necesita el puesto lo toma solo si hay uno abierto ese día; con dos, responde cuáles son y no guarda nada.
- 2026-12-05 (conector MCP): **una foto del chat no llega al conector.** Los argumentos de una herramienta son texto escrito por el modelo. Para algo que necesita un archivo, la herramienta devuelve el enlace a la pantalla del staff donde se sube (`stockUrl`), y se dice así al dueño en vez de prometer la subida.
- 2026-12-06 (CI): **una prueba E2E que crea un pedido con los datos demo fija su reloj dentro de la temporada.** Los mercados demo terminan el 6 dic: `track.spec.ts` usaba la fecha real y a medianoche del 6 dic dejó de encontrar día de recogida (`marketDayId` de `undefined`), con el CI en rojo sin que cambiara el producto. Lleva `page.clock.setFixedTime` como `helpers.open`. Antes de dar por buena una suite se corre una vez con una fecha posterior simulada (un `Date` desplazado solo en local, nunca en un commit): con el 9 dic pasan las 1251 pruebas.
- 2026-12-06 (prueba en copia de producción): **una miniatura lleva caja fija, y se prueba con una foto vertical.** En «Left to paint» la foto usaba `height: 100%` dentro de una rejilla con fila automática: con una captura de teléfono (1107 × 2400) medía 139 px en una caja de 64 y tapaba la fila siguiente. Las fotos demo son cuadradas y ninguna prueba lo vio; apareció al enviar una captura real por el formulario de una copia local de producción. Ahora la imagen mide `--space-8` fijo y hay prueba con foto vertical y apaisada.
- 2026-12-06 (proceso): **antes de desplegar algo que toca fotos o una consulta nueva, se prueba en una copia local de producción.** Las mismas imágenes Docker del commit, PostgreSQL 17 y nginx en `127.0.0.1` (sin `docker compose` en el Mac: tres `docker run` en una red propia), un pedido creado por la API y el formulario QR enviado en WebKit como iPhone con capturas de 18 MB. H2 y el mock no ven ni las fotos reales ni PostgreSQL. Está guardado en `scripts/prodcopy/`: `up.sh <tag>`, `node scripts/prodcopy/check.mjs`, `down.sh`.
- 2026-12-06 (revisión de Gemini Argon): **el envío nunca pesa más que el límite más pequeño del camino.** El orden real es Cloudflare 100 MB → Caddy del servidor **60 MB** (`request_body max_size`, fuera del repositorio) → nginx 64 MB → Tomcat 64 MB. Una foto redibujada pesa como mucho 0,9 MB (60 fotos = 54 MB); solo las que el navegador no puede redibujar viajan tal cual, y dos de 30 MB pasaban los 60 MB: el proxy cortaba la subida y la clienta veía «comprueba tu conexión» sin salida. Ahora `fitSend` rechaza al añadirla, junto a su adorno, la foto que ya no cabe en el envío (`SEND_MAX_BYTES`, 56 MB).
- 2026-12-06 (revisión de Gemini Argon): **el nombre de archivo se recorta antes de enviarlo.** El servidor rechaza el formulario entero si un nombre pasa de 200 caracteres y la clienta solo veía «Bitte überprüfe diese Angabe» en las fotos, sin poder renombrar nada. `jpegName` y `shortName` dejan 120 caracteres (los que guarda el servidor), contados por carácter para no partir un emoji.
- 2026-12-06 (revisión de Gemini Argon): **las fotos se leen de una en una en toda la página, y un bloque que se vuelve a montar sigue diciendo que lee.** `readPhotos` pasaba de una en una dentro de un adorno, pero dos adornos podían decodificar a la vez (memoria del teléfono). En `/buy` solo se ve un adorno: al volver a uno que seguía leyendo, su bloque nacía sin estado, el «+» parecía libre y la foto elegida se descartaba sin aviso. La cola es global y la página pasa `busy` al bloque.
- 2026-12-06 (dueño, en el puesto): **«necesito que si vuelve a ese link sepa que es el usuario, no lo saque al menú, porque no podría volver al puesto».** Una clienta con iPhone salió del formulario, volvió, escaneó de nuevo y el botón de fotos no respondía; el pedido se canceló y se rehízo. Reglas nuevas en §4 (la página reconoce al teléfono, toda espera lleva límite, selector de Safari) y §6 (el enlace se guarda al abrir). La causa exacta en su teléfono no se pudo confirmar: decirlo así, sin inventar una.
- 2026-12-08 (revisión de Gemini 4 Neon, veredicto «not safe to ship» sobre la primera versión): **una regla de «volver a donde estabas» se prueba con el caso real que la motivó y con sus vecinos.** La primera versión llevaba a Home de vuelta al formulario del pedido *cancelado* del 6 dic aunque el nuevo ya estuviera enviado, rebotaba al tocar el logo desde el formulario y redirigía sin fin si el navegador dejaba leer pero no escribir `sessionStorage`. Antes de dar por buena una redirección automática: quién llega (visita nueva o enlace interno), qué pasa si el dato guardado ya no es verdad en el servidor, y qué pasa si el almacenamiento falla a medias. Y **un límite de tiempo que no detiene el trabajo solo esconde el problema**: al vencer hay que abortar de verdad.
- 2026-12-08 (prueba E2E, fallo propio): **lo que el teléfono guarda solo se borra con la palabra propia del servidor.** Al añadir «Track olvida un enlace muerto» se olvidaba con cualquier 404, también el de un proxy a medio despliegue o un entorno que no conoce el enlace; borrar no tiene vuelta atrás y ese mismo enlace es el que da a la clienta sus datos de entrega en Track. `formLinkGone` (`lib/formLinkEnd.ts`) exige el código de la aplicación (`FORM_CANCELLED`, `FORM_EXPIRED`, `NOT_FOUND`); un 404 sin cuerpo enseña «no válido» pero no borra nada, y Track solo olvida con cancelado o caducado.
- 2026-12-09 (dueño, sobre las capturas de Track): **una frase no va dentro de un botón.** El bloque de contacto tenía «Fragen? Schreib uns auf Instagram» dentro de una fila y «Oder schreib an artwithgab@gmail.com» dentro de otra: ni título ni botón («eso no es buen UX ni buen UI»). Ahora: un título («Fragen? Schreib uns.») y debajo dos botones del mismo tamaño cuyo texto es solo el destino: «Instagram», con los colores de Instagram y texto blanco, y la dirección de correo, con borde. Regla general: la pregunta o el contexto es un título; el botón nombra a dónde lleva en una o dos palabras; un botón de una marca conocida lleva el color de esa marca para que se reconozca de un vistazo.
- 2026-12-09 (dueño): **no se añade un texto de ayuda para un fallo que la página no puede arreglar y que no debería pasar.** Pidió quitar el aviso «Die Fotos öffnen sich nicht? Schließe den Browser ganz…» bajo las fotos. Antes de proponer un aviso para un caso raro, preguntar; por defecto, no ponerlo.
- 2026-12-09 (dueño: «debiste pedirme eso antes de irme, me fui y no dijiste nada», «tú sabes que siempre me pide la región»): **lo que solo el dueño puede hacer se pide mientras está delante.** Dio la orden de desplegar y se fue; solo entonces se vio que el SSH al servidor no entraba (el Mac salía por otra IP) y que la sesión de AWS había caducado, y el despliegue esperó tres horas. Antes de preguntar «¿despliego?»: probar el SSH y `aws sts get-caller-identity --region eu-north-1`; si algo falla, decirlo en ese mismo mensaje con el comando completo, `aws login --region eu-north-1`, nunca `aws login` a secas.
- 2026-12-09 (revisión de Gemini 4 Neon sobre «Free slots», dos pasadas: 10 hallazgos reales en la primera y 6 nuevos en la segunda, causados por los propios arreglos): **reglas para pantallas de staff que cambian datos de otros:**
  1. **Una serie de escrituras que puede fallar a medias** (mover sesiones y después guardar las horas) nunca deja un botón «reintentar» que repita la serie entera: lo hecho se volvería a hacer. Si algo ya se guardó, se cierra el diálogo, se vuelven a leer los datos y el aviso dice qué se hizo y qué falta.
  2. **Una acción a la vez en toda la pantalla**, no por fila: si una acción puede tocar otra fila (mover una sesión a otro día), todos los controles quedan bloqueados hasta que llegan los datos nuevos.
  3. **Hoy es un día a medias:** cualquier cálculo de huecos o cambio de horas de hoy usa el reloj. No se mueve el inicio al pasado, no se reabre en una hora ya pasada, y de una sesión en curso solo cuenta lo que le falta.
  4. **Un diálogo abierto desde una lista sigue al elemento vivo por su id**, no una copia. Se cierra para siempre si el elemento desaparece. Una respuesta del servidor (vista previa) vale solo para lo que la produjo: la elección, la duración y la hora de entrega de la sesión, y el día destino tal como se leyó; cualquier cambio vuelve a preguntar. Elegir otra vez el mismo día también vuelve a preguntar. Al confirmar se comprueba de nuevo, y si algo cambió se pide repetir.
  5. **Si una lectura falla después de un cambio, no se dejan en pantalla los datos de antes** para actuar sobre ellos: se vacía y se vuelve a leer.
  6. **Dos números independientes salen de dos lecturas:** que falle una no borra el otro («Left to paint» no depende de los días de pintura).
  7. **Un aviso hablado (`role=status`) queda montado siempre** y cambia de texto. Vacío, sale de la rejilla con `position: absolute`: un margen negativo no anula los huecos de un grid.
  8. **Proceso:** tras arreglar una revisión que dijo «not safe to ship», se pasa una segunda revisión solo sobre los arreglos. En este caso los arreglos trajeron seis defectos nuevos.
- 2026-12-09 (dueño: «coloca en pequeño el número de la versión que está el website»): **el menú More del staff termina con `Version <commit> · <fecha del commit>`**, en gris pequeño. Es el mismo código corto con el que se anota producción en AGENTS, así se compara de un vistazo qué versión tiene un dispositivo. `deploy/deploy.sh` lo pasa al build (`APP_VERSION`, `APP_DATE`); en local y en CI sale de git, y sin git dice `dev`.
- 2026-12-09 (dueño: «muéstrame el diseño para testear antes de implementar, antes también testéalo tú con edge cases»): **un cambio de interacción se prueba primero como prototipo.** Antes de tocar la app: un prototipo interactivo publicado como artifact privado (abre en su iPad por HTTPS), probado por el agente en escritorio, iPad y teléfono con casos límite (teclado, toque, ratón, movimiento reducido, textos largos). Se implementa solo tras su «aprobado», igual que el prototipo.
- 2026-12-09 (dueño, pantalla de pintar: «esos dos marcos con botones e info no son necesarios cuando está pintando y usan un espaciado exagerado»): **en una pantalla de trabajo las barras no le quitan sitio al trabajo.** Flotan sobre el contenido y se van solas; vuelven con un toque, apuntando al borde con el ratón o con el teclado, y se quedan mientras se usan. Trabajar el contenido (arrastrar, pellizcar, rueda, doble toque) nunca las trae de vuelta. Y **los datos que se miran de un vistazo van como fichas visuales**, no como frases: color y brillo como una bolita, tamaño con un ícono.
- 2026-12-09 (suite E2E con 21 fallos en pruebas que el cambio no tocaba): **antes de investigar fallos sueltos en páginas ajenas al cambio, mirar el disco (`df -h`).** Con el Mac al 99 % Playwright no pudo escribir sus trazas (`ENOSPC: no space left on device`) y cayeron pruebas de formulario, ventas y persistencia. Sin espacio: correr con `--trace=off`, no borrar nada que no sea propio y dejar la suite completa al CI (`gh workflow run CI --ref <rama>`).
- 2026-12-11 (dueño, tras recibir un correo real: «no hables en tercera persona, ya te había dicho eso»; «hay demasiadas tipografías»; «una sección para colocar los detalles de la bolita, ahí todos pegados se ve raro»): **los correos al cliente los escribe Gaby.** «Ich male», «Ich habe dein Paket…», «Schreib mir», firma «Liebe Grüße / Gaby» en todos; nunca «wir/uns» ni «Gaby malt…». Una sola familia tipográfica y tres tamaños (24 título, 16 texto, 14 secundario; 12 solo la línea legal), sin mayúsculas espaciadas. Cada bloque bajo su título («Deine Kugel», «Versand» o «Abholung», «Zahlung»); los detalles del adorno en filas con etiqueta (Größe, Farbe con punto de color, Name), no en una línea con «·». El título dice «Versand» y los datos van debajo: el transportista no forma parte de una etiqueta. Sin adorno con cara junto al nombre ni en la línea del pedido; la cabecera es el paisaje de la web (dos filas de montañas, árboles, nieve), no una franja con un solo pico. El código del pedido va bajo el saludo. `CustomerMailRulesTests` fija persona, tamaños y bloques.
- 2026-12-11: **un rediseño de correo se enseña antes de publicarlo, en móvil.** `MailPreviewTests` (`-Dmail.preview.dir=…`) escribe los nueve correos en DE y EN y `tasks/mail-redesign-2026-12-11/shot.mjs` los captura a 390 y 320 px. Las imágenes viejas de `frontend/public/mail/` (`brand.png`, `peaks.png`, `ornament-*.png`) **no se borran**: los correos ya enviados las siguen cargando desde el buzón del cliente.
- 2026-12-11 (dueño, huecos por cantidad): las reglas quedaron en §1 («No explicar lo que la pantalla ya muestra») y §7 («Huecos de pintura por cantidad»). Dos lecciones de proceso: (a) **una regla nueva del servidor se busca también en los validadores que la contradicen** (`MarketService.paintingConflict` rechazaba editar un mercado si una sesión quedaba fuera de horario; con sesiones «por cantidad» después del horario habría bloqueado cualquier edición); (b) **un fallo E2E que solo aparece con varios procesos se repite solo y en la rama base antes de culpar al cambio** (la franja de días de la Agenda a 360 px falla por tiempos bajo carga en ambas ramas).
- 2026-12-11 (revisión de Gemini de los huecos por cantidad, «not safe to ship», 9 hallazgos): (a) **un arrastre se sigue en `window`, no en la ficha**: si el dedo sale de la ficha o la ficha se redibuja, sus `pointerup`/`pointercancel` no llegan y el arrastre queda colgado bloqueando el scroll; también se corta con `blur` y cuando el adorno desaparece de la lista. (b) **Al empezar a arrastrar no se quita nada de encima de la lista** (ni el aviso «Moved… Undo» ni errores): se limpian al soltar. Con un adorno elegido por toque esperando hueco no se arrastra nada. (c) **«Deshacer uno» deshace uno**: cada «+ Add slot» guarda las horas de antes en una pila y «Remove slot» quita solo el último. (d) **Dos llamadas seguidas que cambian datos**: si la segunda falla se deshace la primera, y solo si eso también falla se avisa del estado a medias; una pregunta abierta se cierra si el adorno cambió mientras tanto; un `ref` síncrono impide el doble toque. (e) **Una regla que relaja un validador se escribe por el lado que cambia** (el horario se acorta → ninguna sesión fuera de ese lado), no por «dónde estaba la sesión»: mi primera versión dejaba acortar el horario por encima de una sesión tardía. (f) **Una comprobación E2E de «nada se sale de la pantalla» ignora las filas que hacen scroll lateral a propósito** (la tira de días de la Agenda centra el día elegido): fallaba o pasaba según llegara antes o después del centrado.
- 2026-12-11 (dueño, Sales: «si está cancelado no es due y cuando filtro por unpaid los cancelados no deberían aparecer»; «hace falta total sales»): **un pedido cancelado no es una venta.** No sale en la lista por defecto ni bajo ningún estado de pago (Unpaid, Deposit, Paid, Due, pendiente o en revisión): solo bajo el filtro «Cancelled», donde dice «Cancelled» o «Cancelled · €x paid» (lo cobrado puede necesitar reembolso), nunca un importe pendiente. Las cifras de una lista llevan siempre su **total y el número de ventas**, y lo que suman (Card + Cash + Due) debe dar ese total. Lección: al añadir un estado terminal (cancelado, borrado), revisar cada filtro y cada etiqueta que lee el estado de pago, porque el pago guardado no cambia al cancelar. Una franja de totales en cero no se muestra.
- 2026-12-12 (proceso, Sales): **una copia de trabajo con `node_modules` enlazado a otra copia no carga las fuentes** (Vite las rechaza: «outside of Vite serving allow list»), y con la fuente de reserva el texto es más ancho: un salto de línea visto así puede no existir. Antes de juzgar un ajuste de ancho en la vista previa, instalar las dependencias en esa copia (`npm ci`) y comprobar `document.fonts`. Además: **en una lista donde cada fila es su propia cuadrícula, una columna `max-content` desalinea las filas**; usar un mínimo fijo igual para todas.
- 2026-12-15 (dueño): todos los enlaces de marketing llevan etiquetas UTM (§1.1).
- 2026-12-18 (dueño: «mantener a los clientes actualizados sin sobrecargarlos con emails innecesarios»): **un correo por evento del paquete, nunca dos por lo mismo.** El número (si no viajó en «unterwegs»), «en la sucursal» una vez y un solo correo tras la entrega. Los avisos se atan al número de seguimiento, no al estado: deshacer y rehacer una entrega no vuelve a escribir al cliente. Sin correo para pasos intermedios (en camino, en reparto).
- 2026-12-18 (dueño: «que me avise a mí si hubo un error, cualquier tipo de cosa»): **lo que el sistema no entiende se le avisa al dueño y se le calla al cliente.** Un estado de post.at sin nombre en la app, una devolución, un paquete sin movimiento o sin retirar y post.at sin responder van al dueño; el cliente no recibe nada de un paquete fuera de ruta. Rojo en la lista = motivo para actuar, el mismo conjunto que el correo marca «needs attention».
- 2026-12-18 (dueño, lista Sent: «no necesito saber cosas de la pintura, color… necesito la persona, la dirección»): **cada pantalla lleva los datos de su tarea, no los del pedido entero.** En envíos: quién, adónde, dónde está el paquete, si se le avisó; el resto vive en la ficha del pedido.
- 2026-12-19 (dueño: «no funciona “si no lo encuentras, respóndeme”; debe aparecer entregado, ya sea en su mano, en su buzón o en su posta»): **el correo de entrega afirma lo que la Post dice, y cómo.** Dice «zugestellt» y la forma (en mano, buzón, Empfangsbox, retirado en la Post); no siembra la duda de que se perdió.
- 2026-12-18 (lección de la revisión): **una afirmación en un correo necesita un dato que la respalde.** El primer borrador decía «el cartero no te encontró» y «el aviso está en tu buzón» a partir de un solo estado (`readyForPickUp`); post.at público no dice ni por qué ni dónde. Antes de escribir una frase al cliente, señalar el campo del que sale.
- 2026-12-19 (dueño: «hay pedidos que los entregaré yo mismo, los que no lleven código… no necesitan nada sino el gracias»): **un paquete de Post sin número lo entrega el dueño: nunca se le dice al cliente que va por la Post.** Antes, «Handed to Post» sin número mandaba «Ich habe dein Paket der Österreichischen Post übergeben». Cada camino que marca la entrega (diálogo, To ship, Sent, MCP) ofrece «By hand» y manda solo el correo de gracias, una vez.
