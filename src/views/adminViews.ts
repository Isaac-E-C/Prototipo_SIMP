import { api, downloadExcelExport } from '../api.js';
import type {
  AuditoriaProducto,
  BitacoraAcceso,
  Categoria,
  Compra,
  ConciliacionExcel,
  ConteoManual,
  MapeoPos,
  ModoConteo,
  MovimientoKardex,
  Producto,
  Role,
  Sucursal,
  UnidadMedida,
  Usuario,
} from '../types.js';

function esc(s: string | number | null | undefined): string {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// ==========================================
// 1. EXCEL POS & CONCILIACIÓN AUTOMÁTICA (SOLO ADMIN)
// ==========================================
export async function renderExcelPosView(container: HTMLElement, sucursales: Sucursal[]): Promise<void> {
  container.innerHTML = '<div class="card">Cargando módulo de conciliación Excel POS...</div>';

  const [conteosRes, excelRes, prodRes] = await Promise.all([
    api<{ conteos: ConteoManual[] }>('/api/conteos'),
    api<{ mapeosPos: MapeoPos[]; conciliacionesExcel: ConciliacionExcel[] }>('/api/excel/mapeos'),
    api<{ productos: Producto[] }>('/api/productos'),
  ]);

  let ultimaConc: ConciliacionExcel | null = excelRes.conciliacionesExcel[0] || null;

  const renderTablaConciliacion = (conc: ConciliacionExcel | null): string => {
    if (!conc) {
      return '<div class="alert-banner alert-info">Sube el archivo Excel del sistema de facturación (ej. <code>INVENTARIO 13 DICIEMBRE 2026Original.xls</code>) para calcular automáticamente las 2 columnas de Conteo Físico y Diferencia.</div>';
    }
    const verdes = conc.filas.filter((f) => f.estadoSemaforo === 'VERDE').length;
    const amarillos = conc.filas.filter((f) => f.estadoSemaforo === 'AMARILLO').length;
    const rojos = conc.filas.filter((f) => f.estadoSemaforo === 'ROJO').length;

    return `
      <div class="form-row" style="justify-content: space-between; margin-bottom: 10px;">
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <strong>Archivo:</strong> ${esc(conc.archivoNombre)}
          <span class="badge badge-green">Cuadrados: ${verdes}</span>
          <span class="badge badge-yellow">Sobrantes: ${amarillos}</span>
          <span class="badge badge-red">Faltantes: ${rojos}</span>
        </div>
        <button type="button" class="btn btn-dark btn-sm" id="btn-export-excel">Descargar Excel Conciliado (.xlsx)</button>
      </div>
      <div class="table-wrap" style="max-height: 460px; overflow-y: auto;">
        <table>
          <thead>
            <tr>
              <th>Sucursal</th>
              <th>Servicio (POS)</th>
              <th>Categoria</th>
              <th>Cantidad Base</th>
              <th>Unidad Base</th>
              <th style="background:#92400e;">Conteo Físico (Calc.)</th>
              <th style="background:#92400e;">Diferencia (Conteo - Base)</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            ${conc.filas
              .map((f) => {
                const badgeCls =
                  f.estadoSemaforo === 'VERDE'
                    ? 'badge-green'
                    : f.estadoSemaforo === 'AMARILLO'
                      ? 'badge-yellow'
                      : f.estadoSemaforo === 'ROJO'
                        ? 'badge-red'
                        : 'badge-gray';
                return `
                  <tr>
                    <td>${esc(f.sucursal)}</td>
                    <td>
                      <strong>${esc(f.servicio)}</strong>
                      ${f.detalleMapeo ? `<div style="font-size:11px; color:#6b7280;">${esc(f.detalleMapeo)}</div>` : ''}
                    </td>
                    <td>${esc(f.categoria)}</td>
                    <td><strong>${f.cantidadBase}</strong></td>
                    <td>${esc(f.unidadBase)}</td>
                    <td><strong>${f.conteoManualCalculado !== null ? f.conteoManualCalculado : '-'}</strong></td>
                    <td><strong>${f.diferenciaCalculada !== null ? f.diferenciaCalculada : '-'}</strong></td>
                    <td><span class="badge ${badgeCls}">${esc(f.estadoSemaforo)}</span></td>
                  </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>`;
  };

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Conciliación Excel Facturación POS vs Conteo Manual</h2>
          <p class="card-subtitle">Acceso exclusivo Administrador · Calcula automáticamente las 2 columnas adicionales tras la tabla del POS</p>
        </div>
      </div>

      <div id="excel-feedback"></div>

      <form id="form-excel-upload" class="form-row">
        <div class="field">
          <label for="excel-file">Archivo Excel POS (.xls / .xlsx)</label>
          <input type="file" id="excel-file" accept=".xls,.xlsx" required />
        </div>
        <div class="field">
          <label for="excel-conteo">Conteo Manual de Referencia</label>
          <select id="excel-conteo" required>
            ${conteosRes.conteos
              .map((c) => {
                const suc = sucursales.find((s) => s.id === c.sucursalId)?.nombre || c.sucursalId;
                return `<option value="${c.id}">${esc(c.fecha)} · ${esc(suc)} (${esc(c.turno)}) - ${esc(c.encargadoCajero)}</option>`;
              })
              .join('')}
          </select>
        </div>
        <button type="submit" class="btn btn-primary">Procesar y Comparar</button>
      </form>

      <div id="excel-result-area">${renderTablaConciliacion(ultimaConc)}</div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Tabla de Equivalencia: Servicio POS ↔ Hoja Conteo Manual</h3>
          <p class="card-subtitle">Permite sumar varios ítems del conteo (ej. papas combo + pollo + grande + paquete → Papas fritas congeladas)</p>
        </div>
      </div>

      <form id="form-mapeo" class="form-row">
        <div class="field">
          <label for="map-servicio">Nombre en Excel POS (Columna Servicio)</label>
          <input type="text" id="map-servicio" placeholder="Ej. Papas fritas congeladas" required />
        </div>
        <div class="field">
          <label for="map-producto">Materia Prima en Conteo Manual</label>
          <select id="map-producto">
            ${prodRes.productos.map((p) => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}
          </select>
        </div>
        <div class="field" style="max-width:140px;">
          <label for="map-factor">Factor Multiplicador</label>
          <input type="number" step="0.01" id="map-factor" value="1" required />
        </div>
        <button type="submit" class="btn btn-dark">Agregar Mapeo</button>
      </form>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Servicio POS (Excel)</th>
              <th>Materia Prima (Conteo Manual)</th>
              <th>Factor</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody id="mapeos-body">
            ${excelRes.mapeosPos
              .map((m) => {
                const p = prodRes.productos.find((x) => x.id === m.productoId);
                return `
                  <tr>
                    <td><strong>${esc(m.servicioPos)}</strong></td>
                    <td>${esc(p?.nombre || m.productoId)}</td>
                    <td>${m.factorConversion}</td>
                    <td><button type="button" class="btn btn-danger btn-sm btn-del-map" data-id="${m.id}">Eliminar</button></td>
                  </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const bindExportBtn = () => {
    document.getElementById('btn-export-excel')?.addEventListener('click', async () => {
      if (!ultimaConc) return;
      await downloadExcelExport(ultimaConc.id, `SIMP_Conciliado_${ultimaConc.fecha}.xlsx`);
    });
  };
  bindExportBtn();

  document.getElementById('form-excel-upload')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const feedback = document.getElementById('excel-feedback')!;
    feedback.innerHTML = '';
    const fileInput = document.getElementById('excel-file') as HTMLInputElement;
    const conteoId = (document.getElementById('excel-conteo') as HTMLSelectElement).value;
    if (!fileInput.files?.[0]) return;

    const fd = new FormData();
    fd.append('archivo', fileInput.files[0]);
    fd.append('conteoId', conteoId);

    try {
      const res = await api<{ conciliacion: ConciliacionExcel }>('/api/excel/procesar', {
        method: 'POST',
        body: fd,
      });
      ultimaConc = res.conciliacion;
      document.getElementById('excel-result-area')!.innerHTML = renderTablaConciliacion(ultimaConc);
      bindExportBtn();
      feedback.innerHTML = '<div class="alert-banner alert-success">Excel procesado y comparado con el conteo manual correctamente.</div>';
    } catch (err) {
      feedback.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
    }
  });

  document.getElementById('form-mapeo')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/excel/mapeos', {
      method: 'POST',
      body: JSON.stringify({
        servicioPos: (document.getElementById('map-servicio') as HTMLInputElement).value,
        productoId: (document.getElementById('map-producto') as HTMLSelectElement).value,
        factorConversion: Number((document.getElementById('map-factor') as HTMLInputElement).value),
      }),
    });
    await renderExcelPosView(container, sucursales);
  });

  container.querySelectorAll('.btn-del-map').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = (btn as HTMLElement).dataset.id!;
      await api(`/api/excel/mapeos/${id}`, { method: 'DELETE' });
      await renderExcelPosView(container, sucursales);
    });
  });
}

