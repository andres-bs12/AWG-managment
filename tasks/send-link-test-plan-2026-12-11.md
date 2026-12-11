# Send link: plan de pruebas del dueño antes de desplegar (2026-12-11)

Cada caso: qué haces → qué debe pasar. Marca `[x]` al probarlo. Si algo falla, anota el número del caso y una foto.

**Dónde se prueba (lo preparo yo cuando las pantallas estén listas):**
- **Parte 1, sin dinero:** la app nueva con datos de prueba, abierta en tu iPad y tu teléfono. Prueba todas las
  pantallas y los flujos; el pago se simula.
- **Parte 2, Stripe en modo prueba:** la app completa en el Mac con claves de prueba de Stripe y la tarjeta
  `4242 4242 4242 4242`. Sirve para los casos marcados 💳 (pago real de prueba, webhooks y correos).
- Producción no se toca hasta que digas «Sí, despliega ya».

## A. New sale por tipo de cliente

- [ ] **A1 · Cliente mayor, recogida.** Items: 1 personalizado con nombre → Pickup: sábado, 16:00 → «Add details and
  photos»: foto, nombre del reverso, nombre, teléfono y marca «No e-mail» → Done → Here → Paid · Cash.
  → El resumen dice «Nombre · phone · no e-mail · 1 photo · LUNA». **No sale QR.** Pedido pagado; no se envía correo.
- [ ] **A2 · Cliente mayor, Post.** Igual que A1 pero Post. En el paso 2 **no se pide dirección**; la pones en
  «Customer details». Here → Deposit 20 €.
  → Sin QR. El pedido muestra el saldo. Deliveries › Ship muestra la dirección.
- [ ] **A3 · Cliente en el puesto con el QR.** No llenas nada → Here.
  → Aparece el QR «Customer fills the rest» con lo que falta. El cliente lo escanea, llena y envía en su teléfono; el
  iPad pasa a «Form received». Cobras con Paid o Deposit.
- [ ] **A4 · Pagó y se llevó el QR.** Here → Paid, sin datos.
  → En el pedido, la tarjeta «Customer details» ofrece WhatsApp / Copy link / Show QR (sin cobro). Dos días antes de
  pintar aparece en Needs attention: «No photos · paints …».
- [ ] **A5 · WhatsApp con datos a medias** (te mandó foto y nombre). Subes la foto y el nombre del reverso → Send link →
  Deposit (50 %).
  → Dice «Form, then payment · Missing: name, e-mail, phone». «Send on WhatsApp» abre WhatsApp con un texto corto en
  alemán y el enlace `/form/…`. 💳 El cliente ve su foto ya puesta, llena lo que falta y toca «Weiter zur Anzahlung ·
  X €» → Stripe → paga → vuelve a Track: «Zahlung wird geprüft…» y luego pagado. El pedido queda en Deposit, la pintura
  se desbloquea y llega **un solo** correo de confirmación.
- [ ] **A6 · WhatsApp con todo** (incluido el correo). Send link → Full.
  → Dice «Payment only»; el enlace es `/pay/…`. 💳 El cliente ve el resumen y «Weiter zur Zahlung · X €», paga y llega
  un correo.
- [ ] **A7 · Todo menos el correo.** Send link → Full.
  → «Payment only». 💳 Stripe le pide el correo; después del pago el pedido lo tiene y le llega la confirmación ahí.
- [ ] **A8 · Instagram.** Como A5, con «Copy link» y pegándolo en Instagram.
  → Se copia el mismo enlace que iría por WhatsApp.

## B. Paso 2: recogida y pintura

- [ ] **B1 · Suggested.** Elige día y hora de recogida.
  → La hora de pintura sale sola («Fri 11 Dec · 12:00–13:15 · Change»); las horas grises no dejan tiempo para pintar.
- [ ] **B2 · Free slots.** Toca «Free slots» y luego un «Free» de otro día.
  → La hora de arriba cambia a ese día. Volver a «Suggested» trae la hora automática.
- [ ] **B3 · Dos personalizados.** Dos adornos, uno con nombre.
  → Fichas «Custom 1 · Custom 2»; cada uno guarda su hora; la línea bajo las horas lista cada día en orden.
- [ ] **B4 · Post.** Elige Post.
  → Muestra la recogida de Correos y la llegada; la lista llega hasta el último día antes de la recogida; no pide
  dirección.
