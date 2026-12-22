# Ledger's Hoard

Libro de cuentas doméstico local: cuentas, movimientos con categoría, presupuestos, informes, importación de extractos, pagos leídos del correo, gastos compartidos y el dinero de cada día por delante, guardado en una base SQLite local.

English version: [`README.md`](README.md).

## Qué es

Ledger's Hoard es una pequeña aplicación web (Express + React) que guarda el libro de cuentas doméstico en una base SQLite local. Los importes de los movimientos se guardan en céntimos enteros. Puedes trabajar con los mismos registros desde la interfaz o por MCP, también desde Faustus.

Es una app de la familia Hoard y funciona sola. A través de los servicios de la familia lee el correo de pagos, envía avisos de cobro, te notifica y aparece en la agenda. La interfaz está en español y en inglés: el idioma se cambia al pie de la ventana o en **Ajustes**.

## Qué hace

**La ventana**
- Cinco sitios: Resumen, Movimientos, Cuentas, Por venir e Informes. Las listas tienen su detalle al lado: se elige una fila y se edita ahí. Se usa igual en el móvil.
- `Ctrl K` busca un movimiento por comercio o importe y hace cualquier cosa de la app, `Espacio` echa un vistazo a la fila elegida y el botón derecho enseña lo que se puede hacer con ella, también llevarla a otra app de la familia. Las filas se pueden arrastrar.
- **Deshacer** (`Ctrl Z`) devuelve el último cambio, sea editar, borrar, importar un extracto o un cambio en varios movimientos a la vez. Si alguien ha tocado lo mismo después, lo dice y no lo pisa. Un asistente también puede deshacer lo suyo.
- **Propuestas**: un asistente puede proponer en vez de escribir. Cada cambio espera sobre su campo, con lo que había y lo que habría, y se aplica o se descarta de uno en uno o todo junto. Lo que quiere crear espera en la barra de arriba.
- Lo que apunta un asistente se deshace desde **Cambios**, en el Hub. Un movimiento, una suscripción o un cobro que haya creado se va entero; un gasto que se unió a un movimiento del banco solo pierde su papel.

**El dinero de cada día**
- **Por venir > Previsión** dibuja el saldo día a día, de uno a doce meses, desde lo que hay hoy: suscripciones, cargos e ingresos que se repiten, facturas por cobrar y el gasto diario medio, que se puede quitar.
- También cuenta los papeles de Kafka que llevan un importe: el recibo que ha llegado sustituye a la estimación del mismo comercio. Cuando un papel ya se ha pagado, se cierra en Kafka desde aquí.
- Dice qué día se queda más bajo, si baja del colchón que elijas, cuánto falta y **cómo llegar**: qué facturas atrasadas lo cubren o cuánto traer de otra cuenta. Si faltará dinero, la agenda de la familia lo sabe. Mientras nadie haya dicho cuánto hay en la cuenta, o casi no entre dinero, Ledger no dice lo que falta: cuenta lo gastado y los recibos del mes, y pregunta ahí mismo el saldo y lo que entra.
- Los escenarios se comparan sobre la misma línea: un gasto o un ingreso de una vez, cada mes o cada trimestre.

