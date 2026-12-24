# Ledger's Hoard

## App Dock

When opened beside a Faustus chat, this page registers `ledger_open`, `ledger_filter`, `ledger_view` through `window.HoardApp`. These tools resolve records by id or unique name, apply the app's filters and switch sections. Ambiguous names return candidates. The current section, focused movement or editor, and active view filters are reported. Account and category filters accept ids or unique names.

`dock/changed` refreshes the mounted views without a page reload. Existing pending form fields are retained by the app's refresh handlers. The standalone interface continues to use its normal routes and controls. The Dock tools are exposed through the host's `app_view` and `app_act`.


## El dinero de cada día

`cash_line` y `GET /api/cash?days=30|90|180|365` dan el saldo día a día desde hoy en la divisa del libro. Cuentan las cuentas que no son de ahorro (o las elegidas), las suscripciones, los cargos e ingresos que se repiten, las facturas por cobrar, los papeles de Kafka con importe y la media diaria de gasto de los últimos tres meses. Un papel que ha llegado sustituye a la estimación del mismo comercio si cae a veinte días o menos. La respuesta trae `lowest` (el día más bajo), `short_from` (el primer día bajo el colchón), `missing_cents`, `ways` (cobrar lo atrasado o traer de otra cuenta), `events` con su `uri` y `paid_papers`, los papeles que ya tienen su pago en el libro. `scenario_id` añade un escenario sobre la misma línea. Para contestar «¿llego a fin de mes?» o «¿puedo permitirme esto?», esta es la herramienta.

Si `cash_line` o `forecast_month` traen `asked`, no se sabe cuánto quedará: falta el saldo de una cuenta (`accounts`) o lo que entra al mes (`income`). No digas lo que falta ni lo calcules; cuenta lo que trae `told` y pregunta. `money_say` (`POST /api/money/say`) guarda la respuesta: `account` con `balance` de hoy, o `income` con su `day` (0 si no entra nada fijo). `money_asked` dice qué queda por saber.

`cash_settings` y `/api/cash/settings` guardan el colchón, las cuentas que se miran y si se cuenta el gasto diario. `POST /api/cash/papers/close` cierra en Kafka un papel ya pagado. Si va a faltar dinero, la agenda de la familia recibe el día y cuánto falta. No hace falta modelo.

## Facturas por pagar

Una factura que llega por correo con un día para pagarla no es un gasto todavía. `mail_bills` y `GET /api/mail/bills` las listan con su día. Cuentan en `cash_line` y en la agenda, salvo que el mismo papel esté ya en Kafka. Se cierran solas cuando entra un movimiento con su importe y su comercio, a mano o desde el banco; `mail_accept` con su `message_id` la apunta como pagada hoy, o en la `date` que se diga. Si ese pago se borra, vuelve a estar por pagar.

## Deshacer

Cada cambio, venga de la página o de un asistente, se puede devolver: `undo_list` enseña los últimos y `undo_change` devuelve uno. Si lo mismo ha cambiado después, contesta con un conflicto y no toca nada. Lo que sale de Ledger (un correo enviado, una lectura del buzón, un papel cerrado en Kafka) no entra. `GET /api/undo` y `POST /api/undo` hacen lo mismo desde la página, en Ctrl Z.

Cada escritura de un agente queda además en `agent_journal.jsonl` con su antes y su después (`GET /api/agent/changes`), y la persona la deshace desde Cambios, en el Hub. `x-undo`, en el catálogo, dice antes de llamar si una herramienta tiene vuelta atrás.

## Propuestas

Con `_mode: "propose"`, las herramientas que crean, cambian o borran movimientos, categorías y presupuestos, suscripciones, cobros y escenarios no escriben: dejan una propuesta que la persona decide campo a campo donde lo lee, o en la barra de arriba si es algo nuevo. `proposal_open`, `proposal_add` y `proposal_ready` sirven para una propuesta con varios cambios y su porqué; `proposal_get` dice en qué quedó.

## Objetivos de ahorro

`savings_goals` lista los objetivos o devuelve uno con su historial. `savings_goal_create` fija un importe y una moneda, `savings_goal_update` cambia el objetivo o lo archiva, y `savings_goal_contribute` registra aportaciones positivas y retiradas negativas. El progreso y la aportación mensual estimada se devuelven en céntimos. La misma función está en Objetivos de ahorro y en `/api/savings-goals`.

## Próximos vencimientos

`upcoming_finances` y `GET /api/agenda/upcoming` devuelven los vencimientos y sus enlaces hasta dos semanas desde hoy. Resumen usa la misma agenda que se comparte con la familia. Los cobros pendientes próximos aparecen en su fecha y los vencidos figuran hoy con dirección directa a su ficha. Los pagados y pausados quedan fuera de la agenda de cobros.

