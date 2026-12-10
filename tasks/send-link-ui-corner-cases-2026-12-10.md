# Send link: casos límite de las pantallas (borrador del PM, 2026-12-10)

Se completan con lo que el dueño apruebe en el prototipo. Cada regla lleva su prueba (Node o Playwright con el mock).

## New sale (staff, iPad y teléfono 360)

1. «Send link» solo aparece después de crear el pedido (paso 3); «Customer is here» conserva el flujo actual sin cambios.
2. Regla del 29 nov: con el pedido creado, ‹ Back o «New sale» preguntan qué hacer; cambiar piezas o fecha cancela y crea
   otro pedido con otro enlace: el enlace viejo deja de funcionar (FORM_CANCELLED) y la petición de pago se va con él.
3. Depósito: 50 % por defecto, editable con decimales austríacos («12,50»); error en línea si ≤ 0 o ≥ total; el botón
   dice el importe real que se pide.
4. Con un adorno por Post, «Deposit» desactivado con su (?) y «Full» elegido.
5. Venta con descuento: Full pide el total cobrado, no el de lista.
6. El enlace se decide solo: falta algo → enlace del formulario y la lista de lo que falta; todo completo → enlace de
   pago. Al volver del formulario del staff se relee el pedido (no se usa una copia vieja).
7. «Send on WhatsApp»: con teléfono → `https://wa.me/<dígitos>?text=…`; sin teléfono → `https://wa.me/?text=…`. Texto
   corto en alemán con el enlace; ningún dato personal más en la URL.
8. Stripe sin configurar (503 ONLINE_PAYMENT_UNAVAILABLE): el aviso lo dice y «Customer is here» sigue disponible.
9. Una acción a la vez: mientras se guarda, los botones esperan; un error deja lo escrito.
10. iPad sin recargar con la versión anterior: nada de lo nuevo es obligatorio en el servidor (ya garantizado).

## Detalle del pedido y Agenda

11. Tarjeta «Online payment» solo mientras `order.onlinePayment` existe; «overdue» la marca y sale en Needs attention.
12. «Open painting» se sustituye por «Painting starts once the online payment is confirmed» solo si la pintura no empezó;
    una ya empezada puede terminarse.
13. «Hand over» sin cobrar → 409 con el texto de `apiError`; «Cobrar y entregar» cobra y termina la petición.
14. «Change amount» y «Stop online payment»: confirmación breve, se relee el pedido, sin texto repetido (§7 staff).
15. `onlinePaymentReview`: aviso «Paid online twice or with an unexpected amount: check Stripe» + «Mark reviewed».
16. Cancelar un pedido con pago online con tarjeta: el diálogo dice que el reembolso se hace en Stripe.
17. Agenda: la tarjeta de la sesión lleva la etiqueta «Awaiting payment» en la línea del título (§8 2026-12-05).

## Cliente (alemán por defecto, 320–440 px y 1280; letra grande del formulario QR)

18. Formulario con pago pendiente: el único botón grande dice «Weiter zur Zahlung · 25,00 €» (o «Anzahlung»); guarda y
    abre Stripe; si guardar falla, no se abre Stripe y el error recibe el foco.
19. Formulario ya enviado y pago pendiente: se ve qué falta pagar y un botón de pago; lo ya decidido, cerrado.
20. Página `/pay/:token`: resumen con «Rabatt» si hay descuento (las líneas suman el total), lo que se paga ahora y el
    saldo «bei Abholung» (o nada si es Full); un botón «Mit Stripe bezahlen».
21. Estados del enlace: `settled` → «Bezahlt» y enlace a Track; `changed` → «Der Betrag hat sich geändert. Bitte schreib
    uns.» sin botón; `none` → lleva al formulario o a Track; cancelado/caducado → mismo texto que el formulario;
    `review` → «Wir prüfen deine Zahlung.» sin botón; `processing` → «Deine Zahlung wird bearbeitet.» sin botón
    (SEPA y otros métodos diferidos).
21b. Staff: `409 ONLINE_PAYMENT_ARRIVED` (un pago con tarjeta acaba de llegar) relee el pedido en lugar de reintentar.
22. Doble toque en pagar: un solo viaje (botón ocupado) y el servidor devuelve la misma página de Stripe.
23. Solo se sigue `checkoutUrl` si es `https://checkout.stripe.com` o del mismo origen (regla de seguridad).
24. Vuelta de Stripe a `/track/CODE?payment=done`: «Zahlung wird geprüft…» hasta que el servidor diga pagado (consultas
    con límite de tiempo); nunca «bezahlt» antes. `payment=cancelled`: Track ofrece pagar de nuevo si el teléfono tiene
    el enlace guardado.
25. La página de pago guarda el enlace en el teléfono como el formulario (`noteFormOpened`), salvo en el iPad del puesto
    (`?staff=1`) o con sesión de staff.
26. Sin frases de relleno ni promesas (§1); singular/plural; DE y EN en `LocaleContext`.