// ==========================================
// 2. SPRINT 0: CATÁLOGO MAESTRO DE MATERIAS PRIMAS
// ==========================================
export async function renderCatalogoView(container: HTMLElement): Promise<void> {
  container.innerHTML = '<div class="card">Cargando catálogo maestro...</div>';
  const data = await api<{ productos: Producto[]; categorias: Categoria[]; unidades: UnidadMedida[] }>('/api/productos');

  const modos: { value: ModoConteo; label: string }[] = [
    { value: 'UNIDAD', label: 'Unidades directas' },
    { value: 'PAQUETE_UNIDAD', label: 'Paquetes + Unidades (P+U)' },
    { value: 'PAQUETE_BOTELLA', label: 'Paquetes + Botellas (P+B)' },
    { value: 'PORCION_GRAMO', label: 'Porciones → Gramos' },
    { value: 'CANASTA_PEQ_GR', label: 'Canastas PEQ / GR' },
    { value: 'LITRO', label: 'Litros' },
    { value: 'GRAMO', label: 'Gramos' },
  ];

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Sprint 0 · Catálogo Maestro de Materias Primas (RF001)</h2>
          <p class="card-subtitle">Registro, búsqueda predictiva, unidades por paquete y baja lógica sin pérdida de historial</p>
        </div>
      </div>
      <div id="prod-feedback"></div>
      <form id="form-producto" class="form-row">
        <div class="field" style="max-width:110px;">
          <label>SKU</label>
          <input type="text" id="prod-sku" placeholder="MP-026" required />
        </div>
        <div class="field">
          <label>Nombre Oficial</label>
          <input type="text" id="prod-nombre" placeholder="Ej. Aceite El Cocinero" required />
        </div>
        <div class="field">
          <label>Categoría</label>
          <select id="prod-cat">${data.categorias.filter((c) => c.activa).map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label>Unidad</label>
          <select id="prod-uni">${data.unidades.filter((u) => u.activa).map((u) => `<option value="${u.id}">${esc(u.nombre)} (${esc(u.abreviatura)})</option>`).join('')}</select>
        </div>
        <div class="field" style="max-width:110px;">
          <label>Stock Mín.</label>
          <input type="number" min="0" id="prod-min" value="10" required />
        </div>
        <div class="field">
          <label>Modo Conteo</label>
          <select id="prod-modo">${modos.map((m) => `<option value="${m.value}">${m.label}</option>`).join('')}</select>
        </div>
        <div class="field" style="max-width:110px;">
          <label>Unid/Paq</label>
          <input type="number" min="1" id="prod-upq" value="1" required />
        </div>
        <button type="submit" class="btn btn-primary">Registrar Insumo</button>
      </form>

      <div class="form-row" style="margin-top: 8px;">
        <div class="field" style="max-width: 320px;">
          <label>Buscar por SKU o Nombre</label>
          <input type="text" id="prod-search" placeholder="Filtrar catálogo..." />
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>SKU</th>
              <th>Insumo</th>
              <th>Categoría</th>
              <th>Unidad</th>
              <th>Modo Conteo</th>
              <th>Unid/Paq</th>
              <th>Stock Mín.</th>
              <th>Estado</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody id="prod-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  const renderRows = (q = '') => {
    const query = q.trim().toLowerCase();
    const filtered = data.productos.filter(
      (p) => !query || p.sku.toLowerCase().includes(query) || p.nombre.toLowerCase().includes(query)
    );
    document.getElementById('prod-tbody')!.innerHTML = filtered
      .map((p) => {
        const cat = data.categorias.find((c) => c.id === p.categoriaId)?.nombre || '-';
        const uni = data.unidades.find((u) => u.id === p.unidadId)?.abreviatura || '-';
        return `
          <tr>
            <td><strong>${esc(p.sku)}</strong></td>
            <td>${esc(p.nombre)}</td>
            <td>${esc(cat)}</td>
            <td>${esc(uni)}</td>
            <td><span class="badge badge-gray">${esc(p.modoConteo)}</span></td>
            <td>${p.unidadesPorPaquete}</td>
            <td>${p.stockMinimo}</td>
            <td><span class="badge ${p.activo ? 'badge-green' : 'badge-red'}">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
            <td>
              <button type="button" class="btn btn-secondary btn-sm btn-toggle-prod" data-id="${p.id}" data-act="${p.activo}">
                ${p.activo ? 'Inactivar' : 'Reactivar'}
              </button>
            </td>
          </tr>`;
      })
      .join('');

    container.querySelectorAll('.btn-toggle-prod').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = (btn as HTMLElement).dataset.id!;
        const act = (btn as HTMLElement).dataset.act === 'true';
        await api(`/api/productos/${id}`, { method: 'PUT', body: JSON.stringify({ activo: !act }) });
        await renderCatalogoView(container);
      });
    });
  };
  renderRows();

  document.getElementById('prod-search')?.addEventListener('input', (e) => {
    renderRows((e.target as HTMLInputElement).value);
  });

  document.getElementById('form-producto')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fb = document.getElementById('prod-feedback')!;
    fb.innerHTML = '';
    try {
      await api('/api/productos', {
        method: 'POST',
        body: JSON.stringify({
          sku: (document.getElementById('prod-sku') as HTMLInputElement).value,
          nombre: (document.getElementById('prod-nombre') as HTMLInputElement).value,
          categoriaId: (document.getElementById('prod-cat') as HTMLSelectElement).value,
          unidadId: (document.getElementById('prod-uni') as HTMLSelectElement).value,
          stockMinimo: Number((document.getElementById('prod-min') as HTMLInputElement).value),
          modoConteo: (document.getElementById('prod-modo') as HTMLSelectElement).value,
          unidadesPorPaquete: Number((document.getElementById('prod-upq') as HTMLInputElement).value),
        }),
      });
      await renderCatalogoView(container);
    } catch (err) {
      fb.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
    }
  });
}

