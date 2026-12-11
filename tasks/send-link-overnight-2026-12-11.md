# Send link: trabajo de la noche del 10 al 11 de diciembre de 2026

Pedido del dueño antes de dormir: revisar a fondo la lógica y la UX de Send link con agentes (Gemini Neon como
revisor de otro modelo), pulir la experiencia al nivel de Apple/Airbnb, quitar palabras que no tengan sentido y
preguntarse en cada pantalla si esa información hace falta en ese momento. Límites: sin desplegar, sin fusionar en
`main`, sin tocar producción. Terminar en «PR abierto y CI en verde».

Ramas: `feat/send-link-2026-12-10` (backend, worktree `send-link-1210`) y `feat/send-link-ui-2026-12-10` (pantallas,
worktree `send-link-ui`). Prototipo: https://claude.ai/artifact/RGabYCb9x1AUAx6nhQSTbW.

## Pasos

- [x] 1. Con un enlace de pago abierto no se registra efectivo desde el panel (`4eb395e`, 452 pruebas de backend).
- [x] 2. Prototipo: paso 2 con la pintura primero y la recogida derivada; paso 3 con «Here | Send link» primero;
  panel de pago sin acciones de dinero con el enlace abierto (versión 1796948842-3403, revisada a 1180 y 390 px).
  CI verde en `4eb395e`. En curso con Gemini: revisión de lógica (`neon-night-logic.md`) y de UX y textos
  (`neon-night-ux.md`) en el scratchpad.
- [~] 3. Neon terminó la construcción (8 commits; lint, 185 Node, build y 151 E2E dirigidos en verde). Rama del
  backend fusionada en la de pantallas sin conflictos. La revisión de Claude del código de Neon va después del pulido,
  sobre la versión final (cuota semanal al 89 % hasta las 7:00).
- [x] 4. Neon aplicó el nuevo orden de los pasos 2 y 3, el panel de pago y las 42 decisiones (6 commits `3c06923`..
  `5e8bf50`; 186 Node, build, 69 E2E dirigidos). Fallo suelto de `sale-discount` (iPad horizontal) existe también sin
  Neon (2 de 6): «Continue» con piezas listas muestra «Checking ready ornaments. Try again in a moment.» mientras se
  recarga el stock. No es de Send link; queda como pendiente para el dueño.
  Suite completa tras el pulido: 1328 bien, 132 mal (22 pruebas antiguas del paso 2 en 5 tamaños). Neon las adaptó
  (4 commits `03fb151`..`8c8b742`, incluido un arreglo real de Suggested: capacidad por día, hora de cierre y Gaby en
  el otro puesto) hasta agotar la cuota de Gemini (vuelve ~06:00). Imágenes de `/buy` renovadas tras compararlas.
  03:45: corriendo otra vez la suite completa (`e2e-full-ui2.log`). Claude en pausa hasta las 05:40 (límite de 5 h).
- [x] 4b. Suite completa (04:02): 1450 bien, 10 mal, todas del fallo intermitente de `sale-discount` («Continue» con
  piezas listas a veces no avanzaba). Arreglado después (ver 8).
- [x] 4c. Revisión de Claude del código de Neon (agente, 07:00): 14 defectos arreglados en 8 commits (`227c01b`..
  `9e889bd`). Pendiente de probar en iPad real: «Send on WhatsApp» y «Copy link» abren/copian después de esperar
  al servidor y Safari podría bloquearlos. Suite completa en curso (`e2e-full-ui3.log`).
- [x] 5. Revisión UX y de textos con Gemini: 42 decisiones (4 rechazadas) aplicadas por Neon y revisadas por Claude.
- [x] 6. Revisión de lógica con Gemini: 3 bloqueos y 4 a corregir, arreglados en `e977a94`.
- [x] 7. Segunda pasada de Gemini sobre los arreglos (1 bloqueo, 4 a corregir, 2 menores): arreglados en `2a61477`
  (454 pruebas). Bloqueo: el guardia de revisión miraba filas ya resueltas. También bloqueo por adorno en Customer
  details y paridad del mock. Panel de pago: con enlace abierto se puede registrar dinero en revisión (`5dc6dd8`).
- [x] 8. Rama de pantallas fusionada en `feat/send-link-2026-12-10` (`9aabf20`). Causa del fallo de `sale-discount`:
  cada cambio de datos cancelaba la carga de precios en curso y, con cambios seguidos, los precios nunca llegaban
  (arreglado en `2a97653` y `9aabf20`; 87 de 87 con carga). 454 backend, 189 Node, lint y build en verde. PR #36 abierto.
- [x] 9. Informe de la mañana (abajo).

## Informe de la mañana

