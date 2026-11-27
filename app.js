/* ============ 1. CONFIGURAÇÃO DO SUPABASE ============
   Supabase > Project Settings > API:
   - Project URL
   - anon public key (chave pública "anon" / "publishable") */
const SUPABASE_URL = "https://dxswzwxwkqdkmhobvmmv.supabase.co";
const SUPABASE_KEY = "sb_publishable_P41ewD5K1bgnOKTOdB-a8w__nlRz6wX";

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

/* ============ 2. ESTADO E UTILITÁRIOS ============ */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

let usuario = null, produtos = [], categorias = [], movs = [], canal = null, timerRecarga = null;
let filtroCat = '', editId = null, movAtual = null;
const isAdmin = () => usuario && usuario.perfil === 'admin';
const busca = (p, q) => (p.nome + ' ' + (p.codigo || '')).toLowerCase().includes(q);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ============ 3. LOGIN ============ */
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault(); $('#login-erro').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('#login-email').value.trim(), password: $('#login-senha').value });
  if (error) {
    $('#login-erro').textContent = /invalid login/i.test(error.message) ? 'E-mail ou senha incorretos.' : 'Não foi possível entrar. Verifique a configuração do Supabase.';
  }
});
$('#btn-sair').addEventListener('click', () => { fecharMenu(); sb.auth.signOut(); });

// setTimeout evita travar o cliente do Supabase ao fazer consultas dentro deste callback
sb.auth.onAuthStateChange((_evt, session) => setTimeout(() => entrar(session?.user), 0));

async function entrar(user) {
  if (!user) {
    usuario = null;
    if (canal) { sb.removeChannel(canal); canal = null; }
    $('#app').hidden = true; $('#login').hidden = false;
    document.body.classList.remove('is-admin');
    return;
  }
  if (usuario && usuario.uid === user.id) return; // já carregado (ex.: troca de aba)

  let { data, error } = await sb.from('perfis').select('nome,perfil,cor,foto').eq('id', user.id).maybeSingle();
  if (error) ({ data } = await sb.from('perfis').select('nome,perfil').eq('id', user.id).maybeSingle()); // banco ainda sem a coluna "cor"
  usuario = { uid: user.id, email: user.email, nome: data?.nome || user.email, perfil: data?.perfil || 'funcionario', cor: data?.cor || '#0B7FC0', foto: data?.foto || null };

  document.body.classList.toggle('is-admin', isAdmin());
  pintarUsuario();
  $('#login').hidden = true; $('#app').hidden = false;
  mostrar(isAdmin() ? 'produtos' : 'baixa');

  await carregar();
  canal = sb.channel('estoque')
    .on('postgres_changes', { event: '*', schema: 'public' }, () => {
      clearTimeout(timerRecarga); timerRecarga = setTimeout(carregar, 250);
    }).subscribe();
}

/* ============ 4. DADOS ============ */
async function carregar() {
  const [c, p, m] = await Promise.all([
    sb.from('categorias').select('*').order('nome'),
    sb.from('produtos').select('*').order('nome'),
    isAdmin() ? sb.from('movimentacoes').select('*').order('data', { ascending: false }).limit(100) : Promise.resolve({ data: [] })
  ]);
  if (c.error || p.error) { console.error(c.error || p.error); return toast('Erro ao carregar os dados.'); }
  categorias = c.data; produtos = p.data; movs = m.data || [];
  renderTudo(); renderHist();
}

/* ============ 5. NAVEGAÇÃO ============ */
function mostrar(view) {
  document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + view);
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.view === view));
  if (view === 'config') prepararConfig();
}
$('#nav').addEventListener('click', e => { const t = e.target.closest('.tab'); if (t) mostrar(t.dataset.view); });

/* ============ 6. RENDERIZAÇÃO ============ */
function renderTudo() { renderChips(); renderBaixa(); renderAdmin(); fillSelects(); }

function renderChips() {
  const todas = ['', ...categorias.map(c => c.nome)];
  $('#chips').innerHTML = todas.map(n =>
    `<button class="chip ${n === filtroCat ? 'on' : ''}" data-cat="${esc(n)}">${n ? esc(n) : 'Todas'}</button>`).join('');
}
$('#chips').addEventListener('click', e => {
  const c = e.target.closest('.chip'); if (!c) return;
  filtroCat = c.dataset.cat; renderChips(); renderBaixa();
});
$('#busca-baixa').addEventListener('input', renderBaixa);

