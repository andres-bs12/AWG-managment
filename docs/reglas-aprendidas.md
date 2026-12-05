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

## 1. Textos (copy) — lo que el dueño más corrige

- **Menos es más.** El dueño quitó repetidamente frases de relleno o de «tranquilidad»: la lista «Handbemalt · abends · Stripe», el aviso «sin reembolso» bajo el nombre (2026-11-12) y la promesa «Once your payment is confirmed, I paint your ornaments in time for your delivery day» del checkout (2026-11-12). **No añadas frases que expliquen el proceso, prometan plazos o tranquilicen** si el cliente no las necesita para decidir. Ante la duda, no la pongas y pregunta.
- **Nunca prometer lo que el sistema no garantiza** (P6 del sistema de diseño): una fecha de la API no es una reserva, volver de Stripe no es pago confirmado, una petición no es un e-mail entregado. La página de gracias solo menciona el e-mail si `confirmationEmail` es `true`.
- **Nunca repetir la misma frase en una pantalla** (incluido texto solo para lectores de pantalla que se anuncia junto).
- **Singular/plural siempre**: «Kugel/Kugeln», «Abholtag/Liefertag», «Gestalte Kugel 1 von 2» solo con 2+; con una sola Kugel no hay «Kugel 1 von 1» ni resumen de nombre.
- **Alemán por defecto**, «du/dein», Gaby en primera persona sin empalagar; inglés británico. Nunca texto inglés del servidor en una página alemana (traducir códigos con `lib/apiError.ts`).
- **Texto legal:** los textos publicados son la referencia. Los cambios pendientes de revisión del asesor se registran en `tasks/todo.md`.
- **Cada acción dice lo que hace** («Kugel Luna ändern», no «Ändern» suelto); una sola acción «… ändern» por tarjeta de revisión.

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
- `crypto.randomUUID` no existe en HTTP plano por LAN en iPhone: usar el fallback `uid()`.
- Las capturas visuales antiguas pueden pasar por error: cuando cambia la UI, borrarlas, regenerarlas y revisarlas a ojo. No subir tolerancias ni relajar reglas axe.

## 5. Estructura de la tienda y del formulario (decisiones vigentes)

- `/buy`: tres pantallas (diseño → entrega → revisión), sin subpasos en móvil; una Kugel = una página. «Weiter» lleva al primer campo que falta de la primera Kugel incompleta.
- Con 2+ Kugeln: fichas lado a lado «In deiner Bestellung»; con una sola, solo «Weitere Kugel hinzufügen». Las etiquetas reflejan lo que escribió el cliente (nombre en vez de «Kugel 1»).
- Vista previa: gato/perro ilustrado, **nunca la foto subida**; fondo teñido por el color; giro de esfera; nombre en cursiva artística. En móvil la vista previa grande no es sticky.
- Solo el nombre pagado del reverso es editable (máx. de letras editable en Stock, 5 por defecto desde 2026-11-23; nunca escribir el número fijo en código ni en copy); también es `petName`. No volver a pedir el nombre del animal por separado.
- Tarjetas de revisión compactas: un «… ändern» junto al título, atributos combinados («Rot · Glänzend»), sin repetir el nombre, fotos sin título.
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
- **Tokens del formulario** se guardan solo tras éxito, con caducidad (45 días); el iPad del puesto (`?staff=1`) no guarda nada; logout de staff borra `awg-form-token:*`.
- URL de checkout aceptada solo si es del mismo origen o `https://checkout.stripe.com`.
- Fotos JPEG/PNG se decodifican completas antes de guardarse; truncadas se rechazan (`PHOTO_INVALID`).
- **Migraciones Flyway:** nunca editar ni reutilizar números ya aplicados en producción (V1–V17). Un cambio de entidad necesita migración nueva. Backup antes de cada despliegue. Para un campo Java `Integer` usa `INTEGER`, nunca `SMALLINT` (caída del 26 nov: Hibernate validate no arrancó). `PostgresSchemaTests` (CI) arranca contra PostgreSQL real con Flyway + validate: si falla, no se despliega.
- **Clientes viejos abiertos:** un iPad o una pestaña cargada antes del despliegue sigue enviando el JSON antiguo. Un campo nuevo en una petición debe ser opcional en el backend con un valor seguro (p. ej. tamaño ausente = Big, precio ausente = se conserva el guardado), nunca un 400 que bloquee ventas.
- Build de producción solo con `VITE_DATA_SOURCE=http`; `build:mock` nunca se despliega.
- Tras desplegar algo que toca pagos: la compra de prueba 4242 sigue pendiente (ver `docs/checklist-lanzamiento.md`).
- Al pasar valores por `ssh host comando args`, citarlos con `printf %q`: ssh une los argumentos y el shell remoto expande `$…`. Un hash bcrypt sin citar quedó guardado roto y bloqueó el login (2026-11-22, `deploy/reset-staff-password.sh`).

## 7. Staff

- Inglés, formato de dinero inglés, botones grandes de 56 px, diálogos con una **X arriba a la derecha** (44 px), Escape y toque fuera para cerrar sin actuar; ya no hay botón «Not yet» (dueño, 2026-11-12: le hacía perder tiempo), sin texto repetido (fecha/subtítulo/colores junto a muestras).
- Separadores (·) nunca empiezan una línea (`StaffText`). Hover solo en dispositivos con hover.
- Lo que el staff guarda se guarda solo (autoguardado) y avisa de conflictos (`STOCK_CHANGED`, `@Version`).
- **Pedido entregado = solo lo útil (dueño, 2026-11-26).** En el detalle de un pedido ya entregado (`order.handedOver`) no se muestran controles que ya no aplican: ni «Production», ni «No reference photo», ni «Adjust production status», ni el bloque «Handover» de cada adorno, ni «Cancel order» deshabilitado. Un personalizado conserva solo «View reference». **Una acción aparece una sola vez por pantalla:** «Undo handover» vive solo abajo del todo, discreto y en rojo (donde iría «Cancel order»), porque solo sirve para corregir errores. El panel Pickup no se repite: el resumen de arriba ya dice «Picked up» con mercado, día y hora. No hay desplegable «Order info» (el canal va en «Sold at», con «Web shop» para la web; la forma de pago en la cabecera de Payment, «Paid · Cash»), el resumen tiene una celda «Sold at» separada por línea con «Change» a la derecha (sin panel abajo), igual que la celda del total para cambiar el precio, las tarjetas no dejan huecos vacíos, «Customer form» desaparece al entregar y «Correct payment» es un botón, no un desplegable.

## 8. Registro de correcciones nuevas

Añadir aquí, con fecha, cada corrección nueva del dueño hasta integrarla en la sección de arriba.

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
- 2026-12-01 (dueño: «no me gustan los checks verdes; que el check quede dentro y no cambie el tamaño»): **el estado correcto de un campo se muestra en el propio campo.** Borde y fondo verdes y un ✓ pequeño dentro, sin mover ni agrandar nada. Nada de marcas junto a los títulos.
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
- 2026-12-05 (CI): **una prueba con fechas fijas de la temporada fija también su reloj.** `tests/mock-sales-and-painting.test.mjs` abría solo el 3 dic para pintar y empezó a fallar ese día: el siguiente push a `main` habría dado rojo y bloqueado cualquier despliegue. Se fija con `t.mock.timers.enable({ apis: ['Date'], now })`.