// ==========================================
// 3. SPRINTS 1 & 2: UNIDADES DE MEDIDA Y CATEGORÍAS
// ==========================================
export async function renderUnidadesCategoriasView(container: HTMLElement): Promise<void> {
  container.innerHTML = '<div class="card">Cargando unidades y categorías...</div>';
  const [uniRes, catRes] = await Promise.all([
    api<{ unidades: UnidadMedida[] }>('/api/unidades'),
    api<{ categorias: Categoria[] }>('/api/categorias'),
  ]);

  container.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Sprint 1 · Unidades de Medida (RF002)</h2>
            <p class="card-subtitle">Nombre y abreviatura únicos con control de integridad</p>
          </div>
        </div>
        <div id="uni-feedback"></div>
        <form id="form-unidad" class="form-row">
          <div class="field"><label>Nombre</label><input type="text" id="uni-nombre" placeholder="Ej. Caja" required /></div>
          <div class="field" style="max-width:100px;"><label>Abrev.</label><input type="text" id="uni-abrev" placeholder="cj" required /></div>
          <button type="submit" class="btn btn-primary">Crear</button>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Nombre</th><th>Abrev.</th><th>Insumos</th><th>Estado</th><th>Acción</th></tr></thead>
            <tbody>
              ${uniRes.unidades
                .map(
                  (u) => `
                <tr>
                  <td><strong>${esc(u.nombre)}</strong></td>
                  <td>${esc(u.abreviatura)}</td>
                  <td>${u.productosVinculados ?? 0}</td>
                  <td><span class="badge ${u.activa ? 'badge-green' : 'badge-red'}">${u.activa ? 'Activa' : 'Inactiva'}</span></td>
                  <td><button type="button" class="btn btn-secondary btn-sm btn-tog-uni" data-id="${u.id}" data-act="${u.activa}">${u.activa ? 'Inactivar' : 'Activar'}</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Sprint 2 · Categorías de Inventario (RF003)</h2>
            <p class="card-subtitle">Clasificación de materias primas con conteo dinámico</p>
          </div>
        </div>
        <div id="cat-feedback"></div>
        <form id="form-categoria" class="form-row">
          <div class="field"><label>Nombre</label><input type="text" id="cat-nombre" placeholder="Ej. Congelados" required /></div>
          <div class="field"><label>Descripción</label><input type="text" id="cat-desc" placeholder="Descripción breve" /></div>
          <button type="submit" class="btn btn-primary">Crear</button>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Categoría</th><th>Insumos</th><th>Estado</th><th>Acción</th></tr></thead>
            <tbody>
              ${catRes.categorias
                .map(
                  (c) => `
                <tr>
                  <td><strong>${esc(c.nombre)}</strong><div style="font-size:11.5px;color:#6b7280;">${esc(c.descripcion)}</div></td>
                  <td>${c.productosVinculados ?? 0}</td>
                  <td><span class="badge ${c.activa ? 'badge-green' : 'badge-red'}">${c.activa ? 'Activa' : 'Inactiva'}</span></td>
                  <td><button type="button" class="btn btn-secondary btn-sm btn-tog-cat" data-id="${c.id}" data-act="${c.activa}">${c.activa ? 'Inactivar' : 'Activar'}</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('form-unidad')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/unidades', {
        method: 'POST',
        body: JSON.stringify({
          nombre: (document.getElementById('uni-nombre') as HTMLInputElement).value,
          abreviatura: (document.getElementById('uni-abrev') as HTMLInputElement).value,
        }),
      });
      await renderUnidadesCategoriasView(container);
    } catch (err) {
      document.getElementById('uni-feedback')!.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
    }
  });

  document.getElementById('form-categoria')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/categorias', {
        method: 'POST',
        body: JSON.stringify({
          nombre: (document.getElementById('cat-nombre') as HTMLInputElement).value,
          descripcion: (document.getElementById('cat-desc') as HTMLInputElement).value,
        }),
      });
      await renderUnidadesCategoriasView(container);
    } catch (err) {
      document.getElementById('cat-feedback')!.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
    }
  });

  container.querySelectorAll('.btn-tog-uni').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const el = btn as HTMLElement;
        await api(`/api/unidades/${el.dataset.id}`, {
          method: 'PUT',
          body: JSON.stringify({ activa: el.dataset.act !== 'true' }),
        });
        await renderUnidadesCategoriasView(container);
      } catch (err) {
        document.getElementById('uni-feedback')!.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
      }
    });
  });

  container.querySelectorAll('.btn-tog-cat').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const el = btn as HTMLElement;
        await api(`/api/categorias/${el.dataset.id}`, {
          method: 'PUT',
          body: JSON.stringify({ activa: el.dataset.act !== 'true' }),
        });
        await renderUnidadesCategoriasView(container);
      } catch (err) {
        document.getElementById('cat-feedback')!.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
      }
    });
  });
}