function renderBaixa() {
  const q = $('#busca-baixa').value.toLowerCase();
  const lista = produtos.filter(p => (!filtroCat || p.categoria === filtroCat) && busca(p, q));
  $('#grid-baixa').innerHTML = lista.length ? lista.map(p => {
    const n = p.quantidade || 0;
    const cls = n === 0 ? 'zero' : n <= (p.minimo || 0) ? 'baixo' : '';
    return `<article class="card ${n === 0 ? 'vazio' : ''}">
      <div><span class="cat">${esc(p.categoria)}</span>${p.codigo ? `<span class="cod">${esc(p.codigo)}</span>` : ''}<h4>${esc(p.nome)}</h4>${p.local ? `<span class="loc">${esc(p.local)}</span>` : ''}</div>
      <div class="foot">
        <div class="qtd ${cls}">${n}<small>${n === 0 ? 'sem estoque' : 'em estoque'}</small></div>
        <button class="btn primary" data-saida="${p.id}" ${n === 0 ? 'disabled' : ''}>Retirar</button>
      </div></article>`;
  }).join('') : '<p class="vazio-msg">Nenhum produto encontrado.</p>';
}
$('#grid-baixa').addEventListener('click', e => {
  const b = e.target.closest('[data-saida]'); if (b) abrirMov(b.dataset.saida, 'saida');
});

function renderAdmin() {
  const q = $('#busca-admin').value.toLowerCase(), cat = $('#filtro-cat').value;
  const lista = produtos.filter(p => (!cat || p.categoria === cat) && busca(p, q));
  $('#tb-produtos').innerHTML = lista.length ? lista.map(p => {
    const n = p.quantidade || 0;
    const tag = n === 0 ? '<span class="tag zero">Sem estoque</span>' : n <= (p.minimo || 0) ? '<span class="tag baixo">Baixo</span>' : '';
    return `<tr><td class="cod">${esc(p.codigo || '—')}</td><td><strong>${esc(p.nome)}</strong></td><td><span class="tag">${esc(p.categoria)}</span></td>
      <td>${esc(p.local || '—')}</td><td class="num"><strong>${n}</strong>${tag}</td><td class="num">${p.minimo || 0}</td>
      <td class="acts"><button class="btn sm primary" data-entrada="${p.id}">Entrada</button>
      <button class="btn sm" data-edit="${p.id}">Editar</button>
      <button class="btn sm danger" data-del="${p.id}">Excluir</button></td></tr>`;
  }).join('') : '<tr><td colspan="7" class="vazio-msg">Nenhum produto cadastrado.</td></tr>';
}
$('#busca-admin').addEventListener('input', renderAdmin);
$('#filtro-cat').addEventListener('change', renderAdmin);
$('#tb-produtos').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.entrada) abrirMov(b.dataset.entrada, 'entrada');
  if (b.dataset.edit) abrirProduto(b.dataset.edit);
  if (b.dataset.del) {
    const p = produtos.find(x => x.id === b.dataset.del);
    if (!confirm(`Excluir "${p.nome}" do estoque?`)) return;
    const { error } = await sb.from('produtos').delete().eq('id', p.id);
    if (error) return toast('Não foi possível excluir.');
    toast('Produto excluído.'); carregar();
  }
});

function renderHist() {
  $('#tb-hist').innerHTML = movs.length ? movs.map(m => {
    const d = new Date(m.data).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    return `<tr><td>${d}</td><td><span class="tag ${m.tipo}">${m.tipo === 'saida' ? 'Saída' : 'Entrada'}</span></td>
      <td>${esc(m.produto)}</td><td class="num"><strong>${m.quantidade}</strong></td><td>${esc(m.usuario)}</td><td>${esc(m.obs || '—')}</td></tr>`;
  }).join('') : '<tr><td colspan="6" class="vazio-msg">Nenhuma movimentação ainda.</td></tr>';
}

function fillSelects() {
  const opts = categorias.map(c => `<option>${esc(c.nome)}</option>`).join('');
  const atual = $('#filtro-cat').value;
  $('#filtro-cat').innerHTML = '<option value="">Todas as categorias</option>' + opts;
  $('#filtro-cat').value = atual;
  const pc = $('#p-cat').value; $('#p-cat').innerHTML = opts; if (pc) $('#p-cat').value = pc;
}

/* ============ 7. MODAIS ============ */
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));

