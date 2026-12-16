import { api } from '../api.js';
import type { BloqueTransacciones, ConteoManual, Producto, Sucursal, Usuario } from '../types.js';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export async function renderConteoManualView(
  container: HTMLElement,
  user: Usuario,
  sucursales: Sucursal[]
): Promise<void> {
  container.innerHTML = '<div class="card">Cargando hoja de conteo manual...</div>';

  const [plantillaData, historialData] = await Promise.all([
    api<{ productos: Producto[]; sucursales: Sucursal[] }>('/api/conteos/plantilla'),
    api<{ conteos: ConteoManual[] }>('/api/conteos'),
  ]);

  const productos = plantillaData.productos;
  const hoy = new Date().toISOString().slice(0, 10);
  const sucursalDefault = user.sucursalId || sucursales[0]?.id || 'suc-carcelen';

  const renderBloqueTransHtml = (prefix: 'manana' | 'noche', titulo: string, respDefault = '') => `
    <div class="trans-box">
      <div class="trans-box-title">
        <span>${titulo}</span>
        <input type="text" id="${prefix}-responsable" placeholder="Responsable" value="${escapeHtml(respDefault)}" style="width:140px; padding:3px 7px; font-size:12px;" />
      </div>
      <div class="trans-row"><span>PEDIDOS YA</span><input type="number" step="0.01" class="trans-input-${prefix}" id="${prefix}-pedidosYa" value="0" /></div>
      <div class="trans-row"><span>UBER</span><input type="number" step="0.01" class="trans-input-${prefix}" id="${prefix}-uber" value="0" /></div>
      <div class="trans-row"><span>RAPPI</span><input type="number" step="0.01" class="trans-input-${prefix}" id="${prefix}-rappi" value="0" /></div>
      <div class="trans-row"><span>TRANSFERENCIAS LOCAL</span><input type="number" step="0.01" class="trans-input-${prefix}" id="${prefix}-transferenciasLocal" value="0" /></div>
      <div class="trans-row"><span>CONSUMOS</span><input type="number" step="0.01" class="trans-input-${prefix}" id="${prefix}-consumos" value="0" /></div>
      <div class="trans-row total-row"><span>TOTAL</span><span id="${prefix}-total">$ 0.00</span></div>
      <div class="trans-row"><span>DIFERENCIA CON CUADRE</span><input type="number" step="0.01" id="${prefix}-diferenciaCuadre" value="0" /></div>
    </div>
  `;

  const renderInputCell = (p: Producto) => {
    switch (p.modoConteo) {
      case 'PAQUETE_UNIDAD':
        return `
          <div class="conteo-input-group">
            <input type="number" min="0" step="1" class="cnt-paq" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">P +</span>
            <input type="number" min="0" step="any" class="cnt-uni" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">U</span>
            <span class="conteo-total-calc" id="tot-${p.id}">= 0 u <small>(1P=${p.unidadesPorPaquete}u)</small></span>
          </div>`;
      case 'PAQUETE_BOTELLA':
        return `
          <div class="conteo-input-group">
            <input type="number" min="0" step="1" class="cnt-paq" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">P +</span>
            <input type="number" min="0" step="any" class="cnt-uni" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">B</span>
            <span class="conteo-total-calc" id="tot-${p.id}">= 0 u <small>(1P=${p.unidadesPorPaquete}B)</small></span>
          </div>`;
      case 'PORCION_GRAMO':
        return `
          <div class="conteo-input-group">
            <input type="number" min="0" step="any" class="cnt-uni" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">porc.</span>
            <span class="conteo-total-calc" id="tot-${p.id}">= 0 g <small>(×${p.unidadesPorPaquete}g)</small></span>
          </div>`;
      case 'CANASTA_PEQ_GR':
        return `
          <div class="conteo-input-group">
            <span class="conteo-unit-tag">PEQ</span>
            <input type="number" min="0" step="1" class="cnt-peq" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">GR</span>
            <input type="number" min="0" step="1" class="cnt-gr" data-id="${p.id}" value="0" />
            <span class="conteo-total-calc" id="tot-${p.id}">= 0</span>
          </div>`;
      case 'LITRO':
        return `
          <div class="conteo-input-group">
            <input type="number" min="0" step="0.1" class="cnt-uni" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">Litros</span>
          </div>`;
      case 'GRAMO':
        return `
          <div class="conteo-input-group">
            <input type="number" min="0" step="1" class="cnt-uni" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">g</span>
          </div>`;
      default:
        return `
          <div class="conteo-input-group">
            <input type="number" min="0" step="any" class="cnt-uni" data-id="${p.id}" value="0" />
            <span class="conteo-unit-tag">u</span>
          </div>`;
    }
  };

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Hoja de Conteo Manual de Materia Prima</h2>
          <p class="card-subtitle">Formato operativo de turno · Bacam Urban Food (Digitalización de hoja física)</p>
        </div>
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-cargar-ultimo">Cargar último conteo</button>
          <button type="button" class="btn btn-primary" id="btn-guardar-conteo">Guardar Conteo</button>
          <button type="button" class="btn btn-dark" id="btn-sellar-conteo">Guardar y Sellar (Inmutable)</button>
        </div>
      </div>

      <div id="conteo-feedback"></div>

      <div class="sheet-header-grid">
        <div class="field">
          <label for="cnt-fecha">INVENTARIO / FECHA</label>
          <input type="date" id="cnt-fecha" value="${hoy}" />
        </div>
        <div class="field">
          <label for="cnt-sucursal">SUCURSAL</label>
          <select id="cnt-sucursal" ${user.role === 'CAJERO' ? 'disabled' : ''}>
            ${sucursales
              .map(
                (s) =>
                  `<option value="${s.id}" ${s.id === sucursalDefault ? 'selected' : ''}>${escapeHtml(s.nombre)}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="field">
          <label for="cnt-turno">TURNO</label>
          <select id="cnt-turno">
            <option value="MAÑANA">MAÑANA</option>
            <option value="NOCHE">NOCHE</option>
          </select>
        </div>
        <div class="field">
          <label for="cnt-tipo">MOMENTO (RF010)</label>
          <select id="cnt-tipo">
            <option value="APERTURA">Apertura de Turno (RF010.1)</option>
            <option value="CAMBIO_TURNO">Cambio / Entrega (RF010.2)</option>
            <option value="CIERRE">Cierre de Turno (RF010.3)</option>
          </select>
        </div>
        <div class="field">
          <label for="cnt-cajero">ENCARGADO CAJERO</label>
          <input type="text" id="cnt-cajero" value="${escapeHtml(user.nombre)}" />
        </div>
        <div class="field">
          <label for="cnt-cocina">ENCARGADO COCINA</label>
          <input type="text" id="cnt-cocina" placeholder="Ej. Rita" />
        </div>
      </div>

      <div class="table-wrap">
        <table class="conteo-table">
          <thead>
            <tr>
              <th style="width: 240px;">PRODUCTO</th>
              <th>CONTEO</th>
              <th style="width: 110px;">INGRESAR</th>
              <th style="width: 110px;">EGRESAR</th>
            </tr>
          </thead>
          <tbody>
            ${productos
              .map(
                (p) => `
              <tr data-prod-id="${p.id}">
                <td><strong>${escapeHtml(p.nombre)}</strong></td>
                <td>${renderInputCell(p)}</td>
                <td><input type="number" min="0" step="any" class="cnt-ing" data-id="${p.id}" value="0" /></td>
                <td><input type="number" min="0" step="any" class="cnt-egr" data-id="${p.id}" value="0" /></td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>

      <div class="trans-grid">
        ${renderBloqueTransHtml('manana', 'RESPONSABLE TRANS MAÑANA', user.nombre)}
        ${renderBloqueTransHtml('noche', 'RESPONSABLE TRANS NOCHE', '')}
      </div>

      <div class="grid-2" style="margin-top: 16px;">
        <div class="field">
          <label for="cnt-novedades">NOVEDADES DEL TURNO</label>
          <textarea id="cnt-novedades" rows="3" placeholder="Ej. 29 huevos producción, 2 bebidas y 178 g papa..."></textarea>
        </div>
        <div class="form-row">
          <div class="field">
            <label for="cnt-taxi">TAXI ($)</label>
            <input type="number" min="0" step="0.01" id="cnt-taxi" value="0" />
          </div>
          <div class="field">
            <label for="cnt-almuerzo">ALMUERZO ($)</label>
            <input type="number" min="0" step="0.01" id="cnt-almuerzo" value="0" />
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Historial de Conteos Registrados</h3>
          <p class="card-subtitle">Últimos conteos guardados en la sucursal</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Sucursal</th>
              <th>Turno / Momento</th>
              <th>Encargados</th>
              <th>Total Trans. Mañana</th>
              <th>Estado (RF010.3)</th>
              <th>Novedades</th>
            </tr>
          </thead>
          <tbody id="conteo-historial-body">
            ${renderHistorialRows(historialData.conteos, sucursales)}
          </tbody>
        </table>
      </div>
    </div>
  `;

  function recalcRow(p: Producto): void {
    const totEl = document.getElementById(`tot-${p.id}`);
    if (!totEl) return;
    const paq = Number((container.querySelector(`.cnt-paq[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0);
    const uni = Number((container.querySelector(`.cnt-uni[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0);
    const peq = Number((container.querySelector(`.cnt-peq[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0);
    const gr = Number((container.querySelector(`.cnt-gr[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0);

    if (p.modoConteo === 'PAQUETE_UNIDAD') {
      const total = Math.round((paq * p.unidadesPorPaquete + uni) * 100) / 100;
      totEl.innerHTML = `= ${total} u <small>(1P=${p.unidadesPorPaquete}u)</small>`;
    } else if (p.modoConteo === 'PAQUETE_BOTELLA') {
      const total = Math.round((paq * p.unidadesPorPaquete + uni) * 100) / 100;
      totEl.innerHTML = `= ${total} u <small>(1P=${p.unidadesPorPaquete}B)</small>`;
    } else if (p.modoConteo === 'PORCION_GRAMO') {
      const total = Math.round(uni * p.unidadesPorPaquete * 100) / 100;
      totEl.innerHTML = `= ${total} g <small>(×${p.unidadesPorPaquete}g)</small>`;
    } else if (p.modoConteo === 'CANASTA_PEQ_GR') {
      totEl.textContent = `= ${peq + gr}`;
    }
  }

  for (const p of productos) {
    container
      .querySelectorAll(`.cnt-paq[data-id="${p.id}"], .cnt-uni[data-id="${p.id}"], .cnt-peq[data-id="${p.id}"], .cnt-gr[data-id="${p.id}"]`)
      .forEach((el) => {
        el.addEventListener('input', () => recalcRow(p));
      });
  }

  function setupTransCalc(prefix: 'manana' | 'noche'): void {
    const inputs = container.querySelectorAll(`.trans-input-${prefix}`);
    const update = () => {
      let sum = 0;
      inputs.forEach((inp) => {
        sum += Number((inp as HTMLInputElement).value || 0);
      });
      const el = document.getElementById(`${prefix}-total`);
      if (el) el.textContent = `$ ${sum.toFixed(2)}`;
    };
    inputs.forEach((inp) => inp.addEventListener('input', update));
  }
  setupTransCalc('manana');
  setupTransCalc('noche');

  function readBloque(prefix: 'manana' | 'noche'): Omit<BloqueTransacciones, 'total'> {
    const val = (f: string) => Number((document.getElementById(`${prefix}-${f}`) as HTMLInputElement)?.value || 0);
    return {
      responsable: (document.getElementById(`${prefix}-responsable`) as HTMLInputElement)?.value || '',
      pedidosYa: val('pedidosYa'),
      uber: val('uber'),
      rappi: val('rappi'),
      transferenciasLocal: val('transferenciasLocal'),
      consumos: val('consumos'),
      diferenciaCuadre: val('diferenciaCuadre'),
    };
  }

  function fillFromConteo(c: ConteoManual): void {
    (document.getElementById('cnt-fecha') as HTMLInputElement).value = c.fecha;
    (document.getElementById('cnt-sucursal') as HTMLSelectElement).value = c.sucursalId;
    (document.getElementById('cnt-turno') as HTMLSelectElement).value = c.turno;
    (document.getElementById('cnt-cajero') as HTMLInputElement).value = c.encargadoCajero;
    (document.getElementById('cnt-cocina') as HTMLInputElement).value = c.encargadoCocina;
    (document.getElementById('cnt-novedades') as HTMLTextAreaElement).value = c.novedades;
    (document.getElementById('cnt-taxi') as HTMLInputElement).value = String(c.taxi);
    (document.getElementById('cnt-almuerzo') as HTMLInputElement).value = String(c.almuerzo);

    for (const item of c.items) {
      const setVal = (cls: string, v: number) => {
        const el = container.querySelector(`.${cls}[data-id="${item.productoId}"]`) as HTMLInputElement | null;
        if (el) el.value = String(v);
      };
      setVal('cnt-paq', item.paquetes);
      setVal('cnt-uni', item.unidades);
      setVal('cnt-peq', item.peq);
      setVal('cnt-gr', item.gr);
      setVal('cnt-ing', item.ingresar);
      setVal('cnt-egr', item.egresar);
      const prod = productos.find((p) => p.id === item.productoId);
      if (prod) recalcRow(prod);
    }

    const fillTrans = (prefix: 'manana' | 'noche', b: BloqueTransacciones) => {
      (document.getElementById(`${prefix}-responsable`) as HTMLInputElement).value = b.responsable;
      (document.getElementById(`${prefix}-pedidosYa`) as HTMLInputElement).value = String(b.pedidosYa);
      (document.getElementById(`${prefix}-uber`) as HTMLInputElement).value = String(b.uber);
      (document.getElementById(`${prefix}-rappi`) as HTMLInputElement).value = String(b.rappi);
      (document.getElementById(`${prefix}-transferenciasLocal`) as HTMLInputElement).value = String(b.transferenciasLocal);
      (document.getElementById(`${prefix}-consumos`) as HTMLInputElement).value = String(b.consumos);
      (document.getElementById(`${prefix}-diferenciaCuadre`) as HTMLInputElement).value = String(b.diferenciaCuadre);
      const totEl = document.getElementById(`${prefix}-total`);
      if (totEl) totEl.textContent = `$ ${b.total.toFixed(2)}`;
    };
    fillTrans('manana', c.transaccionesManana);
    fillTrans('noche', c.transaccionesNoche);
  }

  document.getElementById('btn-cargar-ultimo')?.addEventListener('click', () => {
    if (historialData.conteos.length > 0) {
      fillFromConteo(historialData.conteos[0]);
    }
  });

  const guardarConteo = async (sellado: boolean) => {
    const feedback = document.getElementById('conteo-feedback')!;
    feedback.innerHTML = '';
    try {
      const items = productos.map((p) => ({
        productoId: p.id,
        nombre: p.nombre,
        modoConteo: p.modoConteo,
        paquetes: Number((container.querySelector(`.cnt-paq[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0),
        unidades: Number((container.querySelector(`.cnt-uni[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0),
        peq: Number((container.querySelector(`.cnt-peq[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0),
        gr: Number((container.querySelector(`.cnt-gr[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0),
        ingresar: Number((container.querySelector(`.cnt-ing[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0),
        egresar: Number((container.querySelector(`.cnt-egr[data-id="${p.id}"]`) as HTMLInputElement)?.value || 0),
      }));

      await api('/api/conteos', {
        method: 'POST',
        body: JSON.stringify({
          fecha: (document.getElementById('cnt-fecha') as HTMLInputElement).value,
          sucursalId: (document.getElementById('cnt-sucursal') as HTMLSelectElement).value,
          turno: (document.getElementById('cnt-turno') as HTMLSelectElement).value,
          tipoConteo: (document.getElementById('cnt-tipo') as HTMLSelectElement).value,
          sellado,
          encargadoCajero: (document.getElementById('cnt-cajero') as HTMLInputElement).value,
          encargadoCocina: (document.getElementById('cnt-cocina') as HTMLInputElement).value,
          items,
          transaccionesManana: readBloque('manana'),
          transaccionesNoche: readBloque('noche'),
          novedades: (document.getElementById('cnt-novedades') as HTMLTextAreaElement).value,
          taxi: Number((document.getElementById('cnt-taxi') as HTMLInputElement).value || 0),
          almuerzo: Number((document.getElementById('cnt-almuerzo') as HTMLInputElement).value || 0),
        }),
      });

      feedback.innerHTML = `<div class="alert-banner alert-success">${sellado ? 'Conteo guardado y SELLADO inmutablemente.' : 'Conteo guardado correctamente y actualizado en Kardex.'}</div>`;
      const updated = await api<{ conteos: ConteoManual[] }>('/api/conteos');
      const tbody = document.getElementById('conteo-historial-body');
      if (tbody) {
        tbody.innerHTML = renderHistorialRows(updated.conteos, sucursales);
        bindSellarButtons();
      }
    } catch (err) {
      feedback.innerHTML = `<div class="alert-banner alert-error">${escapeHtml((err as Error).message)}</div>`;
    }
  };

  function bindSellarButtons(): void {
    container.querySelectorAll('.btn-sellar-row').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = (btn as HTMLElement).dataset.id!;
        await api(`/api/conteos/${id}/sellar`, { method: 'POST' });
        const updated = await api<{ conteos: ConteoManual[] }>('/api/conteos');
        const tbody = document.getElementById('conteo-historial-body');
        if (tbody) {
          tbody.innerHTML = renderHistorialRows(updated.conteos, sucursales);
          bindSellarButtons();
        }
      });
    });
  }
  bindSellarButtons();

  document.getElementById('btn-guardar-conteo')?.addEventListener('click', () => guardarConteo(false));
  document.getElementById('btn-sellar-conteo')?.addEventListener('click', () => guardarConteo(true));
}

function renderHistorialRows(conteos: ConteoManual[], sucursales: Sucursal[]): string {
  if (conteos.length === 0) {
    return '<tr><td colspan="7">Sin conteos registrados aún.</td></tr>';
  }
  return conteos
    .map((c) => {
      const suc = sucursales.find((s) => s.id === c.sucursalId)?.nombre || c.sucursalId;
      const estadoBadge = c.sellado
        ? '<span class="badge badge-green">Sellado (Inmutable)</span>'
        : `<button type="button" class="btn btn-dark btn-sm btn-sellar-row" data-id="${c.id}">Sellar Turno</button>`;
      return `
        <tr>
          <td><strong>${escapeHtml(c.fecha)}</strong></td>
          <td>${escapeHtml(suc)}</td>
          <td><span class="badge badge-gray">${escapeHtml(c.turno)} · ${escapeHtml(c.tipoConteo || 'APERTURA')}</span></td>
          <td>${escapeHtml(c.encargadoCajero)} / ${escapeHtml(c.encargadoCocina || '-')}</td>
          <td>$ ${c.transaccionesManana.total.toFixed(2)}</td>
          <td>${estadoBadge}</td>
          <td>${escapeHtml(c.novedades || '-')}</td>
        </tr>`;
    })
    .join('');
}
