# Diseño de Ledger

Ledger usa el tema común de la familia: `client/src/hoard-theme.css`, copiado del Hub y sin editar aquí. De ahí salen los colores, la letra, los tamaños, los botones, los campos, las tablas, los diálogos y el modo claro. `client/src/index.css` añade solo lo propio de esta app, con clases `k-`.

## La ventana

Barra arriba con las cinco secciones, lista a la izquierda, contenido en el centro, detalle a la derecha y una línea de estado abajo (`components/Frame.jsx`). Una página llena las partes que usa. Las páginas hermanas de una sección (Movimientos, Compartidos, Importar, Correo) están en la lista de la izquierda.

Por debajo de 760 px se ve una parte cada vez: la lista y el detalle entran encima y se cierran con «atrás», y las secciones bajan al pie. Los objetivos de toque miden 44 px o más.

## Las cifras

- Siempre `1.234,56 €`, tabulares y a la derecha. En inglés, el formato del idioma.
- El signo y la palabra dicen si algo es gasto o ingreso; el verde de `--hoard-bien` solo acompaña. El rojo se queda para lo que falta o se ha pasado.
- Los colores de categoría los elige la persona y van siempre junto a su nombre.
- El ámbar es la única señal de acción: el botón principal, lo elegido y lo que espera una decisión.

## Listas y detalle

- Una fila por cosa, agrupadas (por día, por estado) con su total en la cabecera del grupo. Se elige con un clic o con las flechas; con Mayús o Ctrl, varias.
- El detalle se edita en el sitio y aparece «Guardar» al cambiar algo. Lo escrito no se pierde si los datos se recargan.
- Nada pregunta «¿seguro?» si se puede deshacer: el cambio se hace y el aviso trae «Deshacer».
- Un valor propuesto va debajo de su campo: lo que había tachado, lo que habría resaltado, «Aplicar» y «Descartar».

## La línea del dinero

`CashChart.jsx` dibuja el saldo de cada día en SVG: una línea, el colchón como raya fina y el día más bajo marcado con su cifra. El escenario va sobre la misma línea con otro trazo. Pasar por un día enseña qué entra y qué sale, y la lista de debajo dice lo mismo sin gráfico.

Los informes se ven en gráfico o en tabla; ningún dato está solo en el dibujo.

## Textos

Frases cortas, en español de España. Una pantalla no se explica a sí misma: el nombre del campo basta. Un aviso dice qué ha pasado y qué se puede hacer. Cada texto nuevo lleva su inglés en `client/src/english.js`; lo que ha escrito la persona lleva `translate="no"`.
