// Moderação: aprova, recusa e remove plugins. O token fica só nesta aba (sessionStorage).
'use strict'

const $ = (selector) => document.querySelector(selector)
const TOKEN_KEY = 'osvaplugins.admin'

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else node.setAttribute(key, value)
  }
  node.append(...children)
  return node
}

function commandLine(mcp) {
  return [mcp.command, ...(mcp.args || [])].map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' ')
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionStorage.getItem(TOKEN_KEY) || ''}`
    }
  })
  const data = await response.json().catch(() => ({}))
  if (response.status === 401) {
    logout()
    throw new Error(data.error || 'Token inválido.')
  }
  if (!response.ok) throw new Error(data.error || `Erro ${response.status}`)
  return data
}

/** Nome do plugin com a logo, quando há uma. */
function title(plugin) {
  const name = el('h3', { text: plugin.name })
  return plugin.logo ? [el('img', { class: 'plugin-logo', src: plugin.logo, alt: '' }), name] : [name]
}

function fields(plugin, extra = []) {
  const rows = [
    ['Id', plugin.id],
    ['Versão', plugin.version],
    ['Autor', plugin.author],
    ['Categoria', plugin.category],
    ...(plugin.homepage ? [['Projeto', plugin.homepage]] : []),
    ...extra
  ]
  return el(
    'dl',
    { class: 'fields' },
    rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v || '—' })])
  )
}

function pendingCard(sub) {
  const reason = el('input', { placeholder: 'Motivo da recusa (opcional)', maxlength: '300' })
  const decide = async (action, button) => {
    button.disabled = true
    try {
      await api(`/api/admin/submissions/${sub.sid}/${action}`, {
        method: 'POST',
        body: JSON.stringify(action === 'reject' ? { reason: reason.value } : {})
      })
      await load()
    } catch (err) {
      alert(err.message)
      button.disabled = false
    }
  }
  const approve = el('button', { type: 'button', class: 'btn small', text: 'Aprovar' })
  approve.addEventListener('click', () => decide('approve', approve))
  const reject = el('button', { type: 'button', class: 'btn danger small', text: 'Recusar' })
  reject.addEventListener('click', () => decide('reject', reject))

  const header = el('header', {}, [
    ...title(sub.plugin),
    el('span', { class: `tag ${sub.kind === 'update' ? 'warn' : ''}`, text: sub.kind === 'update' ? 'Nova versão' : 'Novo' })
  ])
  const cmd = el('code', { class: 'card-cmd', text: commandLine(sub.plugin.mcp) })
  const children = [
    header,
    el('p', { class: 'card-desc', text: sub.plugin.description }),
    fields(sub.plugin, [
      ['Recebido', new Date(sub.receivedAt).toLocaleString('pt-BR')],
      ['Contato', sub.contact || '']
    ]),
    el('p', { class: 'muted', text: 'Comando:' }),
    cmd
  ]
  if (!sub.knownCommand) {
    children.push(el('p', { class: 'error', text: `Atenção: "${sub.plugin.mcp.command}" não é um comando comum (npx, uvx, node, docker…).` }))
  }
  if (sub.current) {
    children.push(el('p', { class: 'muted', text: `Versão publicada hoje: v${sub.current.version} · ${commandLine(sub.current.mcp)}` }))
  }
  children.push(el('div', { class: 'card-actions' }, [approve, reason, reject]))
  return el('article', { class: 'card' }, children)
}

function publishedCard(plugin) {
  const remove = el('button', { type: 'button', class: 'btn danger small', text: 'Remover do catálogo' })
  remove.addEventListener('click', async () => {
    if (!confirm(`Remover "${plugin.name}" do catálogo? Quem já instalou continua com ele.`)) return
    remove.disabled = true
    try {
      await api(`/api/admin/plugins/${encodeURIComponent(plugin.id)}`, { method: 'DELETE' })
      await load()
    } catch (err) {
      alert(err.message)
      remove.disabled = false
    }
  })
  return el('article', { class: 'card' }, [
    el('header', {}, [...title(plugin), el('span', { class: 'tag', text: `v${plugin.version}` })]),
    fields(plugin, [
      ['Downloads', String(plugin.downloads || 0)],
      ['Contato', plugin.contact || '']
    ]),
    el('code', { class: 'card-cmd', text: commandLine(plugin.mcp) }),
    el('div', { class: 'card-actions' }, [remove])
  ])
}

function recentRow(sub) {
  const label = sub.status === 'approved' ? 'Aprovado' : 'Recusado'
  const when = sub.decidedAt ? new Date(sub.decidedAt).toLocaleString('pt-BR') : ''
  const reason = sub.reason ? ` · ${sub.reason}` : ''
  return el('p', { class: 'muted', text: `${label} · ${sub.plugin.name} v${sub.plugin.version} · ${when}${reason}` })
}

function fill(container, items, empty) {
  container.replaceChildren(...(items.length ? items : [el('p', { class: 'muted', text: empty })]))
}

async function load() {
  const data = await api('/api/admin/submissions')
  $('#pending-count').textContent = String(data.pending.length)
  fill($('#pending'), data.pending.map(pendingCard), 'Nada na fila. 👌')
  fill($('#published'), data.plugins.map(publishedCard), 'Nenhum plugin publicado.')
  fill($('#recent'), data.recent.map(recentRow), 'Sem decisões ainda.')
}

function showDashboard(on) {
  $('#login').hidden = on
  $('#dashboard').hidden = !on
  $('#logout').hidden = !on
}

function logout() {
  sessionStorage.removeItem(TOKEN_KEY)
  showDashboard(false)
}

$('#login').addEventListener('submit', async (event) => {
  event.preventDefault()
  const error = $('#login-error')
  error.hidden = true
  sessionStorage.setItem(TOKEN_KEY, $('#token').value)
  try {
    await load()
    $('#token').value = ''
    showDashboard(true)
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
  }
})
$('#logout').addEventListener('click', logout)

if (sessionStorage.getItem(TOKEN_KEY)) {
  load()
    .then(() => showDashboard(true))
    .catch(() => showDashboard(false))
}