/* Produto (criar / editar) */
$('#btn-novo-prod').addEventListener('click', () => abrirProduto(null));
function abrirProduto(id) {
  editId = id; const p = produtos.find(x => x.id === id);
  $('#prod-titulo').textContent = p ? 'Editar produto' : 'Novo produto';
  $('#p-qtd-wrap').hidden = !!p;
  $('#p-cod').value = p?.codigo || ''; $('#p-nome').value = p?.nome || ''; $('#p-cat').value = p?.categoria || categorias[0]?.nome || '';
  $('#p-qtd').value = 0; $('#p-min').value = p?.minimo ?? 1; $('#p-local').value = p?.local || '';
  $('#dlg-prod').showModal();
}
$('#form-prod').addEventListener('submit', async e => {
  e.preventDefault();
  const dados = { codigo: $('#p-cod').value.trim() || null, nome: $('#p-nome').value.trim(), categoria: $('#p-cat').value, minimo: parseInt($('#p-min').value) || 0, local: $('#p-local').value.trim() };
  try {
    if (editId) {
      const { error } = await sb.from('produtos').update(dados).eq('id', editId);
      if (error) throw error;
    } else {
      const qtd = parseInt($('#p-qtd').value) || 0;
      const { data, error } = await sb.from('produtos').insert({ ...dados, quantidade: 0 }).select().single();
      if (error) throw error;
      if (qtd > 0) {
        const r = await sb.rpc('movimentar', { p_produto: data.id, p_tipo: 'entrada', p_qtd: qtd, p_obs: 'Estoque inicial' });
        if (r.error) throw r.error;
      }
    }
    $('#dlg-prod').close(); toast('Produto salvo.'); carregar();
  } catch (err) { console.error(err); toast(err.code === '23505' ? 'Já existe um produto com esse código.' : 'Não foi possível salvar.'); }
});

/* Categoria */
$('#btn-nova-cat').addEventListener('click', () => { $('#c-nome').value = ''; $('#dlg-cat').showModal(); });
$('#form-cat').addEventListener('submit', async e => {
  e.preventDefault();
  const nome = $('#c-nome').value.trim();
  if (categorias.some(c => c.nome.toLowerCase() === nome.toLowerCase())) return toast('Essa categoria já existe.');
  const { error } = await sb.from('categorias').insert({ nome });
  if (error) return toast('Não foi possível criar a categoria.');
  $('#dlg-cat').close(); toast('Categoria criada.'); carregar();
});

/* Entrada / Saída */
function abrirMov(id, tipo) {
  const p = produtos.find(x => x.id === id); movAtual = { id, tipo };
  $('#mov-titulo').textContent = tipo === 'saida' ? 'Retirar produto' : 'Lançar entrada';
  $('#mov-info').textContent = `${p.nome} · ${p.quantidade || 0} em estoque`;
  $('#m-obs-label').firstChild.textContent = tipo === 'saida' ? 'Número da OS' : 'Observação (ex.: nota fiscal)';
  $('#m-obs').placeholder = tipo === 'saida' ? 'Ex.: 1234' : 'Ex.: NF 5678';
  $('#m-qtd').value = 1; $('#m-qtd').max = tipo === 'saida' ? (p.quantidade || 1) : '';
  $('#m-obs').value = ''; $('#mov-erro').textContent = '';
  $('#mov-ok').textContent = tipo === 'saida' ? 'Confirmar retirada' : 'Confirmar entrada';
  $('#dlg-mov').showModal();
}
$('#form-mov').addEventListener('submit', async e => {
  e.preventDefault();
  const qtd = parseInt($('#m-qtd').value), { id, tipo } = movAtual;
  if (!qtd || qtd < 1) return;
  $('#mov-ok').disabled = true;
  const { error } = await sb.rpc('movimentar', { p_produto: id, p_tipo: tipo, p_qtd: qtd, p_obs: $('#m-obs').value.trim() || null });
  $('#mov-ok').disabled = false;
  if (error) { $('#mov-erro').textContent = error.message || 'Erro ao registrar.'; return; }
  $('#dlg-mov').close(); toast(tipo === 'saida' ? 'Retirada registrada.' : 'Entrada registrada.'); carregar();
});

/* ============ 8. IMPORTAÇÃO DE CSV ============ */
let itensImp = [];
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const num = v => Math.max(0, Math.floor(parseFloat(String(v ?? '').replace(',', '.')) || 0));
const COLS = {
  codigo: ['codigo', 'cod', 'sku', 'referencia', 'ref'],
  nome: ['nome', 'produto', 'descricao', 'item'],
  categoria: ['categoria', 'grupo', 'tipo'],
  quantidade: ['quantidade', 'qtd', 'qtde', 'estoque', 'saldo'],
  minimo: ['minimo', 'estoqueminimo', 'min'],
  local: ['local', 'localizacao', 'prateleira']
};