// ==========================================
// 4. RF009: ADMINISTRAR SISTEMA (Facade - Usuarios, Roles y Bitácora)
// ==========================================
export async function renderAdminSistemaView(container: HTMLElement, sucursales: Sucursal[]): Promise<void> {
  container.innerHTML = '<div class="card">Cargando administración del sistema...</div>';
  const data = await api<{
    usuarios: Usuario[];
    sucursales: Sucursal[];
    bitacora: BitacoraAcceso[];
    auditoriaProductos: AuditoriaProducto[];
  }>('/api/admin/usuarios');

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Sprint 1 · Administración de Perfiles y Roles (RF009.1 – RF009.2)</h2>
          <p class="card-subtitle">Patrón Facade · Control de roles, bloqueo automático tras 3 intentos fallidos y desbloqueo</p>
        </div>
      </div>
      <div id="usr-feedback"></div>
      <form id="form-usuario" class="form-row">
        <div class="field"><label>Usuario</label><input type="text" id="usr-username" placeholder="cajero.nuevo" required /></div>
        <div class="field"><label>Contraseña</label><input type="password" id="usr-pass" placeholder="***" required /></div>
        <div class="field"><label>Nombre completo</label><input type="text" id="usr-nombre" placeholder="Nombre Apellido" required /></div>
        <div class="field">
          <label>Rol</label>
          <select id="usr-role"><option value="CAJERO">CAJERO</option><option value="ADMIN">ADMIN</option></select>
        </div>
        <div class="field">
          <label>Sucursal (si Cajero)</label>
          <select id="usr-suc">${sucursales.map((s) => `<option value="${s.id}">${esc(s.nombre)}</option>`).join('')}</select>
        </div>
        <button type="submit" class="btn btn-primary">Crear Perfil</button>
      </form>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Sucursal</th><th>Estado / Bloqueo</th><th>Acciones</th></tr></thead>
          <tbody>
            ${data.usuarios
              .map((u) => {
                const suc = sucursales.find((s) => s.id === u.sucursalId)?.nombre || '-';
                const bloqueado = u.bloqueadoHasta && new Date(u.bloqueadoHasta).getTime() > Date.now();
                return `
                  <tr>
                    <td><strong>${esc(u.username)}</strong></td>
                    <td>${esc(u.nombre)}</td>
                    <td><span class="badge badge-gray">${esc(u.role)}</span></td>
                    <td>${esc(suc)}</td>
                    <td>
                      <span class="badge ${u.activo === false ? 'badge-red' : bloqueado ? 'badge-yellow' : 'badge-green'}">
                        ${u.activo === false ? 'Inactivo' : bloqueado ? 'Bloqueado' : 'Activo'}
                      </span>
                    </td>
                    <td style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="btn btn-secondary btn-sm btn-rol" data-id="${u.id}" data-role="${u.role}">
                        Cambiar a ${u.role === 'ADMIN' ? 'CAJERO' : 'ADMIN'}
                      </button>
                      ${bloqueado ? `<button type="button" class="btn btn-primary btn-sm btn-unblock" data-id="${u.id}">Desbloquear</button>` : ''}
                    </td>
                  </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Bitácora Inmutable de Accesos (RF009.3 – RF009.4)</h3>
            <p class="card-subtitle">Registro de inicios de sesión, intentos fallidos, bloqueos y cambios de rol</p>
          </div>
        </div>
        <div class="table-wrap" style="max-height:360px;overflow-y:auto;">
          <table>
            <thead><tr><th>Fecha</th><th>Usuario</th><th>Evento</th><th>Detalle</th></tr></thead>
            <tbody>
              ${
                data.bitacora.length === 0
                  ? '<tr><td colspan="4">Sin eventos registrados aún.</td></tr>'
                  : data.bitacora
                      .map((b) => {
                        const cls =
                          b.evento === 'LOGIN_EXITOSO'
                            ? 'badge-green'
                            : b.evento === 'CUENTA_BLOQUEADA' || b.evento === 'LOGIN_FALLIDO'
                              ? 'badge-red'
                              : 'badge-gray';
                        return `
                          <tr>
                            <td>${esc(b.fecha.slice(0, 19).replace('T', ' '))}</td>
                            <td><strong>${esc(b.username)}</strong></td>
                            <td><span class="badge ${cls}">${esc(b.evento)}</span></td>
                            <td>${esc(b.detalle)}</td>
                          </tr>`;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Auditoría de Productos · Patrón Decorator (RF001)</h3>
            <p class="card-subtitle">Trazabilidad automática generada por ProductoAuditoriaDecorator</p>
          </div>
        </div>
        <div class="table-wrap" style="max-height:360px;overflow-y:auto;">
          <table>
            <thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Producto</th><th>Cambios</th></tr></thead>
            <tbody>
              ${
                data.auditoriaProductos.length === 0
                  ? '<tr><td colspan="5">Sin modificaciones de productos registradas aún.</td></tr>'
                  : data.auditoriaProductos
                      .map(
                        (a) => `
                        <tr>
                          <td>${esc(a.fecha.slice(0, 19).replace('T', ' '))}</td>
                          <td>${esc(a.usuario)}</td>
                          <td><span class="badge badge-yellow">${esc(a.accion)}</span></td>
                          <td><strong>${esc(a.productoNombre)}</strong></td>
                          <td>${esc(a.cambios)}</td>
                        </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('form-usuario')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fb = document.getElementById('usr-feedback')!;
    fb.innerHTML = '';
    try {
      await api('/api/admin/usuarios', {
        method: 'POST',
        body: JSON.stringify({
          username: (document.getElementById('usr-username') as HTMLInputElement).value,
          password: (document.getElementById('usr-pass') as HTMLInputElement).value,
          nombre: (document.getElementById('usr-nombre') as HTMLInputElement).value,
          role: (document.getElementById('usr-role') as HTMLSelectElement).value as Role,
          sucursalId: (document.getElementById('usr-suc') as HTMLSelectElement).value,
        }),
      });
      await renderAdminSistemaView(container, sucursales);
    } catch (err) {
      fb.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
    }
  });

  container.querySelectorAll('.btn-rol').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const el = btn as HTMLElement;
      const nextRole: Role = el.dataset.role === 'ADMIN' ? 'CAJERO' : 'ADMIN';
      await api(`/api/admin/usuarios/${el.dataset.id}`, {
        method: 'PUT',
        body: JSON.stringify({ role: nextRole }),
      });
      await renderAdminSistemaView(container, sucursales);
    });
  });

  container.querySelectorAll('.btn-unblock').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/admin/usuarios/${(btn as HTMLElement).dataset.id}`, {
        method: 'PUT',
        body: JSON.stringify({ desbloquear: true }),
      });
      await renderAdminSistemaView(container, sucursales);
    });
  });
}

// ==========================================
// 5. SPRINT 4: GESTIÓN DE COMPRAS Y KARDEX
// ==========================================
export async function renderComprasKardexView(container: HTMLElement, sucursales: Sucursal[]): Promise<void> {
  container.innerHTML = '<div class="card">Cargando compras y Kardex...</div>';
  const [cmpRes, prodRes] = await Promise.all([
    api<{ compras: Compra[]; kardex: MovimientoKardex[] }>('/api/compras'),
    api<{ productos: Producto[] }>('/api/productos'),
  ]);

  const hoy = new Date().toISOString().slice(0, 10);

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Sprint 4 · Gestión de Compras y Kardex (RF005)</h2>
          <p class="card-subtitle">Órdenes de compra con RUC, recepción automática en inventario y reverso controlado</p>
        </div>
      </div>
      <div id="cmp-feedback"></div>
      <form id="form-compra">
        <div class="form-row">
          <div class="field" style="max-width:170px;"><label>RUC Proveedor (13 dígitos)</label><input type="text" id="cmp-ruc" maxlength="13" placeholder="1790012345001" required /></div>
          <div class="field"><label>Razón Social</label><input type="text" id="cmp-prov" placeholder="Distribuidora Alimentos S.A." required /></div>
          <div class="field"><label>Sucursal Receptora</label><select id="cmp-suc">${sucursales.map((s) => `<option value="${s.id}">${esc(s.nombre)}</option>`).join('')}</select></div>
          <div class="field" style="max-width:150px;"><label>Fecha</label><input type="date" id="cmp-fecha" value="${hoy}" required /></div>
        </div>
        <div class="form-row">
          <div class="field"><label>Materia Prima</label><select id="cmp-prod">${prodRes.productos.filter((p) => p.activo).map((p) => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}</select></div>
          <div class="field" style="max-width:130px;"><label>Cantidad</label><input type="number" min="0.01" step="0.01" id="cmp-cant" value="10" required /></div>
          <div class="field" style="max-width:130px;"><label>Costo Unit. ($)</label><input type="number" min="0.01" step="0.01" id="cmp-costo" value="1.50" required /></div>
          <button type="submit" class="btn btn-primary">Registrar Orden de Compra</button>
        </div>
      </form>

      <div class="table-wrap" style="margin-top:14px;">
        <table>
          <thead>
            <tr><th>Orden</th><th>Fecha</th><th>Proveedor (RUC)</th><th>Sucursal</th><th>Detalle</th><th>Total</th><th>Estado</th><th>Acciones</th></tr>
          </thead>
          <tbody>
            ${
              cmpRes.compras.length === 0
                ? '<tr><td colspan="8">No hay órdenes de compra registradas.</td></tr>'
                : cmpRes.compras
                    .map((c) => {
                      const suc = sucursales.find((s) => s.id === c.sucursalId)?.nombre || c.sucursalId;
                      const badge = c.estado === 'RECIBIDA' ? 'badge-green' : c.estado === 'PENDIENTE' ? 'badge-yellow' : 'badge-red';
                      return `
                        <tr>
                          <td><strong>${esc(c.numeroOrden)}</strong></td>
                          <td>${esc(c.fecha)}</td>
                          <td>${esc(c.proveedorNombre)}<div style="font-size:11px;color:#6b7280;">${esc(c.proveedorRuc)}</div></td>
                          <td>${esc(suc)}</td>
                          <td>${c.items.map((i) => `${esc(i.nombre)} (×${i.cantidad})`).join(', ')}</td>
                          <td><strong>$ ${c.total.toFixed(2)}</strong></td>
                          <td><span class="badge ${badge}">${esc(c.estado)}</span></td>
                          <td style="display:flex;gap:6px;">
                            ${c.estado === 'PENDIENTE' ? `<button type="button" class="btn btn-primary btn-sm btn-rec-cmp" data-id="${c.id}">Recibir</button>` : ''}
                            ${c.estado !== 'ANULADA' ? `<button type="button" class="btn btn-danger btn-sm btn-anu-cmp" data-id="${c.id}">Anular</button>` : ''}
                          </td>
                        </tr>`;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Movimientos de Kardex por Sucursal</h3>
          <p class="card-subtitle">Trazabilidad automática de ingresos, egresos y anulaciones</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Fecha</th><th>Sucursal</th><th>Producto</th><th>Tipo</th><th>Cantidad</th><th>Saldo Ant.</th><th>Saldo Nuevo</th><th>Referencia</th></tr></thead>
          <tbody>
            ${
              cmpRes.kardex.length === 0
                ? '<tr><td colspan="8">Sin movimientos en Kardex aún.</td></tr>'
                : cmpRes.kardex
                    .map((k) => {
                      const suc = sucursales.find((s) => s.id === k.sucursalId)?.nombre || k.sucursalId;
                      return `
                        <tr>
                          <td>${esc(k.fecha.slice(0, 16).replace('T', ' '))}</td>
                          <td>${esc(suc)}</td>
                          <td><strong>${esc(k.productoNombre)}</strong></td>
                          <td><span class="badge badge-gray">${esc(k.tipo)}</span></td>
                          <td>${k.cantidad}</td>
                          <td>${k.saldoAnterior}</td>
                          <td><strong>${k.saldoNuevo}</strong></td>
                          <td>${esc(k.referencia)}</td>
                        </tr>`;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('form-compra')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fb = document.getElementById('cmp-feedback')!;
    fb.innerHTML = '';
    try {
      const prodSel = document.getElementById('cmp-prod') as HTMLSelectElement;
      await api('/api/compras', {
        method: 'POST',
        body: JSON.stringify({
          proveedorRuc: (document.getElementById('cmp-ruc') as HTMLInputElement).value,
          proveedorNombre: (document.getElementById('cmp-prov') as HTMLInputElement).value,
          sucursalId: (document.getElementById('cmp-suc') as HTMLSelectElement).value,
          fecha: (document.getElementById('cmp-fecha') as HTMLInputElement).value,
          items: [
            {
              productoId: prodSel.value,
              nombre: prodSel.options[prodSel.selectedIndex].text,
              cantidad: Number((document.getElementById('cmp-cant') as HTMLInputElement).value),
              costoUnitario: Number((document.getElementById('cmp-costo') as HTMLInputElement).value),
            },
          ],
        }),
      });
      await renderComprasKardexView(container, sucursales);
    } catch (err) {
      fb.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
    }
  });

  container.querySelectorAll('.btn-rec-cmp').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/compras/${(btn as HTMLElement).dataset.id}/recibir`, { method: 'POST' });
      await renderComprasKardexView(container, sucursales);
    });
  });

  container.querySelectorAll('.btn-anu-cmp').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const motivo = prompt('Ingrese el motivo obligatorio de anulación:');
      if (!motivo) return;
      try {
        await api(`/api/compras/${(btn as HTMLElement).dataset.id}/anular`, {
          method: 'POST',
          body: JSON.stringify({ motivo }),
        });
        await renderComprasKardexView(container, sucursales);
      } catch (err) {
        document.getElementById('cmp-feedback')!.innerHTML = `<div class="alert-banner alert-error">${esc((err as Error).message)}</div>`;
      }
    });
  });
}
