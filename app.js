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
$('#btn-sair').addEventListener('click', () => sb.auth.signOut());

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

  const { data } = await sb.from('perfis').select('nome,perfil').eq('id', user.id).maybeSingle();
  usuario = { uid: user.id, nome: data?.nome || user.email, perfil: data?.perfil || 'funcionario' };

  document.body.classList.toggle('is-admin', isAdmin());
  $('#user-nome').textContent = usuario.nome;
  $('#user-perfil').textContent = isAdmin() ? 'Administrador' : 'Funcionário';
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
  const lista = produtos.filter(p => (!filtroCat || p.categoria === filtroCat) && p.nome.toLowerCase().includes(q));
  $('#grid-baixa').innerHTML = lista.length ? lista.map(p => {
    const n = p.quantidade || 0;
    const cls = n === 0 ? 'zero' : n <= (p.minimo || 0) ? 'baixo' : '';
    return `<article class="card ${n === 0 ? 'vazio' : ''}">
      <div><span class="cat">${esc(p.categoria)}</span><h4>${esc(p.nome)}</h4>${p.local ? `<span class="loc">${esc(p.local)}</span>` : ''}</div>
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
  const lista = produtos.filter(p => (!cat || p.categoria === cat) && p.nome.toLowerCase().includes(q));
  $('#tb-produtos').innerHTML = lista.length ? lista.map(p => {
    const n = p.quantidade || 0;
    const tag = n === 0 ? '<span class="tag zero">Sem estoque</span>' : n <= (p.minimo || 0) ? '<span class="tag baixo">Baixo</span>' : '';
    return `<tr><td><strong>${esc(p.nome)}</strong></td><td><span class="tag">${esc(p.categoria)}</span></td>
      <td>${esc(p.local || '—')}</td><td class="num"><strong>${n}</strong>${tag}</td><td class="num">${p.minimo || 0}</td>
      <td class="acts"><button class="btn sm primary" data-entrada="${p.id}">Entrada</button>
      <button class="btn sm" data-edit="${p.id}">Editar</button>
      <button class="btn sm danger" data-del="${p.id}">Excluir</button></td></tr>`;
  }).join('') : '<tr><td colspan="6" class="vazio-msg">Nenhum produto cadastrado.</td></tr>';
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
  $('#p-nome').value = p?.nome || ''; $('#p-cat').value = p?.categoria || categorias[0]?.nome || '';
  $('#p-qtd').value = 0; $('#p-min').value = p?.minimo ?? 1; $('#p-local').value = p?.local || '';
  $('#dlg-prod').showModal();
}
$('#form-prod').addEventListener('submit', async e => {
  e.preventDefault();
  const dados = { nome: $('#p-nome').value.trim(), categoria: $('#p-cat').value, minimo: parseInt($('#p-min').value) || 0, local: $('#p-local').value.trim() };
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
  } catch (err) { console.error(err); toast('Não foi possível salvar.'); }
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
  $('#m-obs-label').firstChild.textContent = tipo === 'saida' ? 'Destino (cliente, OS ou setor)' : 'Observação (ex.: nota fiscal)';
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
