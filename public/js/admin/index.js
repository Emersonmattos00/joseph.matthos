/* ============================================================
   js/admin/index.js — Entrypoint do painel administrativo
   ------------------------------------------------------------
   - Registra atalho Ctrl+Shift+A antes de qualquer API
   - Detecta URL /?admin e abre o painel automaticamente
   - FLUXO: sessão → conteúdo → dashboard
   - Binds resilientes (try/catch por editor)
   - Nav tabs com bind único (MutationObserver no <nav>)
   - Uploads de imagem via Base64; áudio em editors/albums.js
   ============================================================ */

import { AdminState, markDirty, markClean, updateSaveButtonState } from './state.js';
import {
  initAdminShortcuts,
  openAdminSite,
  openPublicSite,
  showAdminLogin
} from './auth.js';
import { loadContent, saveContent } from './content.js';
import { renderDashboard } from './dashboard.js';
import { renderUsersTable, invalidateUsersCache } from './users.js';
import { renderSales, invalidateSalesCache } from './sales.js';
import { bindUpload } from './uploads.js';
import { renderFrasesEditor } from './editors/frases.js';
import { renderAlbumsEditor } from './editors/albums.js';
import { renderPlaylistsEditor } from './editors/playlists.js';
import { renderPlansEditor } from './editors/plans.js';
import { renderSocialEditor, bindSocialsAddButton } from './editors/socials.js';
import { getByPath, setByPath } from './ui/dom.js';
import { toast } from './ui/toast.js';
import { renderBackupInfo } from './backup.js';
import { initAdminMiniPlayer } from './miniplayer.js?v=46'; // MP-01
import { DEFAULT_CONTENT } from '../config.js';
import { safeMediaUrl } from '../utils.js';

export { AdminState };

let bootstrapped = false;

const TAB_TITLES = {
  dashboard: 'Dashboard',
  geral: 'Geral',
  hero: 'Hero',
  sobre: 'Sobre',
  filosofia: 'Filosofia',
  discografia: 'Discografia',
  playlists: 'Playlists',
  vendas: 'Vendas',
  planos: 'Planos',
  contato: 'Contato',
  usuarios: 'Usuários',
  aparencia: 'Aparência',
  backup: 'Backup'
};

// ─────────────────────────────────────────────────────────────
// Bootstrap
// ─────────────────────────────────────────────────────────────
async function bootstrap() {
  if (bootstrapped) return;
  bootstrapped = true;
  console.log('[admin] bootstrap iniciado');

  initAdminShortcuts();
  initAdminDrawer(); // ADM-HAMB: gaveta do menu
  bindNavTabs();
  bindContentInputs();
  bindGlobalActions();
  bindEditorButtons();
  bindUploadZones();
  bindRefreshButtons();

  try { initAdminMiniPlayer(); } catch (e) { console.warn('[admin] miniplayer indisponível:', e); } // MP-01

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('admin')) {
    setTimeout(() => {
      openAdminSite();
    }, 0);
  }

  console.log('[admin] bootstrap completo');
}