// lê CSV com separador ; ou , e aspas
function parseCSV(texto) {
  texto = texto.replace(/^\uFEFF/, '');
  const primeira = texto.split(/\r?\n/)[0] || '';
  const sep = primeira.split(';').length > primeira.split(',').length ? ';' : ',';
  const rows = []; let row = [], cel = '', asp = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (asp) {
      if (c === '"') { if (texto[i + 1] === '"') { cel += '"'; i++; } else asp = false; }
      else cel += c;
    } else if (c === '"') asp = true;
    else if (c === sep) { row.push(cel); cel = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      row.push(cel); cel = '';
      if (row.some(x => x.trim() !== '')) rows.push(row);
      row = [];
    } else cel += c;
  }
  row.push(cel);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows;
}

$('#btn-importar').addEventListener('click', () => {
  itensImp = []; $('#form-imp').reset();
  $('#i-prev').innerHTML = ''; $('#i-erro').textContent = ''; $('#i-ok').disabled = true;
  $('#dlg-imp').showModal();
});

$('#btn-modelo').addEventListener('click', () => {
  const csv = '\uFEFFcodigo;nome;categoria;quantidade;minimo;local\n' +
    'MEM-001;Memória DDR4 8GB;Memórias;10;2;Prateleira B2\n' +
    'TEC-001;Teclado ABNT2 USB;Teclados;5;1;Prateleira A1\n' +
    'CAB-001;Cabo HDMI 2m;Cabos;20;5;Gaveta 3\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'modelo-produtos.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('#i-file').addEventListener('change', async e => {
  const f = e.target.files[0];
  itensImp = []; $('#i-ok').disabled = true; $('#i-erro').textContent = ''; $('#i-prev').innerHTML = '';
  if (!f) return;

  // tenta UTF-8; se falhar (Excel antigo), usa Windows-1252
  const buf = await f.arrayBuffer(); let txt;
  try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { txt = new TextDecoder('windows-1252').decode(buf); }

  const rows = parseCSV(txt);
  if (rows.length < 2) { $('#i-erro').textContent = 'O arquivo está vazio ou não tem linhas de produtos.'; return; }
  const cab = rows[0].map(norm), idx = {};
  for (const k in COLS) idx[k] = cab.findIndex(h => COLS[k].includes(h));
  if (idx.nome < 0) { $('#i-erro').textContent = 'Não encontrei a coluna "nome" na primeira linha do arquivo.'; return; }

  const get = (r, k) => idx[k] >= 0 ? (r[idx[k]] || '').trim() : '';
  itensImp = rows.slice(1).map(r => ({
    codigo: get(r, 'codigo'),
    nome: get(r, 'nome'),
    categoria: get(r, 'categoria') || 'Outros',
    quantidade: num(get(r, 'quantidade')),
    minimo: get(r, 'minimo') === '' ? 1 : num(get(r, 'minimo')),
    local: get(r, 'local')
  })).filter(i => i.nome);
  if (!itensImp.length) { $('#i-erro').textContent = 'Nenhum produto com nome preenchido foi encontrado.'; return; }

  // pré-visualização
  const catsExistem = new Set(categorias.map(c => c.nome.toLowerCase()));
  const codigos = new Set(produtos.filter(p => p.codigo).map(p => p.codigo.toLowerCase()));
  const jaExistem = itensImp.filter(i => i.codigo && codigos.has(i.codigo.toLowerCase())).length;
  const porCat = {};
  itensImp.forEach(i => { porCat[i.categoria] = (porCat[i.categoria] || 0) + 1; });
  const tags = Object.entries(porCat).map(([n, q]) =>
    `<span class="tag ${catsExistem.has(n.toLowerCase()) ? '' : 'entrada'}">${esc(n)} · ${q}${catsExistem.has(n.toLowerCase()) ? '' : ' (nova)'}</span>`).join('');
  const linhas = itensImp.slice(0, 8).map(i =>
    `<tr><td class="cod">${esc(i.codigo || '—')}</td><td>${esc(i.nome)}</td><td>${esc(i.categoria)}</td><td class="num">${i.quantidade}</td></tr>`).join('');
  $('#i-prev').innerHTML = `
    <p class="imp-resumo"><strong>${itensImp.length}</strong> produtos lidos${jaExistem ? ` · <strong>${jaExistem}</strong> já existem pelo código` : ''}</p>
    <div class="imp-cats">${tags}</div>
    <div class="imp-tab"><table><thead><tr><th>Código</th><th>Produto</th><th>Categoria</th><th class="num">Qtd.</th></tr></thead><tbody>${linhas}</tbody></table>
    ${itensImp.length > 8 ? `<p class="imp-mais">+ ${itensImp.length - 8} linhas</p>` : ''}</div>`;
  $('#i-ok').disabled = false;
});

$('#form-imp').addEventListener('submit', async e => {
  e.preventDefault();
  if (!itensImp.length) return;
  $('#i-ok').disabled = true; $('#i-ok').textContent = 'Importando...'; $('#i-erro').textContent = '';
  const tot = { criados: 0, atualizados: 0, ignorados: 0 };
  try {
    for (let i = 0; i < itensImp.length; i += 500) {
      const { data, error } = await sb.rpc('importar_produtos', {
        p_itens: itensImp.slice(i, i + 500), p_somar: $('#i-dup').value === 'somar'
      });
      if (error) throw error;
      for (const k in tot) tot[k] += data[k] || 0;
    }
    $('#dlg-imp').close();
    toast(`Importação concluída: ${tot.criados} novos, ${tot.atualizados} atualizados, ${tot.ignorados} ignorados.`);
    carregar();
  } catch (err) {
    console.error(err);
    $('#i-erro').textContent = err.message || 'Erro ao importar.';
    $('#i-ok').disabled = false;
  }
  $('#i-ok').textContent = 'Importar';
});

/* ============ 9. CONFIGURAÇÕES (tema e perfil) ============ */
const CORES = ['#0B7FC0', '#2EC4EE', '#02416A', '#12936F', '#7C5CFC', '#E8A317', '#D6455D', '#475569'];
let corSel = CORES[0];
const iniciais = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

// ---- tema (claro / escuro / automático), salvo neste navegador
const mq = matchMedia('(prefers-color-scheme: dark)');
const temaSalvo = () => { try { return localStorage.getItem('rkg-tema') || 'auto'; } catch { return 'auto'; } };
function aplicarTema(t) {
  document.documentElement.dataset.theme = t === 'auto' ? (mq.matches ? 'dark' : 'light') : t;
  document.querySelectorAll('#seg-tema button').forEach(b => b.classList.toggle('on', b.dataset.tema === t));
}
mq.addEventListener('change', () => { if (temaSalvo() === 'auto') aplicarTema('auto'); });
$('#seg-tema').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  try { localStorage.setItem('rkg-tema', b.dataset.tema); } catch {}
  aplicarTema(b.dataset.tema);
});
aplicarTema(temaSalvo());

