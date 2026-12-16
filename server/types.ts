export type Role = 'ADMIN' | 'CAJERO';

export type ModoConteo =
  | 'UNIDAD'
  | 'PAQUETE_UNIDAD'
  | 'PAQUETE_BOTELLA'
  | 'PORCION_GRAMO'
  | 'CANASTA_PEQ_GR'
  | 'LITRO'
  | 'GRAMO';

export type TipoConteoTurno = 'APERTURA' | 'CAMBIO_TURNO' | 'CIERRE';

export interface Sucursal {
  id: string;
  nombre: string;
  codigo: string;
}

export interface Usuario {
  id: string;
  username: string;
  password: string;
  nombre: string;
  role: Role;
  sucursalId?: string;
  activo: boolean;
  intentosFallidos: number;
  bloqueadoHasta: string | null;
}

export interface BitacoraAcceso {
  id: string;
  fecha: string;
  username: string;
  usuarioId?: string;
  evento: 'LOGIN_EXITOSO' | 'LOGIN_FALLIDO' | 'CUENTA_BLOQUEADA' | 'LOGOUT' | 'CAMBIO_ROL' | 'DESBLOQUEO';
  detalle: string;
}

export interface AuditoriaProducto {
  id: string;
  fecha: string;
  usuario: string;
  accion: 'CREAR' | 'MODIFICAR' | 'INACTIVAR' | 'REACTIVAR';
  productoId: string;
  productoNombre: string;
  cambios: string;
}

export interface UnidadMedida {
  id: string;
  nombre: string;
  abreviatura: string;
  activa: boolean;
}

export interface Categoria {
  id: string;
  nombre: string;
  descripcion: string;
  activa: boolean;
}

export interface Producto {
  id: string;
  sku: string;
  nombre: string;
  categoriaId: string;
  unidadId: string;
  stockMinimo: number;
  activo: boolean;
  modoConteo: ModoConteo;
  unidadesPorPaquete: number;
  enHojaConteo: boolean;
  ordenConteo: number;
  stockPorSucursal: Record<string, number>;
}

export interface ConteoItem {
  productoId: string;
  nombre: string;
  modoConteo: ModoConteo;
  paquetes: number;
  unidades: number;
  peq: number;
  gr: number;
  cantidadTotal: number;
  ingresar: number;
  egresar: number;
}

export interface BloqueTransacciones {
  responsable: string;
  pedidosYa: number;
  uber: number;
  rappi: number;
  transferenciasLocal: number;
  consumos: number;
  total: number;
  diferenciaCuadre: number;
}

export interface ConteoManual {
  id: string;
  fecha: string;
  sucursalId: string;
  turno: 'MAÑANA' | 'NOCHE';
  tipoConteo: TipoConteoTurno;
  sellado: boolean;
  selladoEn?: string;
  selladoPor?: string;
  encargadoCajero: string;
  encargadoCocina: string;
  usuarioId: string;
  creadoEn: string;
  actualizadoEn: string;
  items: ConteoItem[];
  transaccionesManana: BloqueTransacciones;
  transaccionesNoche: BloqueTransacciones;
  novedades: string;
  taxi: number;
  almuerzo: number;
}

export interface CompraItem {
  productoId: string;
  nombre: string;
  cantidad: number;
  costoUnitario: number;
  subtotal: number;
}

export interface Compra {
  id: string;
  numeroOrden: string;
  proveedorRuc: string;
  proveedorNombre: string;
  sucursalId: string;
  fecha: string;
  estado: 'PENDIENTE' | 'RECIBIDA' | 'ANULADA';
  motivoAnulacion?: string;
  usuarioRegistro: string;
  usuarioRecepcion?: string;
  fechaRecepcion?: string;
  total: number;
  items: CompraItem[];
}

export interface MovimientoKardex {
  id: string;
  fecha: string;
  sucursalId: string;
  productoId: string;
  productoNombre: string;
  tipo: 'COMPRA' | 'ANULACION_COMPRA' | 'CONTEO_INGRESO' | 'CONTEO_EGRESO';
  cantidad: number;
  saldoAnterior: number;
  saldoNuevo: number;
  referencia: string;
  usuario: string;
}

export interface MapeoPos {
  id: string;
  servicioPos: string;
  productoId: string;
  factorConversion: number;
}

export interface FilaExcelPos {
  rowIndex: number;
  sucursal: string;
  servicio: string;
  descripcion: string;
  categoria: string;
  valor: number;
  unidad: string;
  cantidadBase: number;
  unidadBase: string;
  conteoManualCalculado: number | null;
  diferenciaCalculada: number | null;
  estadoSemaforo: 'VERDE' | 'AMARILLO' | 'ROJO' | 'SIN_MAPEO';
  detalleMapeo: string;
}

export interface ConciliacionExcel {
  id: string;
  fecha: string;
  archivoNombre: string;
  sucursalId: string;
  conteoId: string;
  usuarioAdmin: string;
  creadoEn: string;
  filas: FilaExcelPos[];
}

export interface SimpDatabase {
  sucursales: Sucursal[];
  usuarios: Usuario[];
  bitacoraAccesos: BitacoraAcceso[];
  auditoriaProductos: AuditoriaProducto[];
  unidades: UnidadMedida[];
  categorias: Categoria[];
  productos: Producto[];
  conteos: ConteoManual[];
  compras: Compra[];
  kardex: MovimientoKardex[];
  mapeosPos: MapeoPos[];
  conciliacionesExcel: ConciliacionExcel[];
}
