# Send link: venta a distancia con pago online — plan, 2026-12-10

Base: `origin/main` 950fb46 (= producción `57f7d34` + notas). Rama `feat/send-link-2026-12-10`.

## Lo que pidió el dueño (10 dic)

- Clientes que piden por WhatsApp. El staff crea la venta en New sale y le manda un enlace.
- El staff pone lo que ya tiene (nombre, teléfono, fotos que mandó por WhatsApp…). El cliente completa lo que falta,
  pone su correo y paga ahí con Stripe: **la mitad (depósito) o el total**. El staff elige el importe del depósito
  antes de mandar el enlace.
- Si el cliente ya mandó todo, el enlace es **solo de pago**. «Solo cuando se paga se puede continuar.»
- Después del pago es una venta normal: le llega el correo, sigue Agenda, pintura y recogida.

## Decisiones (dueño aceptó las tres por defecto el 10 dic)

1. **Sin pago:** la hora de pintura queda reservada. A las 48 h sin pago el pedido sale en Needs attention y el staff
   decide. Nunca se cancela solo.
2. **Pintar antes del pago:** bloqueado («solo cuando se paga se puede continuar»). El pedido y la Agenda dicen
   «Awaiting payment»; «Open painting» queda desactivado con «Painting starts once the online payment is confirmed».
   El staff puede levantar el bloqueo marcando un pago a mano (efectivo/tarjeta) o con «Stop online payment».
3. **Post con depósito:** no. Si algo va por Post, solo pago completo (el saldo no se cobra en la puerta).

## Flujo staff (inglés, iPad)

1. New sale igual que hoy: ornamentos → recogida/Post → «Create order».
2. En el paso 3 hay dos opciones grandes: **Customer is here** (QR + efectivo/tarjeta, como hoy) y **Send link**.
3. **Send link**:
   - «Add details and photos»: abre el mismo formulario del cliente en modo staff; todo es opcional, «Save» guarda lo
     que haya (nombre, teléfono, email, fotos, nombre de mascota/reverso, nota, dirección). No envía correo.
   - Pago online: **Full** (el saldo) o **Deposit** con importe editable (50 % por defecto, > 0 y < total). Con Post,
     Deposit desactivado.
   - El enlace se decide solo: si falta algo del formulario → enlace del formulario (el cliente completa y paga al
     final); si está todo → enlace solo de pago. La pantalla dice cuál y qué le falta al cliente.
   - «Send on WhatsApp» (abre `wa.me` con el teléfono si lo hay, un texto corto y el enlace) y «Copy link».
4. La misma tarjeta vive en el detalle del pedido: pedir pago online en una venta ya creada, cambiar el importe,
   reenviar, o «Stop online payment».

## Flujo cliente (alemán/inglés)

- **Enlace del formulario** `/form/:token`: datos y fotos del staff ya cargados; completa lo que falta. El botón final
  dice «Weiter zur Zahlung · 25,00 €» (con «Anzahlung» si es depósito): guarda y abre Stripe por ese importe.
- **Enlace de pago** `/pay/:token`: resumen del pedido (Kugeln, entrega, total, lo que se paga ahora y el saldo) y
  «Mit Stripe bezahlen». Stripe pide el correo si no lo tenemos.
- Vuelta de Stripe a `/track/:code`. Volver de Stripe no es pago confirmado: Track muestra el estado real.
- Si cierra Stripe sin pagar, todo queda guardado; el mismo enlace vuelve a ofrecer pagar.
- **Un solo correo:** mientras se espera el pago no sale «bestätigt»; al pagar sale la confirmación con el importe
  pagado (o «Zahlung erhalten» si ya había recibido la confirmación antes de pedir el pago).

## Casos límite (cada uno con prueba)

1. Nunca paga → reservado; Needs attention a las 48 h; nunca se borra solo.
2. Dos pestañas / doble toque → se reutiliza la sesión abierta de Stripe; al crear otra se expira la anterior; un
   segundo pago que llegue igual → Needs attention («Paid twice online: refund one in Stripe»).
3. Cambio de precio o de piezas después de pedir el pago → Full sigue al saldo nuevo; un depósito mayor o igual que el
   nuevo total se rechaza al pagar (409) y el staff lo vuelve a fijar.
4. El staff marca un pago a mano con el enlace abierto → se quita la petición y se expira la sesión abierta.
5. Cancelan un pedido pagado online → reembolso a mano en Stripe (la clave restringida no reembolsa); el aviso lo dice.
6. La sesión de Stripe dura poco (1 h); nunca se manda una URL de Stripe: cada «Pagar» crea o reutiliza una sesión.
7. Importe o moneda distintos a los esperados → Needs attention, sin marcar pagado.
8. Pedido cancelado → el enlace de pago no abre; un pago que llegue tarde → log de error y Needs attention.
9. Post con depósito → 400 al pedirlo.
10. Solo adornos terminados → no hay formulario; el enlace de pago sí sirve (pago de una pieza de stock reservada).
11. Webhook perdido → un job reconcilia las sesiones abiertas vencidas (pagada → se confirma; si no → vencida).
12. Clientes viejos abiertos (iPad sin recargar) → los campos nuevos son opcionales; nada nuevo es obligatorio.
13. Stripe sin configurar → el botón de pago responde 503 con texto claro; el staff no puede pedir pago online.
14. El importe siempre lo calcula el servidor; el endpoint público va detrás del token y con limitador.

## Esbozo técnico

- Flyway **V26**: en `orders`: `online_payment_mode` (FULL/DEPOSIT, null = sin pago online), `online_payment_deposit`,
  `online_payment_requested_at`, `online_payment_after_confirmation`. Tabla `online_payment` (`id`, `order_id`,
  `stripe_session_id` único, `checkout_url`, `amount`, `status` OPEN/PAID/EXPIRED/REVIEW, `created_at`, `expires_at`,
  `paid_at`).
- Endpoints: staff `PUT /api/orders/{id}/online-payment` (`{mode, deposit}`), `DELETE` para pararlo; staff
  `PUT /api/orders/{id}/customer-details` (multipart como el formulario, todo opcional); público
  `GET /api/pay/{token}` (resumen) y `POST /api/pay/{token}` → `{checkoutUrl}`.
- Webhook: si la sesión está en `online_payment`, la maneja `OnlinePaymentService` (nunca borra el pedido); si no, la
  tienda web como hoy.
- DTO del pedido: `onlinePayment {mode, amountDue, deposit, requestedAt, overdue}`. Agenda y detalle muestran el
  bloqueo; Needs attention incluye 48 h sin pago y pagos a revisar.