// ---- perfil do usuário
function pintarUsuario() {
  $('#user-nome').textContent = usuario.nome;
  $('#user-perfil').textContent = isAdmin() ? 'Administrador' : 'Funcionário';
  pintarAvatar($('#user-avatar'), usuario.nome, usuario.cor, usuario.foto);
}

function renderSwatches() {
  $('#swatches').innerHTML = CORES.map(c =>
    `<button type="button" class="sw ${c === corSel ? 'on' : ''}" style="background:${c}" data-cor="${c}" aria-label="Cor ${c}"></button>`).join('');
}
function prevPerfil() {
  const n = $('#cfg-nome').value.trim() || usuario.nome;
  $('#cfg-nome-prev').textContent = n;
  pintarAvatar($('#cfg-avatar'), n, corSel, usuario.foto);
  $('#btn-foto-rm').hidden = !usuario.foto;
}
function prepararConfig() {
  corSel = usuario.cor;
  $('#cfg-nome').value = usuario.nome; $('#cfg-email').textContent = usuario.email;
  $('#cfg-erro').textContent = ''; $('#senha-erro').textContent = ''; $('#form-senha').reset();
  aplicarTema(temaSalvo()); renderSwatches(); prevPerfil();
}
$('#swatches').addEventListener('click', e => {
  const b = e.target.closest('.sw'); if (!b) return;
  corSel = b.dataset.cor; renderSwatches(); prevPerfil();
});
$('#cfg-nome').addEventListener('input', prevPerfil);

$('#form-perfil').addEventListener('submit', async e => {
  e.preventDefault(); $('#cfg-erro').textContent = '';
  const nome = $('#cfg-nome').value.trim(); if (!nome) return;
  const { error } = await sb.rpc('atualizar_meu_perfil', { p_nome: nome, p_cor: corSel });
  if (error) { console.error(error); $('#cfg-erro').textContent = 'Não foi possível salvar. Rode o supabase.sql atualizado.'; return; }
  usuario.nome = nome; usuario.cor = corSel; pintarUsuario(); toast('Perfil atualizado.');
});

