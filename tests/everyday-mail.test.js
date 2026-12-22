// Mails of everyday life, all invented, and what each one is: written before the rules, to find what was read wrong.
import test from "node:test";
import assert from "node:assert/strict";
import { parseMail } from "../server/mail-parse.js";

const NOW = Date.parse("2026-12-22T12:00:00Z"), ts = (day) => Date.parse(`${day}T09:00:00Z`) / 1000;
// name, subject, sender, address, day, text, [kind, cents, day of the charge, shop]
const MAILS = [
["super","Tu ticket de Supermercado Plaza","Supermercado Plaza","tickets@superplaza.example","2026-12-19","Gracias por tu compra.\nLeche 0,95\nPan 1,10\nTOTAL 5,90 €\nPagado con tarjeta **** 4471\n19/12/2026 18:20",["charge",590,"2026-12-19"]],
["restaurante-reserva","Reserva confirmada para el 31 de diciembre","Restaurante El Muelle","reservas@elmuelle.example","2026-12-20","Tu mesa para 4 está confirmada el 31/12/2026 a las 21:00.\nMenú de Nochevieja: 65 € por persona. Se paga en el local.",["noise"]],
["envio","Tu pedido está en camino","Bazar Oriente","envios@bazaroriente.example","2026-12-18","Tu pedido 99120 ha salido del almacén.\nImporte del pedido: 49,90 €\nEntrega prevista: 21/12/2026",["noise"]],
["pedido","Hemos recibido tu pedido 99120","Bazar Oriente","pedidos@bazaroriente.example","2026-12-17","Gracias por tu compra.\nAuriculares XR 49,90 €\nEnvío gratis\nTotal: 49,90 €\nForma de pago: tarjeta",["charge",4990,"2026-12-17"]],
["promo","Solo hoy: 20 % de descuento","Hogar Plaza","info@hogarplaza.example","2026-12-20","Cafetera italiana por 19,90 € en vez de 24,90 €. Compra ya.",["noise"]],
["carrito","Has olvidado algo en tu cesta","Hogar Plaza","info@hogarplaza.example","2026-12-20","Tu cesta: Cafetera italiana 24,90 €\nTotal: 24,90 €\nFinaliza tu compra.",["noise"]],
["bizum-enviado","Has enviado un Bizum","Banco del Llano","avisos@bancodelllano.example","2026-12-19","Has enviado 25,00 € a Elena P. Concepto: cena.",["charge",2500,"2026-12-19","Elena P"]],
["bizum-recibido","Has recibido un Bizum","Banco del Llano","avisos@bancodelllano.example","2026-12-19","Has recibido 12,50 € de Tomás R. Concepto: regalo.",["noise"]],
["transferencia-recibida","Transferencia recibida","Banco del Llano","avisos@bancodelllano.example","2026-12-19","Has recibido una transferencia de 680,00 € de Editorial Cárabo.",["noise"]],
["saldo","Resumen semanal de tu cuenta","Banco del Llano","avisos@bancodelllano.example","2026-12-21","Saldo disponible: 4.120,11 €\nGastos de la semana: 214,30 €",["noise"]],
["tarjeta","Compra con tu tarjeta","Banco del Llano","avisos@bancodelllano.example","2026-12-20","Compra de 47,51 € en GASOLINERA SUR el 20/12/2026 a las 17:02 con tu tarjeta terminada en 4471.",["charge",4751,"2026-12-20","Gasolinera Sur"]],
["devuelto","Hemos tramitado tu devolución","Textil Aurora","clientes@textilaurora.example","2026-12-18","Te devolvemos 69,93 € en la tarjeta que usaste. Puede tardar de 3 a 5 días.",["refund",6993,"2026-12-18"]],
["hotel","Your booking at Harbour View is confirmed","Harbour View Hotel","stay@harbourview.example","2026-12-15","Check-in 14 March 2027\n3 nights\nTotal: £312.00\nYou will pay at the property.",["noise"]],
["hotel-pagado","Payment receipt, Harbour View Hotel","Harbour View Hotel","stay@harbourview.example","2026-12-15","We have charged £312.00 to your card ending 4471 on 15 December 2026.\nCheck-in 14 March 2027",["charge",31200,"2026-12-15"]],
["luz","Ya tienes tu factura de la luz","Luz del Llano Energía","facturas@luzdelllano.example","2026-12-14","Importe: 83,12 €\nFecha de cargo: 28/12/2026\nPeriodo: 10/11/2026 a 10/12/2026",["charge",8312,"2026-12-28"]],
["gimnasio","Recibo de diciembre","Gimnasio Ribera","hola@gimnasioribera.example","2026-12-02","Hemos pasado el recibo de tu cuota mensual: 32,00 €.\nFecha: 02/12/2026",["charge",3200,"2026-12-02"]],
["donacion","Gracias por tu donativo","Fundación Horizonte","socios@horizonte.example","2026-12-12","Hemos recibido tu donativo de 60,00 €.\nFecha: 12/12/2026\nPodrás desgravar hasta 48,00 €.",["charge",6000,"2026-12-12"]],
["presupuesto","Presupuesto 2026-118","Reformas Tejar","obras@reformastejar.example","2026-12-17","Te mando el presupuesto: 1.240,00 € IVA incluido. Dime si te encaja.",["noise"]],
["nomina","Tu nómina de noviembre","Estudio Lindar","rrhh@estudiolindar.example","2026-11-30","Adjuntamos tu recibo de nómina.\nLíquido a percibir: 1.985,40 €",["noise"]],
["cobro-mio","Re: factura 2026-31","Librería Aldaba","compras@libreriaaldaba.example","2026-12-16","Hola, hemos hecho hoy la transferencia de los 150,00 € de tu factura. Un saludo.",["noise"]],
["taxi","Tu recibo del viaje","Taxi Rápido","recibos@taxirapido.example","2026-12-13","Viaje del 13 de diciembre\nDistancia 6,2 km\nTarifa 9,80 €\nPropina 1,00 €\nTotal 10,80 €",["charge",1080,"2026-12-13"]],
["seguro-anual","Renovación de tu póliza","Mutua Alborada","clientes@mutuaalborada.example","2026-12-18","Tu seguro de hogar se renovará el 28/02/2027. Prima: 212,40 €. No tienes que hacer nada.",["upcoming",21240]],
["cuota-aplazada","Compra aplazada en 3 pagos","Bazar Oriente","pagos@bazaroriente.example","2026-12-20","Has aplazado tu compra de 150,00 €.\nHoy hemos cobrado 50,00 €.\nPróximos pagos: 50,00 € el 20/01/2027 y 50,00 € el 20/02/2027.",["charge",5000,"2026-12-20"]],
["entradas","Tus entradas para La marea","Cines Puerto","entradas@cinespuerto.example","2026-12-20","2 entradas x 7,50 €\nGastos de gestión 1,20 €\nTotal pagado 16,20 €\nSesión: 27/12/2026 19:15",["charge",1620,"2026-12-20"]],
["verificacion","Tu código es 4471","Banco del Llano","avisos@bancodelllano.example","2026-12-20","Usa el código 447120 para autorizar la compra de 49,90 € en Bazar Oriente.",["noise"]],
["fallo","No hemos podido cobrar tu cuota","Cinemar","ayuda@cinemar.example","2026-12-20","El pago de 14,99 € ha sido rechazado. Actualiza tu tarjeta.",["failed"]],
["parking","Recibo de estacionamiento","ParkYa","recibos@parkya.example","2026-12-16","Zona 3, matrícula 0000 BBB\nInicio 10:02, fin 12:15\nImporte: 4,60 €\n16/12/2026",["charge",460,"2026-12-16"]],
["prueba","Tu prueba gratuita ha empezado","Tonalia Música","hola@tonalia.example","2026-12-20","Disfruta de 30 días gratis. El 19/01/2027 empezaremos a cobrarte 10,99 € al mes.",["upcoming",1099]],
["puntos","Has ganado 120 puntos","Supermercado Plaza","club@superplaza.example","2026-12-19","Por tu compra de 59,00 € has ganado 120 puntos. Valen 1,20 € en tu próxima visita.",["noise"]],
["cashback","Te hemos ingresado 3,20 €","Tarjeta Azul","hola@tarjetaazul.example","2026-12-19","Es la recompensa por tus compras de noviembre.",["noise"]],
["factura-pdf","Factura A-88120","Aguas de Valdemar","facturas@aguasvaldemar.example","2026-12-15","Adjuntamos la factura de agua del periodo octubre-noviembre.\nSe cargará en tu cuenta el 4 de enero de 2027.",["charge",null,"2027-01-04","Aguas de Valdemar"]],
["apple","Your receipt","Skyline Apps","no_reply@skylineapps.example","2026-12-11","Receipt\nDate: Dec 11, 2026\nNotas Pro (Monthly)\nRenews Jan 11, 2027\n€2.99\nTotal €2.99\nVisa **** 4471",["charge",299,"2026-12-11"]],
["cancelado","Reserva cancelada","Harbour View Hotel","stay@harbourview.example","2026-12-18","Your booking has been cancelled. No charge was made to your card (£312.00).",["noise"]],
["cancel-refund","Tu pedido 99120 ha sido cancelado","Bazar Oriente","pedidos@bazaroriente.example","2026-12-18","Hemos cancelado tu pedido 99120. Te devolveremos 49,90 € en 5 días.",["cancel",4990]],
["deuda-amigo","Cena del sábado","Elena Prats","elena.prats@correo.example","2026-12-20","Hola, la cena salió a 24,50 € cada uno. Me lo pasas cuando puedas. Un beso",["noise"]],
["subasta","Has ganado la subasta","Coleccionistas del Sur","avisos@coleccionistas.example","2026-12-19","Lote 88: sello de 1950. Precio final 18,00 €. Paga antes del 26/12/2026 para reservarlo.",["noise"]],
["multa-dgt","Notificación disponible","Sede Electrónica","notificaciones@sede.example","2026-12-19","Tiene una notificación pendiente. Importe de la sanción: 100,00 €. Acceda para consultarla.",["noise"]],
["tienda-ingles","Order #5521 confirmed","Harbour Books","orders@harbourbooks.example","2026-12-14","Thanks for your order!\nTide Notebook x1 £12.00\nShipping £3.50\nTotal £15.50\nPaid with Visa",["charge",1550,"2026-12-14"]],
["peaje","Resumen mensual de peajes","Autopistas del Mar","clientes@autopistasmar.example","2026-12-01","Viajes de noviembre: 6\nImporte total 23,40 €\nCargado en tu cuenta el 30/11/2026",["charge",2340,"2026-11-30"]],
["alquiler","Recibo de alquiler de diciembre","Inmuebles Tejada","administracion@inmueblestejada.example","2026-12-01","Hemos recibido su transferencia de 740,00 € correspondiente al alquiler de diciembre.",["charge",74000,"2026-12-01"]],
["precio","Cambiamos el precio de tu plan","Nubia Telecom","hola@nubia.example","2026-12-15","A partir del 1 de febrero de 2027 tu tarifa pasará de 39,90 € a 42,90 € al mes.",["upcoming",4290]],
["recarga","Recarga realizada","Transporte Valdemar","tarjeta@tvaldemar.example","2026-12-15","Has recargado 20,00 € en tu tarjeta de transporte. Saldo: 23,10 €.",["charge",2000,"2026-12-15"]],
["encuesta","¿Qué tal tu compra?","Hogar Plaza","opina@hogarplaza.example","2026-12-21","Compraste Cafetera italiana (24,90 €). Cuéntanos qué te parece.",["noise"]],
["reembolso-en","Refund for your order 5521","Harbour Books","orders@harbourbooks.example","2026-12-21","We've refunded £12.00 to your Visa.",["refund",1200,"2026-12-21"]],
["donar-peticion","Necesitamos tu ayuda","Fundación Horizonte","socios@horizonte.example","2026-12-18","Con 20 € das de comer a una familia. Dona ahora.",["noise"]],
["inversion","Tu informe semanal","Cartera Azul","informes@carteraazul.example","2026-12-21","Valor de tu cartera: 3.210,00 €. Rentabilidad +1,2 %.",["noise"]],
["fraccion","Tu cuota de diciembre","Financiera Sur","cobros@financierasur.example","2026-12-05","Hemos cobrado la cuota 4 de 12: 50,00 €.\nPendiente: 400,00 €",["charge",5000,"2026-12-05"]],
["tique-doble","Tu ticket","Ferretería La Llave","tickets@lallave.example","2026-12-19","Taladro 89,00\nBrocas 21,75\nTOTAL 110,75 €\nEntregado 120,00\nCambio 9,25",["charge",11075,"2026-12-19"]],
];

for (const [name, subject, from_name, from_address, day, text, [kind, cents, date, shop]] of MAILS) {
  test(`mail: ${name}`, () => {
    const f = parseMail({ message_id: name, subject, from_name, from_address, ts: ts(day), text }, { now: NOW });
    assert.deepEqual([f.kind, cents && f.amount_cents, date && f.charge_date, shop && f.merchant], [kind, cents, date, shop]);
  });
}