// ─────────────────────────────────────────────────────────────
// Pós-login: carrega conteúdo e renderiza
// ─────────────────────────────────────────────────────────────
export async function loadAdminContentAndRender() {
  console.log('[admin] carregando conteúdo pós-login...');

  try {
    const loaded = await loadContent();
    AdminState.content = loaded.data;
    AdminState.contentVersion = loaded.version;
    AdminState.contentUpdatedAt = loaded.updatedAt || null;
    AdminState.contentReady = true;
    console.log('[admin] conteúdo carregado, versão', loaded.version);
    markClean();
  } catch (err) {
    AdminState.content = null;
    AdminState.contentVersion = null;
    AdminState.contentUpdatedAt = null;
    AdminState.contentReady = false;
    markClean();

    if (err?.status === 401) {
      console.warn('[admin] sessão inválida ao carregar conteúdo');
      showAdminLogin();
      return;
    }
    if (err?.status === 403) {
      toast('Acesso negado ao conteúdo administrativo.', '⚠');
    } else {
      console.error('[admin] loadContent falhou:', err);
      toast('Não foi possível carregar o conteúdo salvo. A edição foi bloqueada para proteger os dados.', '⚠');
    }

    // O dashboard é independente do conteúdo editorial; pode carregar,
    // mas os editores permanecem bloqueados até uma leitura bem-sucedida.
    renderDashboard().catch((dashboardErr) => {
      if (dashboardErr?.status === 401) showAdminLogin();
      else if (dashboardErr?.status === 403) toast('Acesso negado ao dashboard.', '⚠');
      else console.warn('[admin] dashboard:', dashboardErr);
    });
    return;
  }

  safeCall('applyContentToSite', AdminState.content);
  safeCall('refreshFlatPlaylist');
  safeCall('refreshPlanConfig');
  safeCall('updateCartFab');

  loadAllAdminFields();

  renderDashboard().catch((err) => {
    if (err?.status === 401) {
      showAdminLogin();
      return;
    }
    if (err?.status === 403) {
      toast('Acesso negado ao dashboard.', '⚠');
      return;
    }
    console.warn('[admin] dashboard:', err);
  });

  console.log('[admin] conteúdo aplicado e dashboard renderizado');
}

// ─────────────────────────────────────────────────────────────
// ADM-HAMB (16/12/2026): menu do painel em gaveta retrátil —
// o botão de três linhas (hambúrguer) abre e o X fecha. Fecha
// também com Esc, clique no fundo escurecido ou ao escolher
// uma seção. Bind único via dataset (idempotente no rebind).
// ─────────────────────────────────────────────────────────────
function initAdminDrawer() {
  const toggle = document.getElementById('adminMenuToggle');
  if (!toggle || toggle.dataset.drawerBound === '1') return;
  toggle.dataset.drawerBound = '1';

  const closeBtn = document.getElementById('adminMenuClose');
  const backdrop = document.getElementById('adminDrawerBackdrop');
  const sidebar = document.querySelector('.admin-sidebar');

  const isOpen = () => document.body.classList.contains('admin-drawer-open');

  const openDrawer = () => {
    document.body.classList.add('admin-drawer-open');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Abrir menu (aberto)');
    if (closeBtn) closeBtn.focus();
  };

  const closeDrawer = () => {
    document.body.classList.remove('admin-drawer-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Abrir menu');
  };

  toggle.addEventListener('click', () => {
    if (isOpen()) closeDrawer(); else openDrawer();
  });

  if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
  if (backdrop) backdrop.addEventListener('click', closeDrawer);

  // Esc fecha e devolve o foco ao hambúrguer
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) {
      closeDrawer();
      toggle.focus();
    }
  });

  // Sair/Ver site (no pé da gaveta) também fecham, para não
  // carregar o estado aberto ao voltar ao painel
  if (sidebar) {
    sidebar.addEventListener('click', (e) => {
      if (e.target.closest('#adminViewSite, #adminLogout')) closeDrawer();
    });
  }

  // Disponibiliza para onClickNavButton (fecha ao trocar de aba)
  window.__adminCloseDrawer = closeDrawer;
  console.log('[admin] gaveta do menu pronta (ADM-HAMB)');
}