**Movimientos y cuentas**
- Cuentas (efectivo, banco, tarjeta, ahorro, otra) con su moneda y saldo inicial. Archiva las cuentas que tengan movimientos o supuestos de previsión vinculados. **Saldo en una fecha**, en Cuentas, da el saldo registrado de cada cuenta hasta el día elegido, incluido, en su propia moneda. Introduce el saldo de cierre de un extracto para ver la diferencia y abrir los movimientos de esa cuenta y periodo. Desde el cuadre puedes abrir los justificantes del periodo en sus aplicaciones y guardar el cierre. El cierre conserva el saldo declarado y muestra la diferencia con los movimientos registrados al abrirlo. Desde el cierre puedes descargar el CSV o enviar todo su periodo a análisis. **Revisar justificantes de gastos** permite filtrar los gastos del periodo y vincular cada justificante sin salir del cierre.
- Categorías de gasto e ingreso con categoría padre opcional, color y presupuesto mensual editable; con **Pasar lo que sobre**, lo que no se gasta se suma al mes siguiente. La primera vez se crea un conjunto por defecto en español.
- **Reglas de categoría**: «si la contraparte contiene X, va a la categoría Y» (también por concepto y por signo). La IA de la familia las propone a partir de las contrapartes sin categoría y el historial propone las que ya se deducen; solo se guardan las que aceptas. Se aplican solas a lo que entra por importación o por correo, y **Ver a qué afectan** enseña qué movimientos ya guardados tendrían categoría antes de aplicarlas. Cada regla cuenta sus usos y se puede pausar o borrar (Categorías → Reglas automáticas).
- Lista de movimientos por días, con filtros (fechas, cuenta, categoría, texto, etiqueta, sin categoría), orden por cualquier columna y totales de lo que se ve. Se apunta en la primera línea, y se pueden elegir varios para cambiar su categoría o borrarlos.
- Transferencias entre cuentas (dos movimientos enlazados): cambian saldos, pero quedan fuera de ingresos, gastos y presupuestos.
- **Buscar un pago por importe** encuentra gastos del mismo importe hasta cinco días antes o después de una fecha. Puedes filtrar por moneda y usar el comercio para ordenar las coincidencias. Puedes elegir un justificante desde la memoria central o indicar su dirección. Ledger lo vincula al pago exacto o te permite elegir un candidato en los resultados.
- En **Papeles**, dentro del detalle de un movimiento, busca en la memoria central y vincula un justificante en un paso. También puedes guardar una referencia `hoard://app/tipo/id` en un movimiento y editar su etiqueta. Al pulsarlo se abre en su app si el Hub conoce su dirección. **Publicar vínculo** registra el enlace de vuelta al movimiento en las referencias de la familia y en la memoria central.

- En la ficha de un gasto, **Conciliación de compras** muestra cantidades recibidas, líneas pagadas y pendientes, y el importe que queda por conciliar. Admite entregas parciales en la moneda del movimiento y abre sus justificantes.
- El manifiesto anuncia que `reconcile_purchase` acepta entregas y artículos del inventario que envía la app de la casa (`homehoard/delivery`, `homehoard/item`), para que la familia pueda dirigirlos aquí.

- En la ficha de un movimiento, **Enviar a análisis** crea una tabla en el proyecto elegido y envía esa revisión a análisis. La ficha permite abrir el conjunto confirmado o reintentar un envío pendiente.

**Importación**
- CSV del banco: se detectan separador, cabecera, formatos de fecha, coma decimal y columnas separadas de cargo/abono; el mapeo se puede corregir, la vista previa muestra duplicados y repetir una importación es seguro. Abre un lote tras importarlo o desde el historial para ver qué movimientos añadió o casó. La ficha de cada movimiento enlaza con su extracto importado. Cuadra y guarda el cierre desde el lote con la cuenta y las fechas ya preparadas. Si un OFX o QFX incluye saldo contable en la divisa de la cuenta, lo rellena aunque todos los movimientos ya estén importados.
- Extractos OFX/QFX.
- Una fila del banco que coincide con un movimiento ya registrado desde el correo o a mano se une a él en lugar de crear un segundo movimiento.
- Un cobro cuyo correo viene en otra divisa espera en **Correo** y se apunta cuando llega el extracto, venga antes uno u otro: los euros son los del banco; la tienda y la categoría, las del correo.

**Informes y previsión**
- Resumen del mes: gastos, ingresos, lo que queda y cuánto se ha gastado del presupuesto, en qué se va por categoría (con su presupuesto, o con sus doce últimos meses y lo que suele ser), saldos, lo leído del correo y **Hasta fin de mes**, con cada partida. La previsión incluye lo que queda por cobrar de las facturas que vencen desde hoy. Cada partida abre la factura y sustituye la estimación de ingreso del mismo pagador en ese mes. En el mes actual, **Con las facturas atrasadas** dice cuánto habría si llegan esos cobros. La previsión se carga por separado y permite reintentar si falla.
- Comparación del mes con el anterior y con la media de los tres anteriores, total y por categoría.
- Informes de ingresos frente a gastos mes a mes, gasto por categoría y año entero por mes y categoría, en gráfico o en tabla. Los informes de cargos recurrentes y fuera de lo normal enlazan a los movimientos en los que se basa cada resultado.
- «Cargos fuera de lo normal»: un cargo repetido en pocos días, un pico frente a la mediana del comercio, un cargo extra de un comercio mensual, un primer cargo grande. Son señales para revisar, no prueba de fraude.
- **Mes a mes, por cuenta** compara un escenario con lo ya apuntado o con otro escenario, a 3, 6, 12 o 24 meses. La API y MCP aceptan de 1 a 24.
- **Ahorro** registra aportaciones y retiradas para alcanzar un importe en su moneda, con fecha opcional y un cálculo orientativo de la aportación mensual. Las aportaciones al objetivo se registran aparte de los movimientos del libro.
- Avisos de presupuesto y de renovación, aviso de cargo tras cancelar y comprobación diaria de facturas vencidas.

