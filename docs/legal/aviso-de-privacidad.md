# Aviso de privacidad — Al Tiro

> **Borrador.** Versión 0.4, 4 de diciembre de 2026. Pendiente de revisión por un abogado y de
> completar los datos del responsable. **No usar en producción hasta entonces.**
>
> **El aviso vigente está publicado en [`/privacidad`](https://al-tiro.onrender.com/privacidad)**
> (#118) y describe lo que el sistema guarda hoy. Este borrador describe los registros de cliente
> **propuestos** en ADR-0005 (identificador derivado del celular, puntaje entre tiendas), que aún no
> existen; cuando se implementen, este texto se integra al aviso publicado.
>
> Este texto es el que vería el cliente. La explicación técnica está en
> [`docs/adr/0005-customer-identity-and-records.md`](../adr/0005-customer-identity-and-records.md).
> Los plazos de conservación de la sección 6 son los que el sistema aplica hoy (#105); la
> verificación técnica está en [`docs/OPERATIONS.md`](../OPERATIONS.md#data-retention-105).

## 1. Quién es el responsable

**Al Tiro**, proyecto participante de Hackatón México 2026, con domicilio en
**[pendiente: domicilio fiscal del equipo]** y correo de privacidad
**[pendiente: privacidad@…]**.

Al Tiro presta el software con el que una tienda cobra con CoDi y emite comprobantes de compra. **La
tienda es quien vende**; Al Tiro no vende los productos ni recibe el dinero de las ventas.

## 2. Qué datos personales tratamos

| Dato | Para qué | Cómo se guarda |
|---|---|---|
| Tu número de celular | Enviar el cobro CoDi a tu banco y reconocerte como cliente de la tienda | **Nunca en claro**: se guarda un identificador cifrado (HMAC) que no se puede revertir sin la llave del servidor |
| Tus comprobantes de compra | Que puedas consultarlos y aclararlos después, en todas las tiendas donde compras | Artículos, montos, fecha y tienda; sin datos bancarios |
| Un identificador de tu dispositivo | Que puedas ver tu historial sin contraseña | Un token aleatorio que se guarda en tu teléfono |
| Tus datos fiscales (RFC, razón social, régimen fiscal, código postal) | Solo si pides factura | Se usan únicamente para emitir esa factura |

### Tu cuenta es única, pero cada tienda ve solo lo suyo

Al Tiro te reconoce con **una sola cuenta**, aunque compres en varias tiendas, para que puedas ver
todos tus comprobantes en un solo lugar.

Cada tienda recibe un **identificador distinto** para ti. Eso significa que **ninguna tienda puede
saber que compras en otra**, ni comparando datos con otro comerciante: para la tienda A eres una
referencia, y para la tienda B eres otra completamente distinta.

**Sobre las diferencias en la salida:** si en una tienda se registró una diferencia entre lo que
pagaste y lo que llevabas, **en otra tienda puede aumentarte la probabilidad de que revisen tu
bolsa**. Nunca se te bloquea una compra por eso, y cada tienda **solo ve sus propias diferencias**:
ninguna sabe dónde ni por qué te revisan más. Lo que se comparte entre tiendas es únicamente un
puntaje de riesgo sin nombre, que baja con el tiempo (90 días) y que no puede crecer sin límite.

## 3. Qué datos NO recabamos

- Datos bancarios: números de cuenta, CLABE, tarjetas o saldos. El pago ocurre **entre tu banco y la
  tienda**; Al Tiro nunca ve tu cuenta.
- Datos biométricos: no usamos reconocimiento facial ni huellas.
- Ubicación, contactos, cámara o micrófono del teléfono, salvo la cámara cuando tú escaneas un
  código de barras (se procesa en tu teléfono y no se envía).
- Datos de personas menores de edad: el servicio no está dirigido a menores.

## 4. Para qué usamos tus datos (finalidades primarias)

1. **Cobrar con CoDi**: enviar la solicitud de cobro al número que nos das y confirmar el pago.
2. **Emitir y respaldar tu comprobante de compra**, que es tu prueba de pago.
3. **Verificar la salida de la tienda**: confirmar que el comprobante es auténtico y que la compra
   está pagada.
4. **Prevenir diferencias** entre lo que se escanea y lo que se lleva: cuando en una compra anterior
   apareció una diferencia, la salida revisa esa bolsa con más probabilidad. **Nunca se bloquea una
   compra de forma automática.**
5. **Atender aclaraciones, devoluciones y garantías** que solicites.

## 5. Finalidades secundarias

**Ninguna por ahora.** No usamos tus datos para publicidad, perfilamiento comercial ni venta a
terceros. Si en el futuro se agregara alguna, se te pedirá tu consentimiento por separado y podrás
negarlo sin dejar de usar el servicio.

## 6. Cuánto tiempo los conservamos

La base de datos de Al Tiro es persistente: **no se borra al reiniciar**. Para no guardar de más,
un proceso automático revisa cada hora los datos de compra de cada tienda y elimina los que ya
cumplieron su plazo. Los plazos con los que opera el sistema hoy son:

| Dato | Plazo |
|---|---|
| Tu visita a la tienda (sesión) y el contenido de tu carrito | **24 horas** después de que la visita expira |
| Un intento de pago que no llegó a producir comprobante | **7 días** desde que se intentó |
| Tu comprobante de compra y el registro del pago que lo respalda | **12 meses** desde que se emitió; se eliminan juntos, nunca uno sin el otro |
| La revisión de salida, si la hubo (monto y resultado; sin tu identidad) | **90 días** desde la revisión |
| El identificador derivado de tu celular (propuesto, aún no implementado) | **90 días** desde la última compra registrada |
| Datos fiscales | Solo mientras exista la factura y el plazo fiscal aplicable |

Cumplido el plazo, los datos se eliminan de la base de datos. Las copias de respaldo siguen la
misma política: se conservan pocos días y nunca más tiempo que el plazo del comprobante.

> **Nota para revisión legal:** los plazos de esta tabla son la configuración predeterminada del
> software (`RETENTION_*`, ver [`docs/OPERATIONS.md`](../OPERATIONS.md#data-retention-105)), no una
> decisión jurídica. Antes de publicar, el responsable debe confirmar el plazo contable y fiscal que
> la ley exija para los comprobantes y ajustar la configuración si es mayor; si la ley pide
> conservarlos más tiempo, el sistema puede configurarse así.

Nunca guardamos en la base de datos tu número de celular, tu CLABE ni datos de tarjeta: el número
solo se envía a pey y a tu banco para hacer el cobro CoDi, y el comprobante guarda la referencia
del pago, no la cuenta.

## 7. Con quién se comparten

| Con quién | Qué | Para qué |
|---|---|---|
| **Tu banco** y el sistema de pagos de Banco de México (SPEI/CoDi) | La solicitud de cobro y tu número | Que autorices el pago |
| **pey**, proveedor de la API de CoDi | Los datos del cobro | Procesar el pago y avisarnos cuando esté pagado |
| **La tienda** donde compras | Sus ventas, incluidos tus comprobantes | Su operación, su contabilidad y atenderte |

No vendemos, rentamos ni transferimos tus datos a nadie más sin tu consentimiento, salvo obligación
legal.

## 8. Tus derechos

Puedes ejercer en cualquier momento tus derechos de **acceso, rectificación, cancelación y
oposición (ARCO)**, y revocar tu consentimiento, escribiendo a **[pendiente: privacidad@…]** con:

1. Tu nombre y un medio para contactarte.
2. El derecho que quieres ejercer.
3. La tienda y, si la recuerdas, la fecha de la compra.

Responderemos en un plazo máximo de **20 días hábiles**. Si no quedas conforme, puedes acudir a la
autoridad de protección de datos competente.

**Si pides la cancelación del identificador, este se borra en todas las tiendas a la vez** y vuelves
a empezar sin historial: las compras futuras se revisan como las de un cliente nuevo, que es la
opción más favorable para ti. Cada tienda conserva su registro contable de la venta, sin datos
personales.

## 9. Cómo protegemos los datos

- Tu celular se transforma en un identificador cifrado con una llave que solo vive en el servidor;
  **no se guarda el número** ni se muestra en ninguna pantalla.
- Los datos viajan cifrados (HTTPS) y el acceso está restringido por tienda.
- No escribimos números de teléfono ni datos personales en los registros del sistema.
- Solo el personal autorizado de la tienda puede ver los comprobantes de sus propias ventas.

## 10. Cambios a este aviso

Publicaremos cualquier cambio en esta misma dirección y actualizaremos la fecha y la versión. Si el
cambio afecta las finalidades, te pediremos tu consentimiento de nuevo.

## 11. Tu consentimiento

Al escanear el código de entrada de una tienda y pagar con CoDi, aceptas este aviso. Si no estás de
acuerdo, puedes pagar en la caja de la tienda, que sigue disponible.

---

**Contacto:** [pendiente: privacidad@…] · **Versión:** 0.4 · **Última actualización:** 4 de diciembre
de 2026.