// ─────────────────────────────────────────────────────────────
// Nav tabs
// ─────────────────────────────────────────────────────────────
function bindNavTabs() {
  const attach = () => {
    const buttons = document.querySelectorAll('.admin-nav button');
    let newlyBound = 0;

    buttons.forEach((btn) => {
      if (btn.dataset.bound === '1') return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', onClickNavButton);
      newlyBound++;
    });

    if (newlyBound > 0) {
      console.log(`[admin] bindNavTabs: ${newlyBound} novos botões (total ${buttons.length})`);
    }
  };

  attach();

  const nav = document.querySelector('.admin-nav');
  if (nav && !nav.dataset.observed) {
    nav.dataset.observed = '1';
    const observer = new MutationObserver(attach);
    observer.observe(nav, { childList: true, subtree: true });
    console.log('[admin] MutationObserver ativo no .admin-nav');
  } else if (!nav) {
    const observer = new MutationObserver(() => {
      const navNow = document.querySelector('.admin-nav');
      if (navNow && !navNow.dataset.observed) {
        navNow.dataset.observed = '1';
        attach();
        observer.disconnect();
        const obs2 = new MutationObserver(attach);
        obs2.observe(navNow, { childList: true, subtree: true });
        console.log('[admin] nav detectado e observado');
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

async function onClickNavButton(event) {
  const btn = event.currentTarget;
  const tab = btn.dataset.tab;
  if (!tab) return;

  const contentTabs = new Set([
    'geral', 'hero', 'sobre', 'filosofia', 'discografia',
    'playlists', 'planos', 'contato', 'aparencia'
  ]);
  if (contentTabs.has(tab) && (!AdminState.contentReady || !AdminState.content)) {
    toast('Conteúdo não carregado. Tente novamente antes de abrir este editor.', '⚠');
    return;
  }

  document.querySelectorAll('.admin-nav button').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.admin-section').forEach((s) => s.classList.remove('active'));
  btn.classList.add('active');

  const section = document.getElementById('tab-' + tab);
  if (section) section.classList.add('active');

  const titleEl = document.getElementById('adminTabTitle');
  if (titleEl) titleEl.textContent = TAB_TITLES[tab] || tab;

  // ADM-HAMB: escolheu a seção, a gaveta recolhe de volta
  if (typeof window.__adminCloseDrawer === 'function') window.__adminCloseDrawer();

  try {
    if (tab === 'usuarios') {
      invalidateUsersCache();
      await renderUsersTable({ force: true });
    } else if (tab === 'vendas') {
      invalidateSalesCache();
      await renderSales({ force: true });
    } else if (tab === 'backup') {
      renderBackupInfo(AdminState);
    } else if (tab === 'aparencia') {
      loadAllAdminFields();
    } else if (tab === 'contato') {
      renderSocialEditor(AdminState.content);
    } else if (tab === 'discografia') {
      renderAlbumsEditor(AdminState.content);
    } else if (tab === 'playlists') {
      renderPlaylistsEditor(AdminState.content);
    }
  } catch (err) {
    if (err?.status === 401) {
      toast('Sua sessão expirou. Entre novamente.', '⚠');
      showAdminLogin();
      return;
    }
    if (err?.status === 403) {
      toast('Você não tem permissão para acessar esta área.', '⚠');
      return;
    }
    console.error(`[admin] tab ${tab}:`, err);
    toast(err?.message || `Erro em "${TAB_TITLES[tab] || tab}".`, '⚠');
  }
}

// ─────────────────────────────────────────────────────────────
// Campos data-content
// ─────────────────────────────────────────────────────────────
function loadAllAdminFields() {
  const content = AdminState.content;
  if (!content) return;

  ensureContentStructure(content);

  try {
    document.querySelectorAll('[data-content]').forEach((el) => {
      const val = getByPath(content, el.dataset.content);
      if (el.type === 'color') el.value = val || '#000000';
      else if (el.type === 'checkbox') el.checked = !!val;
      else el.value = val == null ? '' : val;
    });
  } catch (err) {
    console.error('[admin] campos genéricos:', err);
  }

  safeRender('frases', () => renderFrasesEditor(content));
  safeRender('albums', () => renderAlbumsEditor(content));
  safeRender('playlists', () => renderPlaylistsEditor(content));
  safeRender('plans', () => renderPlansEditor(content));
  safeRender('socials', () => renderSocialEditor(content));

  try { updateBgPreview(content); } catch (e) { console.warn('preview bg', e); }
  try { updateVinylPreview(content); } catch (e) { console.warn('preview vinyl', e); }
  try { updateSobrePreview(content); } catch (e) { console.warn('preview sobre', e); }
}

function safeRender(name, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`[admin] erro em render${name}:`, err);
  }
}

function ensureContentStructure(content) {
  if (!content.filosofia) content.filosofia = {};
  if (!Array.isArray(content.filosofia.frases)) content.filosofia.frases = [];

  if (!content.discografia) content.discografia = {};
  if (!Array.isArray(content.discografia.albums)) content.discografia.albums = [];

  if (!Array.isArray(content.playlists)) content.playlists = [];

  if (!content.planos) content.planos = {};
  if (!Array.isArray(content.planos.plans)) content.planos.plans = [];

  if (!content.contato) content.contato = {};
  if (!Array.isArray(content.contato.socials)) content.contato.socials = [];

  if (!content.branding) content.branding = {};
  if (!content.hero) content.hero = {};
  if (!content.sobre) content.sobre = {};
  if (!content.aparencia) content.aparencia = {};
}

// ─────────────────────────────────────────────────────────────
// Inputs data-content
// ─────────────────────────────────────────────────────────────
function bindContentInputs() {
  document.querySelectorAll('[data-content]').forEach((el) => {
    if (el.dataset.bound === '1') return;
    el.dataset.bound = '1';

    el.addEventListener('input', () => {
      if (!AdminState.contentReady || !AdminState.content) {
        toast('Conteúdo não carregado. Recarregue antes de editar.', '⚠');
        return;
      }
      let val = el.value;
      if (el.type === 'checkbox') val = el.checked;
      else if (el.type === 'number') val = parseFloat(val) || 0;

      setByPath(AdminState.content, el.dataset.content, val);
      markDirty();

      const key = el.dataset.content;
      if (key === 'branding.bgImage') updateBgPreview(AdminState.content);
      if (key === 'hero.vinyl.image') updateVinylPreview(AdminState.content);
      if (key === 'sobre.image') updateSobrePreview(AdminState.content);

      safeCall('applyContentToSite', AdminState.content);
    });
  });
}

// ─────────────────────────────────────────────────────────────
// Botões dos editores
// ─────────────────────────────────────────────────────────────
function bindEditorButtons() {
  // bindPlaylistsAddButton removido — não existe em editors/playlists.js
  try { bindSocialsAddButton(); } catch (e) { console.warn(e); }

  const addFraseBtn = document.getElementById('addFraseBtn');
  if (addFraseBtn && addFraseBtn.dataset.bound !== '1') {
    addFraseBtn.dataset.bound = '1';
    addFraseBtn.addEventListener('click', () => {
      if (!AdminState.contentReady || !AdminState.content) {
        toast('Conteúdo não carregado. Recarregue antes de editar.', '⚠');
        return;
      }
      if (!AdminState.content.filosofia) AdminState.content.filosofia = {};
      if (!Array.isArray(AdminState.content.filosofia.frases)) AdminState.content.filosofia.frases = [];
      AdminState.content.filosofia.frases.push({
        text: 'Nova frase',
        author: 'Joseph Matthos'
      });
      renderFrasesEditor(AdminState.content);
      markDirty();
      safeCall('applyContentToSite', AdminState.content);
    });
  }
}

// ─────────────────────────────────────────────────────────────
// Uploads de imagem
// ─────────────────────────────────────────────────────────────
function bindUploadZones() {
  document.querySelectorAll('[data-upload-target]').forEach((zone) => {
    if (zone.dataset.uploadBound === '1') return;
    zone.dataset.uploadBound = '1';

    zone.setAttribute('role', 'button');
    zone.setAttribute('tabindex', '0');

    const openInput = () => {
      const inputId = zone.dataset.uploadTarget;
      if (inputId) {
        const el = document.getElementById(inputId);
        if (el) el.click();
      }
    };

    zone.addEventListener('click', openInput);
    zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openInput();
      }
    });
  });

  try {
    bindUpload('bgUpload', ({ url }) => {
      if (!AdminState.contentReady || !AdminState.content || !url) return;
      if (!AdminState.content.branding) AdminState.content.branding = {};
      AdminState.content.branding.bgImage = url;
      markDirty();
      updateBgPreview(AdminState.content);
      safeCall('applyContentToSite', AdminState.content);
      toast('Imagem de fundo atualizada.', '🖼');
    }, 'image');
  } catch (e) { console.warn(e); }

  try {
    bindUpload('vinylUpload', ({ url }) => {
      if (!AdminState.contentReady || !AdminState.content || !url) return;
      if (!AdminState.content.hero) AdminState.content.hero = {};
      if (!AdminState.content.hero.vinyl) AdminState.content.hero.vinyl = {};
      AdminState.content.hero.vinyl.image = url;
      markDirty();
      updateVinylPreview(AdminState.content);
      safeCall('applyContentToSite', AdminState.content);
      toast('Imagem do vinil atualizada.', '🖼');
    }, 'image');
  } catch (e) { console.warn(e); }

  try {
    bindUpload('sobreUpload', ({ url }) => {
      if (!AdminState.contentReady || !AdminState.content || !url) return;
      if (!AdminState.content.sobre) AdminState.content.sobre = {};
      AdminState.content.sobre.image = url;
      markDirty();
      updateSobrePreview(AdminState.content);
      safeCall('applyContentToSite', AdminState.content);
      toast('Imagem da seção Sobre atualizada.', '🖼');
    }, 'image');
  } catch (e) { console.warn(e); }
}