**Correo**
- En **Correo > Cómo se lee el correo** puedes elegir entre automático (primero la pasarela del Hub), solo Hub o el ayudante de correo de Faustus. El ayudante usa el Python de Faustus y requiere una instalación reconocida y permiso para Ledger en la configuración de correo de Faustus. Ledger registra los pagos detectados como gastos y los reembolsos como movimientos positivos, con fecha del cargo, comercio, importe, número de pedido si está disponible y confianza.
- El correo de baja confianza y los importes por encima del límite de revisión van a una cola. Puedes aceptar o ignorar un elemento y deshacer un pago registrado. Ledger señala posibles duplicados y omite mensajes repetidos y pedidos coincidentes al importar.
- Una factura que te piden pagar no se apunta como gasto: espera en **Por pagar** con su día, cuenta en la previsión y se cierra sola cuando su pago entra en el libro. Un recordatorio la completa en lugar de repetirla.
- Si un pedido acaba costando otra cosa, el movimiento toma el importe final. El correo de quien te pide una factura tuya no es un cobro.
- Pegado de un recibo que no está en la bandeja.
- Ledger trata el texto del correo como dato no fiable y conserva un fragmento corto del cuerpo junto con el asunto y los datos extraídos del pago.

**Suscripciones**
- Añade suscripciones a mano o búscalas en el correo o en cargos repetidos. Consulta el coste mensual y anual por moneda, el historial de precios, el próximo cargo y el fin de prueba, y pausa o cancela suscripciones. Consulta también el listado de próximos cargos.

**Gastos compartidos**
- Reparte un gasto que has pagado entre personas (por partes, importe o a partes iguales); saldo por persona y devoluciones, aplicadas primero a la parte abierta más antigua.

**Cobros (facturas que emites)**
- Facturas con cliente, concepto, importe, vencimiento, referencia e instrucciones de pago.
- Por defecto, Ledger prepara un recordatorio sencillo tras 1 día de retraso y otro más firme tras 7, y genera una notificación interna tras 14 días. Los plazos se pueden cambiar. Puedes editar y enviar los borradores mediante el servicio de correo del Hub. El envío automático está desactivado por defecto y Ledger conserva el borrador editable si el servicio no confirma el envío.
- Abre una factura y elige **Vincular ingreso** para conciliar abonos ya registrados en el libro. La ficha muestra lo cobrado, lo que queda por cobrar y un enlace a cada movimiento. Las propuestas buscan ingresos que coincidan con el saldo pendiente en la misma divisa. La agenda financiera muestra el saldo pendiente. Busca por cliente, referencia o concepto en el listado. Al volver de una ficha se conservan la búsqueda y el estado seleccionado. Puedes repartir un ingreso entre varias facturas con el importe sugerido o con el que elijas. Desde la ficha del ingreso, usa **Aplicar a factura** para buscar y pagar facturas pendientes por cliente, referencia o concepto. La ficha muestra las facturas vinculadas, lo aplicado a cada una y cuánto queda para otro abono. Pulsa **Desvincular** junto a un abono para recuperar ese importe. Si el abono había liquidado la factura, esta vuelve a la lista de pendientes.

**Ingresos por ventas**
- Registra el ingreso de un lote de ventas de la app de ventas de la familia, un movimiento por moneda y día, de forma idempotente.

**Agenda financiera**
- **Próximos vencimientos**, en Resumen, reúne cobros pendientes, renovaciones, cargos previstos y deudas compartidas hasta dentro de dos semanas. Cada fila abre su vista de Ledger.

## Cómo se ejecuta

Requiere Node.js 22.13 o posterior (usa `node:sqlite` integrado). Sin módulos nativos ni Docker.

```sh
git clone https://github.com/Luissalet/LedgersHoard.git
cd LedgersHoard
npm install
npm run build
npm start   # http://127.0.0.1:5180
```