Un cobro del correo en una divisa que la cuenta no lleva sale en `mail_review` con `foreign: true` y `account_currency`. No se apunta con el importe del correo: `mail_accept` pide `amount` con lo que cobró el banco. Si se deja ahí, `import_csv_commit` lo casa con su línea del extracto y lo cuenta en `matched_foreign`.

`import_movements` y `GET /api/imports/:id` devuelven el lote y los movimientos que añadió o casó, con sus direcciones de familia. `next_offset` indica cómo continuar un lote largo. Cada vínculo se guarda al registrar la importación. `statement` indica cuenta, divisa, inicio y fecha de cierre sugerida. Si el OFX o QFX trae `LEDGERBAL` en la divisa de la cuenta, `statement_cents` lleva el saldo contable. Los movimientos ya importados permiten guardar un lote OFX para el cuadre. La ficha del lote usa los mismos puntos de entrada de cuadre y guardado que Cuentas. `movement_imports` y el campo `imports` de `GET /api/entries/:id` devuelven las direcciones de los extractos asociados a un movimiento.

`forecast_month` y `GET /api/forecast/month` incluyen saldos pendientes de facturas con vencimiento desde hoy en la divisa del resumen. Las partidas de tipo `receivable` llevan `uri` y `path`. Si ya hay factura para un pagador en el mes proyectado, se usa su saldo pendiente en lugar de su ingreso recurrente estimado. En el mes actual, el objeto `overdue` contiene el importe vencido, las direcciones de las facturas y el saldo alternativo si se cobran. Resumen carga la previsión por separado y su reintento vuelve a consultar solo `GET /api/forecast/month`.

`receivable_record_payment` y `POST /api/receivables/:id/payments` vinculan un ingreso existente por `entry_id`. La respuesta devuelve la factura y los abonos con sus direcciones de familia. `GET /api/receivables/:id/payment-candidates?q=…` busca ingresos en la misma divisa con importe disponible. La API y MCP aceptan `amount_cents` para aplicar parte de un ingreso agrupado. Por defecto proponen el menor importe entre el disponible y el saldo pendiente. La factura se liquida cuando el saldo llega a cero. La agenda y los avisos nuevos usan el saldo pendiente. Los borradores que ya estaban preparados conservan su texto editable. `GET /api/entries/:id` devuelve las facturas vinculadas en `receivables` y el importe que queda por aplicar en `receivable_available`. `receivable` conserva la dirección singular para clientes existentes. `receivable_unlink_payment` y `DELETE /api/receivables/:id/payments/:paymentId` liberan el importe aplicado y reabren la factura si se había liquidado por sus abonos. `paymentId` es el identificador de la asignación en `payments`. `receivable_payment_candidates` y `GET /api/entries/:id/receivable-candidates?q=…` localizan facturas pendientes desde la dirección de un ingreso. Devuelven el importe disponible, la cantidad sugerida y la dirección de cada factura para abrirla o aplicar un abono. Cobros combina `q` con `status` en `#/cobros` y lleva estos parámetros a la ficha cuando se abre un resultado. Así puede volver al listado filtrado.

## Cuadre de extractos

`compare_statement_balance` y `POST /api/accounts/compare-statement` comparan `statement_balance` con el saldo de `account_id` a fecha `at`. `from` indica el inicio del periodo que se quiere revisar. La diferencia es el saldo del extracto menos el del libro, en céntimos. La acción de Cuentas enlaza a los movimientos del periodo y abre sus justificantes. `evidence` devuelve los movimientos recientes con direcciones de justificantes dentro de la cuenta y fechas elegidas.

`save_statement_closing` registra un cierre por cuenta y fecha. `statement_closings` lista los cierres o devuelve uno por ID con su diferencia actual. Cuentas abre `hoard://ledger/statement-close/<id>` con el saldo comunicado, el descuadre al guardar y la comparación actual. `statement_document_review` lista los gastos del cierre con un filtro por justificante y devuelve la dirección de cada movimiento. En el cierre se usa el diálogo habitual para vincular por dirección o desde la memoria.

## Buscar y vincular justificantes

`find_family_documents` y `POST /api/family/documents/search` buscan documentos por el texto indicado en la memoria central. Devuelven título, app y dirección. El diálogo Vincular documento añade el resultado a un movimiento directamente. La dirección se puede introducir a mano y editar su etiqueta en el mismo diálogo. `publish_movement_document` y `POST /api/entries/:id/docs/publish` publican las dos direcciones como relación `purchase` en las referencias de la familia y en la memoria central. El diálogo informa de cada resultado por separado.

`link_payment_document` y `POST /api/family/documents/link-payment` reciben la dirección de un justificante, el importe y la fecha del gasto. La moneda y el comercio ayudan a elegir la coincidencia. La respuesta devuelve la referencia del movimiento vinculado o los candidatos. `tx_id` permite elegir uno, y repetir el vínculo conserva la misma referencia. Buscar pago puede rellenar la dirección y el título desde la memoria central y lanzar la búsqueda con el importe y la fecha ya escritos.

## Conciliación de compras

