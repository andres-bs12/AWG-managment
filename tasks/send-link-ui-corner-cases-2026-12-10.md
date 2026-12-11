# Send link: casos límite de las pantallas (PM, aprobado por el dueño el 2026-12-11)

Fuente de verdad visual y de textos: `tasks/send-link-prototype-2026-12-10/index.html` (prototipo aprobado). Cada regla
lleva su prueba (Node o Playwright con el mock).

## New sale (staff, iPad 1180×820 y 820×1180, teléfono 390 y 360)

1. Paso 2 nunca pide la dirección de Post (también con una pieza terminada en el paquete). «Continue» crea el pedido;
   el código aparece desde el paso 3.
2. Paso 2, «Painting plan»: línea con la hora elegida (con «Change» al lado en Suggested) y la pastilla
   «Suggested | Free slots». Suggested = la hora segura automática de hoy. Free slots = lista de días seguros (desde hoy
   hasta el último que permite la recogida o la recogida de Correos), con adornos reservados, «Web checkout» y botones
   «Free»; tocar «Free» elige ese día a la primera hora libre en la que cabe la sesión. Volver a Suggested restaura la
   hora automática. Con varios personalizados, fichas «Custom 1 · Custom 2» eligen cuál se ubica; cada uno guarda modo y
   hora. El día de recogida queda desactivado hasta elegir la hora. Sin botones −/+ aquí.
3. Paso 3: primero «Customer details» (resumen de una línea + un solo botón «Add details and photos» / «Edit details and
   photos»), después «How does the customer pay?» con «Here» o «Send link». Nunca dos acciones de «llenar» en pantalla.
   «Fill on this device instead» desaparece.
4. Here: si falta algo distinto del e-mail, bloque QR «Customer fills the rest» con lo que falta; si no falta nada (o
   solo el e-mail, o el e-mail/teléfono marcados como «No e-mail» / «No phone»), sin QR. Luego el cobro actual
   (Paid / Deposit / Unpaid, efectivo o tarjeta).
5. Send link: «Full» o «Deposit» (50 % por defecto, editable con decimales austríacos «12,50»; error en línea si ≤ 0 o
   ≥ total). Con Post también se permite el depósito; el saldo se llama «Balance before shipping» (recogida: «Balance at
   pickup»). Con descuento, Full pide el total cobrado.
6. El tipo de enlace se decide solo: falta algo distinto del e-mail → «Form, then payment» y «Missing: …»; si no →
   «Payment only». Al volver del formulario del staff se relee el pedido.
7. «Send on WhatsApp»: con teléfono → `https://wa.me/<dígitos>?text=…`; sin teléfono → `https://wa.me/?text=…`. Texto
   corto en alemán con el enlace; ningún otro dato personal en la URL. «Copy link» copia el mismo enlace.
8. Stripe sin configurar (503 ONLINE_PAYMENT_UNAVAILABLE): «Send link» lo dice y «Here» sigue disponible.
9. Una acción a la vez; un error deja lo escrito. Regla del 29 nov: con el pedido creado, ‹ Back o «New sale» preguntan.

## Formulario de staff («Customer details · CODE»)

10. Todo opcional; se guarda mientras se escribe (con espera breve) y muestra «Saved»; «Done» vuelve. No envía nada al
    cliente. Fotos por adorno, nombre del reverso, nombre, e-mail, teléfono, dirección de Post si algo va por Post, nota.
11. «No e-mail» / «No phone»: casilla pequeña bajo cada campo, solo aquí; marcarla vacía y desactiva el campo y envía
    `noEmail: true` / `noPhone: true`; desmarcarla envía `false`. El resumen dice «no e-mail» / «no phone».
12. Pintura empezada (409 FORM_LOCKED): el formulario lo dice y queda de solo lectura.

## Detalle del pedido, Needs attention y Agenda

13. Una sola tarjeta «Customer details» con el resumen, el contacto y «Edit details and photos». Si falta algo y no hay
    pago online esperando, la misma tarjeta ofrece el enlace del formulario (WhatsApp / Copy link / Show QR) sin cobro.
14. Tarjeta «Online payment» solo mientras `order.onlinePayment` existe: modo, importe, saldo, tipo de enlace, enviado,
    «Send on WhatsApp», «Copy link», «Change amount», «Stop online payment». «overdue» la marca. `processing` → «Bank
    payment on its way» (no bloquea nada). «Request online payment» (sin petición abierta) abre un diálogo.
15. «Open painting» → «Painting starts once the online payment is confirmed» solo si la pintura no empezó.
16. «Hand over» sin cobrar → 409 con el texto de `apiError`; «Cobrar y entregar» cobra y termina la petición.
17. `onlinePaymentReview`: aviso para revisar en Stripe + «Mark reviewed».
18. Needs attention: filas para pago no hecho en 48 h, pago a revisar en Stripe y «No photos · paints Fri 11 Dec»
    (`photosMissingPaintDate`, dos días antes); cada fila abre el pedido.
19. Agenda: la sesión de un pedido esperando el pago lleva «Awaiting payment» en la línea del título.
20. `409 ONLINE_PAYMENT_ARRIVED` (pago con tarjeta recién llegado): relee el pedido en lugar de reintentar.

## Cliente (alemán por defecto, 320–440 px y 1280; letra grande del formulario QR)

20b. Un solo modelo de formulario (dueño, 2026-12-11): el formulario QR de siempre con lo que el staff ya puso
    prellenado en los mismos campos; sin bloques de resumen con «Ändern». Se ve igual con nada, algo o todo prellenado.
    Textos neutros: no solo se pintan mascotas («dein Motiv», «Fotos für die Kugel», «Was soll ich malen?»).
21. Formulario con pago pendiente: el único botón grande dice «Weiter zur Zahlung · 25,00 €» o «Weiter zur Anzahlung ·
    25,00 €»; guarda y abre Stripe; si guardar falla, no se abre Stripe y el error recibe el foco. Ninguna mención a
    Stripe en el botón ni debajo (dueño, 2026-12-11).
22. Página `/pay/:token`: resumen (con «Rabatt» si hay descuento; las líneas suman el total), «Anzahlung jetzt» y
    «Rest bei der Abholung» / «Rest vor dem Versand» si es depósito, «Fotos oder Angaben ändern», y el botón «Weiter zur
    Zahlung · X» / «Weiter zur Anzahlung · X».
23. Estados: `settled` → pagado y enlace a Track; `changed` → «Der Betrag hat sich geändert. Bitte schreib uns.» sin
    botón; `none` → al formulario o a Track; cancelado/caducado → mismo texto que el formulario; `review` → «Wir prüfen
    deine Zahlung.» sin botón; `processing` → «Deine Zahlung wird bearbeitet.» sin botón.
24. Doble toque: un solo viaje (botón ocupado); el servidor devuelve la misma página de Stripe.
25. Solo se sigue `checkoutUrl` si es `https://checkout.stripe.com/…` o del mismo origen.
26. Vuelta de Stripe: «Zahlung wird geprüft…» hasta que el servidor diga pagado (consultas con límite); nunca «bezahlt»
    antes. Cancelar en Stripe vuelve al mismo enlace con todo lo escrito.
27. La página de pago guarda el enlace en el teléfono como el formulario (`noteFormOpened`), salvo en el iPad del puesto
    (`?staff=1`) o con sesión de staff.
28. Sin frases de relleno ni promesas (§1); singular/plural; DE y EN en `LocaleContext`.