`npm run open` arranca el servidor y abre el navegador en Windows. `npm run dev` ejecuta la API y Vite a la vez. Con `npm start`, el servidor escucha en `127.0.0.1` y busca hasta 100 puertos por encima del preferido si está ocupado. Usa `PORT_STRICT=1` para limitarlo al puerto preferido. Para permitir que `npm run open` o `npm run dev` busquen otro puerto, indica `PORT` y deja `LEDGER_PORT` sin definir.

| Variable | Para qué sirve |
| --- | --- |
| `LEDGER_PORT` / `PORT` | Puerto preferido (por defecto `5180`). |
| `PORT_STRICT=1` | Con `npm start`, falla si el puerto preferido está ocupado. |
| `LEDGER_DATA_DIR` | Carpeta de datos (por defecto `data/` dentro de la carpeta de la app, ignorada por Git). |
| `LEDGER_ALLOWED_HOSTS` | Nombres de host extra aceptados tras un túnel, separados por comas, exactos o `*.sufijo`. |
| `LEDGER_FAUSTUS_DIR` / `FAUSTUS_DIR` | Carpeta de Faustus para el ayudante local de correo (también se puede indicar en **Ajustes**). Consulta las [notas de integración](docs/API.md) para ver otros ajustes de correo. |
| `LEDGER_MAIL_SCHEDULER=0` | Desactiva las lecturas programadas del correo y la comprobación diaria de facturas vencidas. |
| `LEDGER_ALERTS=0` | Desactivar la comprobación horaria de avisos. |
| `LEDGER_URL`, `LEDGER_TOKEN_FILE` / `LEDGER_TOKEN` | Dirección HTTP local y token del puente MCP. El fichero de token predeterminado es `mcp-token` en la carpeta de datos. Si la app arranca en otro puerto, indica su dirección efectiva en `LEDGER_URL`. |
| `VITE_PORT`, `LEDGER_API_PORT` | Puerto preferido de Vite (por defecto `5173`) y puerto de la API al ejecutar Vite por separado. `npm run dev` configura el puerto de la API. |
| `HOARD_HUB_URL`, `HOARD_EVENTS=0` | Dirección alternativa del Hub e interruptor para desactivar la emisión de eventos de la familia. |
| `LEDGER_FAUSTUS_URL` / `HOARD_FAUSTUS_URL`, `HOARD_FAUSTUS_TOKEN` | Dirección y token opcional del copiloto. Si no indicas una dirección, prueba los puertos locales `7000` y `7001`. El copiloto consulta también la ubicación indicada por el Hub. |
| `HOARD_COPILOT=0` | Desactivar el botón y las rutas del copiloto de Faustus. |

Para usar un túnel privado, añade sus nombres de host a `LEDGER_ALLOWED_HOSTS`. Los navegadores compatibles con PWA pueden instalar la app.

## Conectar un asistente (MCP)

`server/mcp.js` (también disponible con `npm run mcp`) es un servidor MCP por stdio. Reenvía las llamadas a las herramientas de Ledger a la app en marcha, que se ocupa de acceder a la base de datos. Mantén la app abierta mientras trabaje el asistente.

```json
{
  "command": "node",
  "args": ["C:/ruta/a/ledgers-hoard/server/mcp.js"],
  "env": { "LEDGER_URL": "http://127.0.0.1:5180", "LEDGER_TOKEN_FILE": "C:/ruta/a/ledgers-hoard/data/mcp-token" }
}
```

`faustus-plugin.json` describe la app para Faustus, con la comprobación de salud en `GET /api/health`, la pista de arranque y el comando MCP. Ledger registra 108 herramientas:

| Área | Herramientas |
| --- | --- |
| Cuentas y categorías | `list_accounts`, `upsert_account`, `list_categories`, `upsert_category`, `set_budget`, `money_asked`, `money_say` |
| Reglas de categoría | `category_rules_list`, `category_rule_save`, `category_rule_delete`, `category_rules_apply`, `category_rules_suggest` |
| Movimientos | `add_entry`, `list_entries`, `search_entries`, `update_entry`, `delete_entry`, `transfer`, `balance`, `tx_find`, `tx_attach_doc` |
| Informes | `upcoming_finances`, `summary`, `budget_status`, `months_report`, `report_year`, `month_compare`, `category_trend`, `explain_charge`, `recurring_candidates`, `spending_anomalies`, `mail_spending` |
| Dinero de cada día | `cash_line`, `cash_settings` |
| Previsión | `forecast_month`, `list_scenarios`, `get_scenario`, `create_scenario`, `add_scenario_line`, `update_scenario_line`, `delete_scenario_line`, `cash_forecast`, `compare_cash_forecasts` |
| Importación CSV y OFX/QFX | `import_csv_preview`, `import_csv_commit`, `import_movements`, `movement_imports` |
| Correo | `mail_status`, `mail_scan`, `mail_review`, `mail_bills`, `mail_accept`, `mail_ignore`, `mail_undo`, `mail_paste`, `mail_reset` |
| Suscripciones y avisos | `subscriptions_list`, `subscription_create`, `subscription_update`, `subscriptions_upcoming`, `subscription_delete`, `alert_settings`, `ledger_notifications` |
| Gastos compartidos | `split_add`, `splits_balance`, `split_settle` |
| Facturas emitidas | `receivables_list`, `receivable_add`, `receivable_update`, `receivables_check`, `receivable_drafts`, `receivable_send`, `receivable_payment_candidates`, `receivable_record_payment`, `receivable_unlink_payment`, `receivable_mark_paid` |
| Ventas | `income_from_sales` |
| Objetivos de ahorro | `savings_goals`, `savings_goal_create`, `savings_goal_update`, `savings_goal_contribute` |
| Cuadre y cierres de extractos | `compare_statement_balance`, `save_statement_closing`, `statement_closings`, `statement_document_review` |
| Justificantes | `expense_record`, `find_family_documents`, `publish_movement_document`, `link_payment_document` |
| Conciliación de compras | `reconcile_purchase`, `purchase_reconciliations`, `purchase_line_payments`, `family_delivery_get` |
| Deshacer | `undo_list`, `undo_change` |
| Propuestas | `proposal_open`, `proposal_add`, `proposal_ready`, `proposal_list`, `proposal_get`, `proposal_decide`, `proposal_undo`, `proposal_document` |
| Envío a análisis | `movement_dataset_projects`, `movement_datasets`, `send_movement_dataset`, `statement_datasets`, `send_statement_dataset`, `retry_movement_dataset` |

Los nombres de cuenta y categoría se resuelven de forma aproximada y sin acentos. Si son ambiguos se devuelven candidatos para que el asistente pregunte. `mail_undo`, `mail_reset` y `subscription_delete` exigen `confirm: true`. `delete_entry` recibe un ID y sus instrucciones indican al asistente que pregunte antes de borrar. Con `_mode: "propose"`, crear, cambiar o borrar movimientos, categorías, suscripciones, cobros y escenarios queda como propuesta.

Consulta el catálogo con `GET /api/agent/tools` y llama a una herramienta con `POST /api/agent/call` y el token de Ledger. Consulta la [API local](docs/API.md) para ver las rutas HTTP nativas.

## Conexión con Faustus y la familia Hoard

La herramienta de solo lectura `ledger_link_health` acepta una llamada HTTP autenticada sin argumentos. Devuelve el ID y el estado de la app sin consultar cuentas, movimientos o correo ni programar un barrido de presupuestos.

- **Copiloto**: cada página tiene un botón flotante de Faustus que abre el asistente en un panel lateral. La conversación vive en Faustus; esta app la retransmite e informa al asistente de la página, el mes, los filtros y el formulario abierto. Cuando el asistente termina un turno, la página recarga sus datos en el sitio sin perder lo que habías escrito.
- **Materiales**: movimientos, meses, cuentas, facturas emitidas, suscripciones, cierres de extracto y escenarios se ofrecen a cualquier app de la familia con su vista previa y sus formatos (gasto, tabla CSV, plazo y calendario, y el mes contado en Markdown). `expense_record` recibe el gasto de cualquier app, por ejemplo una factura archivada: si el banco ya lo había traído lo enlaza con su papel en lugar de repetirlo, y si no, lo apunta en la cuenta y la categoría de siempre para ese comercio.
- **App Dock**: abierta junto a un chat de Faustus, la página registra `ledger_open`, `ledger_filter` y `ledger_view` para que el asistente abra registros, aplique filtros y cambie de sección.
- **Hub** proporciona la pasarela de correo, las notificaciones (horas de silencio y móvil), la agenda de contactos para los gastos compartidos y la agenda familiar. `GET /api/family/agenda` usa el token de Ledger e incluye cobros por vencer y vencidos, renovaciones, fin de pruebas, cargos esperados y deudas compartidas antiguas. Desde el calendario de la familia se cambia el día de una factura o del próximo cobro, se marca una factura cobrada o una por pagar ya pagada, y cada cambio se deshace.
- **Skills**. `faustus-plugin.json` nombra la skill familiar `household-ledger-month-close`. Cuando Ledger tiene skills instaladas, el puente MCP también ofrece `skills_list` y `skill_read`. Usa `HOARD_SKILLS=0` para desactivar esas herramientas MCP.
- El bloque `x-knowledge` del manifiesto dice a la memoria central de la familia qué sabe esta app: no escribe ningún tipo; los eventos que emite (`ledger.mail.recorded`); y las tablas que su catálogo puede leer (`accounts`, `categories`, `entries` sin sus columnas ocultas). Ver docs/KNOWLEDGE.md del Hub.

