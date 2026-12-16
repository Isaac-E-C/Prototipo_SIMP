import './styles.css';
import { api, getToken, setToken } from './api.js';
import type { Sucursal, Usuario } from './types.js';
import { renderConteoManualView } from './views/conteoManualView.js';
import {
  renderAdminSistemaView,
  renderCatalogoView,
  renderComprasKardexView,
  renderExcelPosView,
  renderUnidadesCategoriasView,
} from './views/adminViews.js';

type TabId = 'conteo' | 'excel' | 'catalogo' | 'unidades' | 'sistema' | 'compras';

let currentUser: Usuario | null = null;
let sucursales: Sucursal[] = [];
let activeTab: TabId = 'conteo';

const appEl = document.getElementById('app')!;

async function bootstrap(): Promise<void> {
  const token = getToken();
  if (token) {
    try {
      const res = await api<{ user: Usuario; sucursales: Sucursal[] }>('/api/auth/me');
      currentUser = res.user;
      sucursales = res.sucursales;
      activeTab = currentUser.role === 'ADMIN' ? 'excel' : 'conteo';
      renderApp();
      return;
    } catch {
      setToken(null);
    }
  }
  renderLogin();
}

function renderLogin(errorMsg = ''): void {
  appEl.innerHTML = `
    <div class="login-wrapper">
      <div class="login-card">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
          <span class="brand-badge">SIMP</span>
          <strong style="font-size:18px;">Bacam Urban Food</strong>
        </div>
        <p style="color:#6b7280;margin:0 0 18px;font-size:13px;">
          Sistema de Inventario de Materia Prima · Sprints 0–4
        </p>
        ${errorMsg ? `<div class="alert-banner alert-error">${errorMsg}</div>` : ''}
        <form id="login-form">
          <div class="field" style="margin-bottom:12px;">
            <label for="login-user">Usuario</label>
            <input type="text" id="login-user" required placeholder="admin o cajero.carcelen" />
          </div>
          <div class="field" style="margin-bottom:16px;">
            <label for="login-pass">Contraseña</label>
            <input type="password" id="login-pass" required placeholder="123" />
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%;">Ingresar al Sistema</button>
        </form>
        <div class="demo-pills">
          <span style="width:100%;font-size:11.5px;color:#6b7280;">Acceso rápido (prototipo):</span>
          <button type="button" class="btn btn-secondary btn-sm" id="quick-admin">Administrador (Todo + Excel)</button>
          <button type="button" class="btn btn-secondary btn-sm" id="quick-cajero">Cajero Carcelén (Solo Conteo)</button>
        </div>
      </div>
    </div>
  `;

  const doLogin = async (username: string, password: string) => {
    try {
      const res = await api<{ token: string; user: Usuario; sucursales: Sucursal[] }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setToken(res.token);
      currentUser = res.user;
      sucursales = res.sucursales;
      activeTab = currentUser.role === 'ADMIN' ? 'excel' : 'conteo';
      renderApp();
    } catch (err) {
      renderLogin((err as Error).message);
    }
  };

  document.getElementById('login-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const u = (document.getElementById('login-user') as HTMLInputElement).value;
    const p = (document.getElementById('login-pass') as HTMLInputElement).value;
    doLogin(u, p);
  });

  document.getElementById('quick-admin')?.addEventListener('click', () => doLogin('admin', '123'));
  document.getElementById('quick-cajero')?.addEventListener('click', () => doLogin('cajero.carcelen', '123'));
}

function renderApp(): void {
  if (!currentUser) return;

  // Control estricto de rol: Cajeros solo ven Conteo Manual
  const tabs: { id: TabId; label: string }[] =
    currentUser.role === 'ADMIN'
      ? [
          { id: 'excel', label: 'Excel POS & Conciliación' },
          { id: 'conteo', label: 'Conteo Manual (RF010)' },
          { id: 'catalogo', label: 'Productos (RF001)' },
          { id: 'unidades', label: 'Unidades y Categorías (RF002-003)' },
          { id: 'compras', label: 'Compras y Kardex (RF005)' },
          { id: 'sistema', label: 'Sistema y Auditoría (RF009)' },
        ]
      : [{ id: 'conteo', label: 'Conteo Manual' }];

  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-brand">
        <span class="brand-badge">SIMP</span>
        <span>Bacam Urban Food</span>
      </div>
      <nav class="topbar-nav">
        ${tabs
          .map(
            (t) =>
              `<button type="button" class="nav-btn ${activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`
          )
          .join('')}
      </nav>
      <div class="topbar-user">
        <span>${currentUser.nombre}</span>
        <span class="role-pill">${currentUser.role}</span>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-logout">Salir</button>
      </div>
    </header>
    <main class="container" id="view-container"></main>
  `;

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = (btn as HTMLElement).dataset.tab as TabId;
      renderApp();
    });
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setToken(null);
    currentUser = null;
    renderLogin();
  });

  const viewContainer = document.getElementById('view-container')!;
  if (currentUser.role === 'CAJERO' || activeTab === 'conteo') {
    void renderConteoManualView(viewContainer, currentUser, sucursales);
  } else if (activeTab === 'excel') {
    void renderExcelPosView(viewContainer, sucursales);
  } else if (activeTab === 'catalogo') {
    void renderCatalogoView(viewContainer);
  } else if (activeTab === 'unidades') {
    void renderUnidadesCategoriasView(viewContainer);
  } else if (activeTab === 'sistema') {
    void renderAdminSistemaView(viewContainer, sucursales);
  } else if (activeTab === 'compras') {
    void renderComprasKardexView(viewContainer, sucursales);
  }
}

void bootstrap();