`reconcile_purchase` y `POST /api/family/reconcile-purchase` aplican entregas parciales a un gasto en su propia moneda. La entrega v1 conserva las líneas con sus referencias, el origen, el justificante y sus revisiones y localizadores. Las líneas con importe cero quedan pendientes. `family_delivery_get` recupera por `request_id` el resultado confirmado. `purchase_reconciliations` lista el detalle de un movimiento, con el importe aplicado y el pendiente en unidades menores de su moneda. La ficha del movimiento muestra las líneas y permite conciliar y abrir el justificante.

`purchase_line_payments` y `POST /api/family/purchase-line-payments` reciben identificadores de línea y devuelven, por línea y moneda, lo recibido y lo pagado con cada petición y su movimiento, sea cual sea la app que envió el pago. `origins` limita la consulta a las direcciones de origen indicadas cuando un identificador se repite entre pedidos.

## Categorías y recibos

`category_trend` y `GET /api/reports/category` siguen una categoría (con sus subcategorías) mes a mes: gasto neto, mismo mes del año anterior, media de los meses completos, mes más alto y principales comercios, por moneda. La página lo dibuja en el detalle de la categoría y el copiloto recibe la serie que está en pantalla.

`explain_charge` y `GET /api/charges/explain` comparan un cargo con el último aceptado del mismo comercio. Aceptan `tx_id`, `merchant` o el `message_id` de un recibo en revisión del correo. Si la nota, el correo o los documentos vinculados traen kWh, m³, GB o el periodo facturado, reparten la diferencia entre consumo y precio por unidad. También dan los días entre cargos, el importe de hace un año y lo habitual. Cuando los datos no dicen la causa, la respuesta lo indica. Está en la ficha del movimiento y en la revisión del correo.

## Enviar un movimiento a análisis

`movement_dataset_projects` lista proyectos personales, `send_movement_dataset` registra en Atlas una tabla de la revisión del movimiento y llama a `dataset_from_revision` con su esquema y clave de fila. `movement_datasets` lista los envíos y `retry_movement_dataset` consulta el resultado por su clave original antes de repetirlo. La ficha ofrece **Enviar a análisis** y el enlace devuelto por el destino. Los envíos pendientes conservan la revisión original en Ledger.

`send_statement_dataset` envía todos los movimientos del periodo del cierre, con una fila por movimiento y la misma tabla que se descarga desde `csv_path`. `statement_datasets` devuelve los envíos del cierre y sus direcciones confirmadas. La tabla conserva el origen y la revisión utilizados. Si cambia un movimiento del periodo, el siguiente envío parte de una revisión nueva.

## Collection mail service

`receivable_send` and the Cobros Enviar control use `mailSend(..., {mode:"send"})` from shared `fam-services.js`. Only `ok:true, state:"sent", sent:true` marks the notice sent. Errors, saved drafts and uncertain SMTP replies retain its editable text and error for review. Concurrent sends of one notice are rejected, as are discarded notices and reminders for paused/paid invoices (a thank-you draft for a paid invoice is valid).

`receivables.auto_send` is false by default and is editable in Plazos y tono / PUT /api/receivables/settings. Enabling it sends new notices only; it does not resend existing drafts or day-14 escalations. The person must request a manual send or enable that option. Incoming mail still uses its existing router. The shared mail service supports remote drafts and attachments through Hub tools; Cobros sends its existing notice text.

For incoming mail, the local helper requires the installation's Hub and data directory, including in explicit `faustus` mode. The defaults are loopback port 8810 and the app's `data` directory. Installations with other addresses or directories can declare them with `HOARD_MAIL_REAL_HUB_URLS` and `HOARD_MAIL_REAL_DATA_DIRS`. Without a gateway, isolated runs return `isolated: "hub"` or `isolated: "data"` and an error in Spanish and English.

## Family addresses, related records and family links

- `x-family.open` resuelve direcciones de movimientos, cuentas, categorías, suscripciones, cobros, escenarios, sus líneas e importaciones. Al abrir una ficha por dirección, Ledger enfoca el elemento y ofrece copiar su dirección. La ficha de movimiento conserva los filtros al volver al listado.
- `GET /api/family/related?uri=hoard://ledger/tx/<id>` (plus `/related/open` and `/related.js`): what other apps know about the shop or payee. The question is the words of the stored concept only (every token with a digit is dropped; no amount, balance, account, category, note, tag or document), the scope is always the personal sphere, and whatever else the page sends is ignored. Transfers, concepts with no word left and addresses that are not a movement answer `{ok: false, reason: "declined"}` without asking the memory.
- `GET`/`POST /api/family/open`, `GET /api/family/open/describe`, `GET /api/family/uri-links.js`: family links. The page uses them for `hoard://` references written in a movement's note.
- La ficha del movimiento muestra los justificantes y termina con Relacionado en la familia. Los enlaces de justificantes y las direcciones en notas usan el resolvedor común.