$('#form-senha').addEventListener('submit', async e => {
  e.preventDefault(); $('#senha-erro').textContent = '';
  const nova = $('#s-nova').value;
  if (nova !== $('#s-conf').value) { $('#senha-erro').textContent = 'As senhas não conferem.'; return; }
  const { error } = await sb.auth.updateUser({ password: nova });
  if (error) {
    $('#senha-erro').textContent = /different from the old/i.test(error.message) ? 'A nova senha deve ser diferente da atual.' : 'Não foi possível alterar a senha.';
    return;
  }
  $('#form-senha').reset(); toast('Senha atualizada.');
});

/* ============ 10. MENU DO USUÁRIO E LOGO ============ */
const menuUser = $('#user-menu'), btnUser = $('#user-btn');
function fecharMenu() { menuUser.hidden = true; btnUser.setAttribute('aria-expanded', 'false'); }
btnUser.addEventListener('click', e => {
  e.stopPropagation();
  const abrir = menuUser.hidden;
  menuUser.hidden = !abrir; btnUser.setAttribute('aria-expanded', String(abrir));
});
document.addEventListener('click', e => { if (!menuUser.contains(e.target)) fecharMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') fecharMenu(); });
$('#menu-config').addEventListener('click', () => { fecharMenu(); mostrar('config'); });

// clicar na logo atualiza a página
document.querySelectorAll('.top-logo, .login-logo').forEach(l => {
  l.title = 'Atualizar página';
  l.addEventListener('click', () => location.reload());
});

/* ============ 11. FOTO DE PERFIL ============ */
// mostra a foto; sem foto, mostra as iniciais sobre a cor escolhida
function pintarAvatar(el, nome, cor, foto) {
  el.style.backgroundColor = cor;
  el.style.backgroundImage = foto ? `url("${foto}")` : 'none';
  el.textContent = foto ? '' : iniciais(nome);
}

// recorta no centro (quadrado) e reduz para 320x320 JPEG, assim o arquivo fica leve
async function prepararFoto(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('LEITURA'); }
  const lado = Math.min(bmp.width, bmp.height);
  const cv = document.createElement('canvas'); cv.width = cv.height = 320;
  cv.getContext('2d').drawImage(bmp, (bmp.width - lado) / 2, (bmp.height - lado) / 2, lado, lado, 0, 0, 320, 320);
  return new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
}

$('#btn-foto').addEventListener('click', () => $('#cfg-foto').click());
$('#cfg-foto').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  $('#cfg-erro').textContent = '';
  if (f.size > 15 * 1024 * 1024) { $('#cfg-erro').textContent = 'Imagem muito grande (máximo 15 MB).'; return; }
  const btn = $('#btn-foto'); btn.disabled = true; btn.textContent = 'Enviando...';
  try {
    const blob = await prepararFoto(f);
    const caminho = `${usuario.uid}/avatar.jpg`;
    let r = await sb.storage.from('avatars').upload(caminho, blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '3600' });
    if (r.error) throw r.error;
    const url = sb.storage.from('avatars').getPublicUrl(caminho).data.publicUrl + '?v=' + Date.now();
    r = await sb.rpc('atualizar_minha_foto', { p_foto: url });
    if (r.error) throw r.error;
    usuario.foto = url; pintarUsuario(); prevPerfil(); toast('Foto atualizada.');
  } catch (err) {
    console.error(err);
    $('#cfg-erro').textContent = err.message === 'LEITURA'
      ? 'Não consegui ler essa imagem. Use JPG, PNG ou WebP.'
      : 'Não foi possível enviar a foto. Rode o supabase.sql atualizado.';
  }
  btn.disabled = false; btn.textContent = 'Alterar foto';
});

$('#btn-foto-rm').addEventListener('click', async () => {
  if (!usuario.foto) return;
  $('#cfg-erro').textContent = '';
  const r = await sb.rpc('atualizar_minha_foto', { p_foto: null });
  if (r.error) { $('#cfg-erro').textContent = 'Não foi possível remover a foto.'; return; }
  await sb.storage.from('avatars').remove([`${usuario.uid}/avatar.jpg`]);
  usuario.foto = null; pintarUsuario(); prevPerfil(); toast('Foto removida.');
});