// ─────────────────────────────────────────────────────────────
// Botões de refresh
// ─────────────────────────────────────────────────────────────
function bindRefreshButtons() {
  const salesRefresh = document.getElementById('salesRefresh');
  if (salesRefresh && salesRefresh.dataset.bound !== '1') {
    salesRefresh.dataset.bound = '1';
    salesRefresh.addEventListener('click', async () => {
      invalidateSalesCache();
      try {
        await renderSales({ force: true });
        toast('Vendas atualizadas.', '↻');
      } catch (err) {
        if (err?.status === 401) {
          toast('Sua sessão expirou. Entre novamente.', '⚠');
          showAdminLogin();
          return;
        }
        if (err?.status === 403) {
          toast('Você não tem permissão para atualizar estes dados.', '⚠');
          return;
        }
        toast(err?.message || 'Falha ao atualizar.', '⚠');
      }
    });
  }

  const usersRefresh = document.getElementById('usersRefresh');
  if (usersRefresh && usersRefresh.dataset.bound !== '1') {
    usersRefresh.dataset.bound = '1';
    usersRefresh.addEventListener('click', async () => {
      invalidateUsersCache();
      try {
        await renderUsersTable({ force: true });
        toast('Usuários atualizados.', '↻');
      } catch (err) {
        if (err?.status === 401) {
          toast('Sua sessão expirou. Entre novamente.', '⚠');
          showAdminLogin();
          return;
        }
        if (err?.status === 403) {
          toast('Você não tem permissão para atualizar estes dados.', '⚠');
          return;
        }
        toast(err?.message || 'Falha ao atualizar.', '⚠');
      }
    });
  }
}

