# Documento Explicativo del Sistema SIMP — Bacam Urban Food

**Alcance entregado**: Sprints 0, 1, 2 y 3 (hasta el 17/12/2026) + Conciliación de Excel POS.

---

## 1. ¿Qué es el SIMP?

El **Sistema de Inventario de Materia Prima (SIMP)** es una aplicación web diseñada específicamente para reemplazar las hojas impresas y el control manual en las tres sucursales de **Bacam Urban Food** (**Carcelén**, **Eloy Alfaro** y **Valle de los Chillos**).

El sistema separa estrictamente los permisos según el rol del usuario:
- **Cajero**: Únicamente tiene acceso a su hoja digital de **Conteo Manual** para registrar el inventario físico de su sucursal al inicio, cambio o cierre de turno. No puede ver ni cargar archivos Excel del sistema de facturación ni modificar catálogos administrativos.
- **Administrador**: Tiene acceso completo al sistema, incluyendo la carga del Excel del sistema de facturación, la comparación automática contra el conteo de los cajeros, la gestión de productos, unidades, categorías, compras/Kardex y la administración de usuarios y auditoría.

---

## 2. Módulos y Funcionalidades Disponibles

### A. Seguridad, Usuarios y Auditoría (`RF009.1` – `RF009.4`)
- **Inicio de sesión seguro**: Cada usuario accede con su nombre de usuario y contraseña.
- **Bloqueo automático por intentos fallidos**: Si alguien ingresa una contraseña incorrecta 3 veces seguidas, la cuenta se bloquea automáticamente durante 15 minutos para evitar accesos indebidos. El administrador puede desbloquearla desde el panel.
- **Gestión de perfiles y roles**: El administrador puede crear nuevos usuarios, asignar su rol (`ADMIN` o `CAJERO`), asignarlos a una sucursal y cambiar su estado.
- **Bitácora inmutable de accesos**: Todo inicio de sesión, intento fallido, bloqueo, desbloqueo y cambio de rol queda registrado con fecha y hora exacta para revisión administrativa.

### B. Hoja Digital de Conteo Manual para Cajeros (`RF010.1` – `RF010.3`)
Diseñada respetando el mismo orden y formato de la hoja física que ya conocen los cajeros, para que no requieran capacitación compleja:
- **Datos del turno**: Fecha, Sucursal, Turno (`MAÑANA` / `NOCHE`), Momento del conteo (`Apertura de Turno`, `Cambio / Entrega` o `Cierre de Turno`) y nombres de los encargados (Cajero y Cocina).
- **Ingreso exacto según cada materia prima**:
  - **Paquetes + Unidades sueltas (`P + U`)**: Para *Pan de hamburguesa*, *Pan de hotdog*, *Queso americano*, *Salchicha pollo*, *Salchicha de res* y *Salchichas de hotdogs*. El cajero ingresa paquetes y unidades sueltas y el sistema calcula el total automáticamente (por ejemplo, `8 P + 40 U = 488 unidades`).
  - **Paquetes + Botellas (`P + B`)**: Para *Bebidas botella*.
  - **Porciones de papas a gramos**: Para *papas combo*, *papas pollo*, *papas grande* y *papas paquete*, convirtiendo automáticamente al peso en gramos para poder compararse con el sistema de facturación.
  - **Canastas**: Subcampos separados para `PEQ` y `GR`.
  - **Líquidos y gramos**: Litros para *Ají* y *Mayonesa*; gramos para *Cebolla* y *Cool*.
  - **Movimientos en el turno**: Columnas `INGRESAR` y `EGRESAR` por producto, que actualizan el Kardex.
- **Bloques de transacciones y novedades**:
  - Tablas de `RESPONSABLE TRANS MAÑANA` y `RESPONSABLE TRANS NOCHE` (`Pedidos Ya`, `Uber`, `Rappi`, `Transferencias Local`, `Consumos`, suma automática de `TOTAL` y `Diferencia con Cuadre`).
  - Campos para `Novedades del turno`, `Taxi` y `Almuerzo`.