- [ ] **B5 · Día de recogida sin hora.** En Free slots, antes de elegir la hora de recogida.
  → Los huecos del día de recogida están desactivados hasta elegir la hora.

## C. Importes

- [ ] **C1 · Depósito propio.** Send link → Deposit → escribe `12,50`; luego `0` y luego el total.
  → Con 12,50 el botón y el cliente dicen 12,50 €. Con 0 o el total, error en la misma línea.
- [ ] **C2 · Post con depósito y luego el resto.** Post → Send link → Deposit.
  → Staff: «Balance before shipping». Cliente: «Rest vor dem Versand». 💳 Tras pagar el depósito, en el pedido
  «Request online payment» → Full: cobra justo lo que falta y el pedido queda Paid.
- [ ] **C3 · Descuento.** En el paso 2 «Give a discount» → Send link → Full.
  → Se cobra el total con descuento; el cliente ve la línea «Rabatt».
- [ ] **C4 · Cambiar el importe con el enlace enviado.** En el pedido, «Change amount».
  → El mismo enlace muestra el importe nuevo; si el cliente tenía Stripe abierto, esa página ya no sirve.
- [ ] **C5 · Precio cambiado en Stock.** Cambia el precio de una bola y la tarifa de Post en Stock.
  → New sale y la tienda usan los precios nuevos. Un pedido creado antes conserva su precio y su enlace.

## D. Pedido (staff)

- [ ] **D1 · Pintura en espera.** Pedido con pago online sin pagar.
  → «Painting starts once the online payment is confirmed»; no se puede empezar a pintar. Una pintura ya empezada se
  puede terminar.
- [ ] **D2 · Parar y volver a pedir.** «Stop online payment» y luego «Request online payment».
  → La tarjeta desaparece y el enlace del cliente dice que no hay pago abierto. El diálogo lo vuelve a pedir.
- [ ] **D3 · Entregar sin cobrar.** «Mark picked up» con el pago online abierto.
  → Pide cobrar; «cobrar y entregar» cobra y cierra la petición.
- [ ] **D4 · Efectivo con el enlace abierto.** Abre el pedido con el enlace enviado y sin pagar.
  → El panel Payment solo muestra los importes: no hay «Mark paid», «Deposit» ni «Correct payment». Para cobrar antes
  de la entrega, primero «Stop online payment» y entonces vuelve «Record payment». Al entregar, «Mark picked up» pide
  Cash/Card y cobra y entrega a la vez. 💳 Si el cliente paga online igual después, el pedido aparece en Needs
  attention para revisar en Stripe; «Mark reviewed» lo quita.
- [ ] **D5 · Cancelar.** Cancela un pedido con enlace enviado.
  → El enlace del cliente dice que el pedido está cancelado. 💳 Si ya había pagado online, el aviso recuerda devolverlo
  en Stripe.
- [ ] **D6 · 48 horas sin pagar.** Pedido con el enlace enviado hace más de 2 días.
  → Aparece en Needs attention; nunca se cancela solo.

## E. Cliente

- [ ] **E1 · Doble toque en pagar.** Toca el botón dos veces rápido.
  → Una sola página de Stripe.
- [ ] **E2 · Cerrar Stripe sin pagar.** 💳 Abre Stripe y vuelve atrás.
  → Vuelve al mismo enlace con todo lo escrito.
- [ ] **E3 · Idioma y textos.** Cambia DE/EN en el formulario y en la página de pago.
  → Todo cambia de idioma. El botón no menciona Stripe. Ningún texto habla de «Tier» o «pet». No aparece «Already
  agreed». Los datos que pusiste están en los mismos campos, sin bloques «Ändern».
- [ ] **E4 · Enlace ya pagado.** Abre el enlace de un pedido pagado.
  → Dice que está pagado y lleva a Track.
- [ ] **E5 · Pintura empezada.** Abre el formulario de un pedido cuya pintura ya empezó.
  → Se ve pero no se puede cambiar.

## F. Dispositivos

- [ ] **F1 · iPad del puesto** horizontal y vertical: New sale completo, pedido, Needs attention.
- [ ] **F2 · iPhone real con Safari:** formulario, página de pago, vuelta de Stripe.
- [ ] **F3 · Teléfono pequeño:** nada se corta y no hay que deslizar de lado.
