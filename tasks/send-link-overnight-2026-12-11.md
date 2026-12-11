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
- [~] 4b. Suite completa (04:02): 1450 bien, 10 mal, todas en `sale-discount` (venta solo de piezas listas: «Continue»
  a veces no avanza con mucha carga). Falla igual sin el trabajo de Neon (3 de 60 con carga); probé mantener la lista
  de stock anterior y empeoró (29 de 60), así que lo descarté. Queda como pendiente aparte, no es de Send link.
  A las 07:00 (cuota semanal nueva): revisión de Claude del código de Neon con el brief
  `claude-ui-review-brief.md` del scratchpad (incluye bloquear por adorno en la página de Customer details). Luego: revisión de Claude del diff de Neon
  (`git diff 912901d..HEAD -- frontend/src`, pantalla por pantalla con el navegador a 390 y 1180 px); segunda pasada
  de Gemini sobre `e977a94` cuando vuelva su cuota.
- [x] 4c. Revisión de Claude del código de Neon (agente, 07:00): 14 defectos arreglados en 8 commits (`227c01b`..
  `9e889bd`). Pendiente de probar en iPad real: «Send on WhatsApp» y «Copy link» abren/copian después de esperar
  al servidor y Safari podría bloquearlos. Suite completa en curso (`e2e-full-ui3.log`).
- [x] 5. Revisión UX y de textos con Gemini: 42 decisiones (4 rechazadas) aplicadas por Neon y revisadas por Claude.
- [x] 6. Revisión de lógica con Gemini: 3 bloqueos y 4 a corregir, arreglados en `e977a94`.
- [x] 7. Segunda pasada de Gemini sobre los arreglos (1 bloqueo, 4 a corregir, 2 menores): arreglados en `2a61477`
  (454 pruebas). Bloqueo: el guardia de revisión miraba filas ya resueltas. También bloqueo por adorno en Customer
  details y paridad del mock. Panel de pago: con enlace abierto se puede registrar dinero en revisión (`5dc6dd8`).
- [ ] 8. Fusionar la rama de pantallas en `feat/send-link-2026-12-10`, pruebas completas, push, CI y PR (sin fusionar).
- [ ] 9. Informe de la mañana (abajo).

## Informe de la mañana

(pendiente)