**Estado.** PR [#36](https://github.com/andres-bs12/AWG-managment/pull/36) abierto contra `main`, sin fusionar ni
desplegar. Producción no se tocó.
- El E2E completo en CI sobre `9aabf20` falló en una sola prueba antigua: `staff-mobile:284`, que en un teléfono de
  360 px seguía buscando el título «Painting plan» y los botones del paso 3 anterior. La adapté al flujo nuevo.
- Corrección a mi resumen anterior: la suite local no tenía «7 fallos de una sola prueba». Eran tres pruebas:
  - la del QR, ya arreglada;
  - esa misma `staff-mobile:284`;
  - `public-mobile:212`, la foto del formulario en teléfonos. Falla solo con 7 procesos a la vez en el Mac: con 3
    pasa 62 de 62, y también pasa en CI.
- Mi filtro de resultados no leía los nombres de proyecto con números. La regla quedó en `docs/reglas-aprendidas.md`
  §0.1.
- E2E completo relanzado en CI sobre el commit nuevo.

**Qué cambió esta noche**
- Tus tres pedidos de ayer:
  - Sin el check verde en los campos válidos; basta el cambio de color.
  - Paso 2 con la pintura primero: Suggested | Free slots, y la recogida o el envío por Post salen del hueco elegido.
  - Con un enlace de pago abierto no se registra efectivo desde el panel. Solo se cobra al entregar o tras parar el
    enlace. Los clientes del puesto no cambian.
- Gemini Neon revisó la lógica dos veces y encontró 4 bloqueos y 9 cosas a corregir, todas arregladas con una prueba
  cada una. Las más serias:
  - Un paquete podía salir por Post sin dirección o con saldo pendiente.
  - Tras empezar a pintar ya no se podía añadir la dirección, así que el pedido quedaba atascado.
  - Un pago revisado bloqueaba para siempre los pagos siguientes.
- UX y textos: Gemini propuso 46 cambios; acordé 42 y Neon los aplicó. Rechacé 4:
  - chips para el día de recogida;
  - un botón Stop rojo;
  - «Schon gewählt»;
  - plegar la nota del staff.
- Revisé el código de Neon y arreglé 14 defectos. Entre ellos:
  - «Link copied» salía aunque la copia fallara.
  - Tras un depósito, `/pay` no mostraba lo ya pagado.
  - Track decía «pagado» antes de que el servidor lo confirmara.
  - Se ofrecía «Hand over, collect later» con un enlace abierto.
  - Customer details se bloqueaba entero en vez de por adorno.
  - Volver de Customer details dejaba New sale vacío.
- El fallo intermitente de `sale-discount` estaba en la carga de precios de New sale: arreglado.
- Las reglas nuevas están en `docs/reglas-aprendidas.md` (§6.1, puntos 16–20, y §7).

**Preguntas para ti**
1. En `/buy` sigue «Sicher bezahlen mit Stripe» bajo el botón de pago. La regla nueva solo la apliqué a Send link.
   ¿Lo quito también en la tienda?
2. Cuando empieza la pintura de un adorno, el staff ya no puede cambiar sus fotos ni su nombre del reverso, aunque sí
   el contacto y la dirección. ¿Te parece bien, o Gaby necesita cambiar una foto ya empezada?
3. En los datos de prueba, el tamaño mediano aparece agotado. Es solo el demo, pero confunde al probar.
4. Tras un primer depósito, en un teléfono que no guardó el enlace, Track muestra «Noch keine Bestätigung» en vez de
   «gracias». Es honesto pero frío. ¿Aceptable?

**Para probar antes de desplegar**
- Plan de pruebas: `tasks/send-link-test-plan-2026-12-11.md` (31 casos).
- Prototipo: https://claude.ai/artifact/RGabYCb9x1AUAx6nhQSTbW.
- En un iPad real: «Send on WhatsApp» y «Copy link» actúan después de que responde el servidor. Safari podría
  bloquearlos. Aquí no hay simulador, así que no lo pude comprobar.
- En Stripe, antes de desplegar:
  - Payment methods: solo tarjeta, Apple Pay y Google Pay.
  - Añadir al webhook `checkout.session.async_payment_failed`.

**Limpieza.** Quedan 5 GB libres en el disco. Borré `test-results`, `playwright-report` y `dist`.

## 11 dic, tarde: prueba con Stripe real y despliegue

- Producción sirve `0049df5` desde las 14:19 (Viena), con copia previa `~/backups/pre-deploy-20261211T1418.sql.gz`.
  El PR #36 sigue abierto: falta la orden del dueño para mezclarlo en `main`.
- Prueba contra el sandbox de Stripe: todos los casos de pago pasaron y los 8 webhooks respondieron 200.
- Defecto encontrado y corregido: al volver de Stripe sin pagar, el formulario mostraba «0 von 6 Fotos».
- Reporte del dueño «Reading photos…» y luego «The photo was not added» en el panel del navegador de Claude: no se
  pudo reproducir en Chromium ni WebKit con fotos JPEG y HEIC reales; causa sin confirmar.
- Sin probar: un pago real en producción, «Copy link» y WhatsApp en el iPad, y los pasos del Dashboard de Stripe en vivo.