- **Sellado inmutable de turno (`RF010.3`)**: Al finalizar, el cajero puede **Guardar y Sellar** el conteo para dejarlo bloqueado con fecha, hora y responsable, evitando alteraciones posteriores.

### C. Conciliación Automática Excel POS vs Conteo Manual (Solo Administrador)
- **Carga del archivo original del POS**: El administrador sube el archivo `.xls` o `.xlsx` exportado directamente del sistema de facturación de Bacam Urban Food (como `INVENTARIO 13 DICIEMBRE 2026Original.xls`).
- **Mapeo editable**: El sistema incluye una tabla de equivalencias donde los ítems del conteo manual se vinculan con los nombres del sistema de facturación (por ejemplo, sumar las 4 variantes de papas del conteo manual y compararlas contra `Papas fritas congeladas` del Excel POS).
- **Cálculo automático de las 2 columnas adicionales**: Al procesar el archivo, el sistema genera automáticamente las dos columnas posteriores a la tabla del POS:
  1. **Conteo Físico (Calculado)**: Cantidad total contada por el cajero.
  2. **Diferencia (Conteo - Base)**: Resta automática frente a la columna `Cantidad Base` del sistema de facturación.
- **Semáforo visual y exportación**: Marca en **Verde** los productos cuadrados (`0`), en **Amarillo** los sobrantes (`> 0`) y en **Rojo** los faltantes (`< 0`), permitiendo descargar el nuevo archivo `.xlsx` con los cálculos integrados.

### D. Catálogo Maestro de Materias Primas (`RF001.1` – `RF001.4`)
- Registro de insumos con **SKU único**, nombre, categoría, unidad de medida, stock mínimo, modo de conteo y unidades por paquete.
- Búsqueda instantánea por SKU o nombre.
- **Baja lógica**: Permite inactivar insumos en desuso sin borrar su historial.
- **Auditoría automática**: Cada creación, modificación o inactivación registra quién la realizó y qué valores cambiaron.

### E. Unidades de Medida y Categorías (`RF002` y `RF003`)
- Creación, edición e inactivación de unidades de medida (`u`, `g`, `kg`, `L`, `P`, `porc`, `oz`) y categorías (`Cárnicos`, `Panadería`, `Lácteos`, `Papas`, `Bebidas`, `Salsas`, `Canastas`).
- **Protección de integridad**: El sistema impide inactivar una unidad o categoría si todavía tiene materias primas activas vinculadas.

### F. Gestión de Compras y Kardex (`RF005.1` – `RF005.4`)
- **Registro de órdenes de compra**: Validación de RUC ecuatoriano de 13 dígitos, razón social del proveedor, sucursal receptora, insumos, cantidades y costos unitarios.
- **Recepción automática en Kardex**: Al confirmar la recepción de una orden, el stock de la sucursal sube automáticamente y se registra el movimiento en el Kardex con saldo anterior y saldo nuevo.
- **Anulación con reverso controlado**: Permite anular una compra ingresando un motivo obligatorio; si ya había sido recibida, revierte el stock verificando antes que ninguna materia prima quede con saldo negativo.

---

## 3. Alcance Futuro (Próximos Sprints)
Las siguientes funcionalidades están planificadas para entregas posteriores y no se incluyen en esta versión:
- Alertas automáticas de stock bajo (`RF006`) y consulta de existencias para cajeros (`RF007`).
- Generación de reportes formales en PDF (`RF008`).
- Consolidación periódica formal (`RF004`), registro de mermas tipificadas (`RF011`), comparación automática entre turnos consecutivos (`RF012`) y explosión de recetas (`RF013`).
- Conexión a base de datos en la nube (PostgreSQL / Supabase o Firestore), para lo cual la arquitectura ya cuenta con adaptador desacoplado.