// ─────────────────────────────────────────────────────────────
// Ações globais
// ─────────────────────────────────────────────────────────────
function bindGlobalActions() {
  const saveBtn = document.getElementById('adminSaveBtn');
  if (saveBtn && saveBtn.dataset.bound !== '1') {
    saveBtn.dataset.bound = '1';
    saveBtn.addEventListener('click', async () => {
      if (saveBtn.disabled) return;
      if (!AdminState.contentReady || !AdminState.content || !Number.isSafeInteger(AdminState.contentVersion)) {
        toast('Conteúdo não carregado. Recarregue antes de salvar.', '⚠');
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = '💾 Salvando...';

      try {
        const saved = await saveContent(AdminState.content, {
          baseVersion: AdminState.contentVersion
        });
        AdminState.contentVersion = saved.version;
        markClean();
        toast('Alterações salvas.', '💾');
      } catch (err) {
        console.error('[admin] save:', err);
        if (err?.code === 'VERSION_CONFLICT' || err?.status === 409) {
          toast('Alterado por outro admin. Recarregue.', '⚠');
        } else if (err?.status === 401) {
          toast('Sua sessão expirou. Entre novamente.', '⚠');
          showAdminLogin();
        } else if (err?.status === 403) {
          toast('Você não tem permissão para salvar este conteúdo.', '⚠');
        } else {
          toast(err?.message || 'Não foi possível salvar.', '⚠');
        }
      } finally {
        updateSaveButtonState();
      }
    });
  }

  const resetBtn = document.getElementById('adminResetBtn');
  if (resetBtn && resetBtn.dataset.bound !== '1') {
    resetBtn.dataset.bound = '1';
    resetBtn.addEventListener('click', async () => {
      if (!AdminState.contentReady || !AdminState.content || !Number.isSafeInteger(AdminState.contentVersion)) {
        toast('Conteúdo não carregado. Recarregue antes de restaurar.', '⚠');
        return;
      }
      if (!confirm('Restaurar todo o conteúdo para o padrão?')) return;
      resetBtn.disabled = true;
      try {
        const nextContent = JSON.parse(JSON.stringify(DEFAULT_CONTENT));
        const saved = await saveContent(nextContent, { baseVersion: AdminState.contentVersion });
        AdminState.content = nextContent;
        AdminState.contentVersion = saved.version;
        AdminState.contentUpdatedAt = saved.updatedAt || null;
        loadAllAdminFields();
        markClean();
        safeCall('applyContentToSite', AdminState.content);
        safeCall('refreshFlatPlaylist');
        safeCall('refreshPlanConfig');
        toast('Conteúdo restaurado.', '↺');
      } catch (err) {
        console.error('[admin] reset:', err);
        if (err?.status === 401) showAdminLogin();
        else if (err?.status === 403) toast('Você não tem permissão para restaurar o conteúdo.', '⚠');
        else toast(err?.message || 'Falha ao restaurar.', '⚠');
      } finally {
        resetBtn.disabled = false;
      }
    });
  }

  const exportBtn = document.getElementById('exportBtn');
  if (exportBtn && exportBtn.dataset.bound !== '1') {
    exportBtn.dataset.bound = '1';
    exportBtn.addEventListener('click', () => {
      if (!AdminState.contentReady || !AdminState.content) {
        toast('Conteúdo não carregado. Exportação bloqueada.', '⚠');
        return;
      }
      const pack = {
        _version: AdminState.contentVersion,
        _exportedAt: new Date().toISOString(),
        content: AdminState.content
      };
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `joseph-matthos-content-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Exportado.', '⬇');
    });
  }

  const importFile = document.getElementById('importFile');
  if (importFile && importFile.dataset.bound !== '1') {
    importFile.dataset.bound = '1';
    importFile.addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      importFile.disabled = true;
      try {
        if (!AdminState.contentReady || !AdminState.content || !Number.isSafeInteger(AdminState.contentVersion)) {
          throw new Error('Conteúdo remoto não carregado. Importação bloqueada.');
        }
        if (f.size > 2_000_000) throw new Error('Arquivo excede o limite de 2 MB.');
        const text = await f.text();
        const parsed = JSON.parse(text);
        const data = parsed && Object.prototype.hasOwnProperty.call(parsed, 'content')
          ? parsed.content
          : parsed;
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('O arquivo deve conter um objeto de conteúdo.');
        }
        const nextContent = deepMerge(JSON.parse(JSON.stringify(DEFAULT_CONTENT)), data);

        // BK-01: a importação SOBRESCREVE o conteúdo editorial do servidor
        // (PUT com a versão carregada) — exigir confirmação explícita e
        // avisar quando houver alterações locais não salvas (elas serão
        // descartadas pelo markClean() logo após o save).
        if (AdminState.dirty) {
          const ok = window.confirm(
            'Há alterações LOCAIS não salvas. Importar vai descartá-las e sobrescrever o conteúdo do site no servidor.\n\n' +
            `Arquivo: ${f.name} (${(f.size / 1024).toFixed(1)} KB)\nContinuar?`
          );
          if (!ok) return;
        } else {
          const ok = window.confirm(
            `Importar "${f.name}"? Isso sobrescreve o conteúdo editorial do site no servidor (versão atual: ${AdminState.contentVersion}).`
          );
          if (!ok) return;
        }

        const saved = await saveContent(nextContent, { baseVersion: AdminState.contentVersion });
        AdminState.content = nextContent;
        AdminState.contentVersion = saved.version;
        AdminState.contentUpdatedAt = saved.updatedAt || null;
        loadAllAdminFields();
        markClean();
        safeCall('applyContentToSite', AdminState.content);
        safeCall('refreshFlatPlaylist');
        safeCall('refreshPlanConfig');
        toast('Conteúdo importado e salvo.', '⬆');
      } catch (err) {
        console.error('[admin] import:', err);
        if (err?.status === 401) showAdminLogin();
        else if (err?.status === 403) toast('Você não tem permissão para importar conteúdo.', '⚠');
        else toast(err?.message || 'Arquivo inválido.', '⚠');
      } finally {
        e.target.value = '';
        importFile.disabled = false;
      }
    });
  }
}

// ─────────────────────────────────────────────────────────────
// Previews
// ─────────────────────────────────────────────────────────────
function updateBgPreview(content = AdminState.content) {
  const el = document.getElementById('bgPreview');
  if (!el) return;
  const safe = safeMediaUrl(content?.branding?.bgImage);
  if (safe) {
    el.style.backgroundImage = `url('${safe}')`;
    el.textContent = '';
  } else {
    el.style.backgroundImage = '';
    el.textContent = 'Sem imagem';
  }
}

function updateVinylPreview(content = AdminState.content) {
  const el = document.getElementById('vinylPreview');
  if (!el) return;
  const safe = safeMediaUrl(content?.hero?.vinyl?.image);
  if (safe) {
    el.style.backgroundImage = `url('${safe}')`;
    el.textContent = '';
  } else {
    el.style.backgroundImage = '';
    el.textContent = 'Sem imagem';
  }
}

function updateSobrePreview(content = AdminState.content) {
  const el = document.getElementById('sobrePreview');
  if (!el) return;
  const safe = safeMediaUrl(content?.sobre?.image);
  if (safe) {
    el.style.backgroundImage = `url('${safe}')`;
    el.textContent = '';
  } else {
    el.style.backgroundImage = '';
    el.textContent = 'Sem imagem';
  }
}

// ─────────────────────────────────────────────────────────────
// Utils
// ─────────────────────────────────────────────────────────────
function deepMerge(target, source) {
  if (Array.isArray(source)) return JSON.parse(JSON.stringify(source));
  if (!source || typeof source !== 'object') return source === undefined ? target : source;

  const out = target && typeof target === 'object' && !Array.isArray(target)
    ? { ...target }
    : {};

  for (const key of Object.keys(source)) {
    // Evita prototype pollution durante a importação de JSON.
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
    const value = source[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function safeCall(name, ...args) {
  const fn = window[name];
  if (typeof fn === 'function') {
    try { fn(...args); }
    catch (err) { console.warn(`[admin] ${name} falhou:`, err); }
  }
}

// ─────────────────────────────────────────────────────────────
// Start
// ─────────────────────────────────────────────────────────────
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}

window.__adminRebind = () => {
  document.querySelectorAll('.admin-nav button').forEach((b) => delete b.dataset.bound);
  bindNavTabs();
  console.log('[admin] rebind manual executado');
};

Object.defineProperty(window, '__admin', {
  value: Object.freeze({
    get state() {
      try {
        return JSON.parse(JSON.stringify({
          version: AdminState.contentVersion,
          user: AdminState.user,
          dirty: AdminState.dirty,
          content: AdminState.content
        }));
      } catch {
        return { error: 'snapshot failed' };
      }
    },
    rebind: () => window.__adminRebind(),
    async reload() {
      await loadAdminContentAndRender();
    },
    bootContent: () => loadAdminContentAndRender()
  }),
  writable: false,
  configurable: false
});