Todo esto es opcional: sin el hub o sin Faustus, las funciones locales siguen funcionando y las que necesitan otra app lo dicen.

**Direcciones, elementos relacionados y enlaces de la familia.** Ledger abre por dirección movimientos, cuentas, categorías, suscripciones, cobros, escenarios, líneas de escenario e importaciones. Al llegar, enfoca el elemento y permite copiar su dirección. La dirección de un movimiento en la familia es `hoard://ledger/tx/<id>`; el manifiesto (`x-family.open`) le dice al Hub que se abre en `#/movimientos?tx=<id>`, la vista de ese único movimiento. Esa vista enseña **Relacionado en la familia**: lo que las demás aplicaciones saben del comercio o del beneficiario. El servidor construye la consulta con el movimiento guardado y solo envía las palabras de su concepto, en la esfera personal: se descarta toda palabra que lleve una cifra, así que no sale ningún importe, fecha, número de tarjeta o de cuenta ni referencia, y tampoco la cuenta, el saldo, la categoría, la nota, las etiquetas ni los documentos vinculados. Los traspasos entre tus cuentas, los movimientos cuyo concepto se queda sin palabras y las direcciones que no son de un movimiento se rechazan sin preguntar. Una referencia `hoard://` escrita en la nota de un movimiento se enseña como un enlace que abre el elemento en la aplicación que lo guarda. Código: `server/related.js`; pruebas: `tests/related.test.js`.

## Datos y seguridad

- La carpeta de datos contiene `ledgers-hoard.db`, una base SQLite con WAL y migraciones versionadas, y `mcp-token`, un token aleatorio que se genera cuando hace falta y se reutiliza al reiniciar. Git ignora la carpeta predeterminada `data/`.
- El filtro de peticiones acepta los hosts de bucle local (`localhost`, `127.0.0.1`, `[::1]`) y los configurados en `LEDGER_ALLOWED_HOSTS`. Permite la navegación de nivel superior entre sitios y el App Dock desde orígenes reconocidos de Faustus, y bloquea el resto de peticiones entre sitios.
- Ledger conserva sus registros en local. Cuando usas las integraciones de la familia, envía los datos que necesitan esas funciones a los servicios configurados del Hub o Faustus.
- Los importes como `12,50`, `1.234,56` o `1,234.56` los interpreta `shared/money.js`, común a la interfaz, la API y las herramientas.

## Estructura del proyecto

| Ruta | Contenido |
| --- | --- |
| `server/` | API Express, acceso a SQLite, motor y analizador de correo, planificador, cobros, informes, previsión, puente MCP, cliente de la familia |
| `server/hoard-commons/`, `server/hoard-link.js` | Código común de la familia Hoard incluido tal cual (dinero, fechas, guardia, puente MCP); no se edita aquí |
| `client/` | React 19 + Vite + Tailwind v4 (Resumen, Movimientos, Compartidos, Importar, Correo, Cuentas, Categorías, Previsión, Suscripciones, Cobros, Ahorro, Informes, Ajustes) |
| `shared/` | Código común a servidor y cliente (`money.js`) |
| `scripts/` | `launch.mjs`, `dev.mjs` |
| `tests/` | Suites de `node:test` |

```sh
npm test         # node --test tests/*.test.js
npm run build    # vite build -> dist/
```

Las pruebas usan carpetas de datos temporales y nunca tocan `data/`.

Licencia: MIT (véase `LICENSE`).
