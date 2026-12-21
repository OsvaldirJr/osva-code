// Página pública do site de plugins. Todo dado vindo do servidor entra por textContent
// (nunca innerHTML), porque os textos são escritos por quem envia o plugin.
'use strict'

const $ = (selector) => document.querySelector(selector)

const state = { plugins: [], categories: [], query: '', category: '' }

function quoteArg(arg) {
  return /[\s"']/.test(arg) ? JSON.stringify(arg) : arg
}

/** Link que abre o OsvaCode e pede a instalação (o app baixa o manifesto deste endereço). */
function installLink(manifestPath) {
  const manifestUrl = new URL(manifestPath, window.location.origin).toString()
  return `osvacode://plugin/install?manifest=${encodeURIComponent(manifestUrl)}`
}

function commandLine(mcp) {
  return [mcp.command, ...(mcp.args || [])].map(quoteArg).join(' ')
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text)
    const old = button.textContent
    button.textContent = 'Copiado!'
    setTimeout(() => (button.textContent = old), 1400)
  } catch {
    window.prompt('Copie o texto:', text)
  }
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('[data-copy-target]') : null
  if (!target) return
  const source = document.getElementById(target.getAttribute('data-copy-target'))
  if (source) void copyText(source.textContent || '', target)
})

// ------------------------------------------------------------ catálogo

function renderCategories() {
  const box = $('#categories')
  box.replaceChildren()
  for (const name of ['', ...state.categories]) {
    const chip = document.createElement('button')
    chip.type = 'button'
    chip.className = `chip${state.category === name ? ' on' : ''}`
    chip.textContent = name || 'Todas'
    chip.addEventListener('click', () => {
      state.category = name
      renderCategories()
      renderGrid()
    })
    box.append(chip)
  }
}

function renderGrid() {
  const query = state.query.toLowerCase()
  const list = state.plugins.filter((p) => {
    if (state.category && p.category !== state.category) return false
    if (!query) return true
    return [p.name, p.description, p.author, p.id].some((v) => (v || '').toLowerCase().includes(query))
  })

  const status = $('#catalog-status')
  if (state.plugins.length === 0) {
    status.textContent = 'Nenhum plugin publicado ainda. Que tal ser o primeiro?'
  } else if (list.length === 0) {
    status.textContent = 'Nenhum plugin encontrado com esse filtro.'
  } else {
    status.textContent = `${list.length} plugin${list.length === 1 ? '' : 's'}`
  }

  const template = $('#card-template')
  const grid = $('#grid')
  grid.replaceChildren(
    ...list.map((plugin) => {
      const card = template.content.firstElementChild.cloneNode(true)
      const logo = card.querySelector('.card-logo')
      if (plugin.logo) logo.src = plugin.logo
      else logo.remove()
      card.querySelector('.card-name').textContent = plugin.name
      card.querySelector('.card-category').textContent = plugin.category || 'Outros'
      const downloads = plugin.downloads ? ` · ${plugin.downloads} download${plugin.downloads === 1 ? '' : 's'}` : ''
      card.querySelector('.card-meta').textContent = `v${plugin.version} · por ${plugin.author || 'anônimo'}${downloads}`
      card.querySelector('.card-desc').textContent = plugin.description
      const cmd = commandLine(plugin.mcp)
      card.querySelector('.card-cmd').textContent = cmd
      const manifestPath = `/plugins/${encodeURIComponent(plugin.id)}.json`
      card.querySelector('.card-download').href = manifestPath
      const install = card.querySelector('.card-install')
      install.href = installLink(manifestPath)
      // Não dá para saber se o app abriu; depois do clique mostra a dica para quem não tem o app.
      install.addEventListener('click', () => {
        setTimeout(() => (card.querySelector('.card-hint').hidden = false), 1500)
      })
      card.querySelector('.card-copy').addEventListener('click', (e) => copyText(cmd, e.currentTarget))
      const home = card.querySelector('.card-home')
      if (plugin.homepage) home.href = plugin.homepage
      else home.remove()
      return card
    })
  )
}

async function loadCatalog() {
  try {
    const response = await fetch('/api/catalog', { headers: { Accept: 'application/json' } })
    if (!response.ok) throw new Error(`status ${response.status}`)
    const data = await response.json()
    state.plugins = Array.isArray(data.plugins) ? data.plugins : []
    state.categories = Array.isArray(data.categories) ? data.categories : []
    renderCategories()
    renderGrid()
    fillCategorySelect()
  } catch (err) {
    $('#catalog-status').textContent = `Não consegui carregar o catálogo (${err.message}). Recarregue a página.`
  }
}

// ------------------------------------------------------------ envio

function fillCategorySelect() {
  const select = $('#category-select')
  if (select.options.length) return
  const placeholder = new Option('Escolha…', '')
  placeholder.disabled = true
  placeholder.selected = true
  select.append(placeholder, ...state.categories.map((c) => new Option(c, c)))
}

const LOGO_SIZE = 128
const MAX_SVG = 32 * 1024
let logoData = ''

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Não consegui ler esse arquivo.'))
    reader.readAsDataURL(file)
  })
}

/** SVG vai como está; as outras imagens viram um quadrado de 128 px, para caber no limite. */
async function prepareLogo(file) {
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw new Error('A logo deve ser PNG, JPG, WebP ou SVG.')
  const isSvg = file.type === 'image/svg+xml'
  if (isSvg && file.size > MAX_SVG) throw new Error('O SVG da logo deve ter no máximo 32 KB.')
  const image = new Image()
  image.src = await readDataUrl(file)
  await image.decode().catch(() => {
    throw new Error('Essa imagem da logo está corrompida ou não é suportada.')
  })
  if (isSvg) return image.src
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = LOGO_SIZE
  const scale = Math.min(LOGO_SIZE / image.naturalWidth, LOGO_SIZE / image.naturalHeight)
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, (LOGO_SIZE - width) / 2, (LOGO_SIZE - height) / 2, width, height)
  const png = canvas.toDataURL('image/png')
  // Foto ou imagem muito detalhada: o WebP fica bem menor.
  return png.length > 40_000 ? canvas.toDataURL('image/webp', 0.85) : png
}

function setLogo(data) {
  logoData = data
  const preview = $('#logo-preview')
  if (data) preview.src = data
  else {
    preview.removeAttribute('src')
    $('#logo-input').value = ''
  }
  preview.hidden = !data
  $('#logo-remove').hidden = !data
}

function setupLogo() {
  $('#logo-input').addEventListener('change', async (event) => {
    const file = event.target.files[0]
    const error = $('#form-error')
    error.hidden = true
    if (!file) return setLogo('')
    try {
      setLogo(await prepareLogo(file))
    } catch (err) {
      setLogo('')
      error.textContent = err.message
      error.hidden = false
    }
  })
  $('#logo-remove').addEventListener('click', () => setLogo(''))
}

function readForm(form) {
  const data = new FormData(form)
  const value = (name) => String(data.get(name) || '').trim()
  return {
    id: value('id').toLowerCase(),
    name: value('name'),
    description: value('description'),
    version: value('version'),
    author: value('author'),
    category: value('category'),
    homepage: value('homepage'),
    logo: logoData,
    contact: value('contact'),
    editKey: value('editKey'),
    mcp: {
      command: value('command'),
      args: value('args').split(/\r?\n/).map((a) => a.trim()).filter(Boolean)
    }
  }
}

function slugify(text) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

function setupForm() {
  const form = $('#submit-form')
  const idInput = form.elements.namedItem('id')
  let idTouched = false
  idInput.addEventListener('input', () => (idTouched = true))
  form.elements.namedItem('name').addEventListener('input', (e) => {
    if (!idTouched) idInput.value = slugify(e.target.value)
  })

  const updatePreview = () => {
    const { mcp } = readForm(form)
    $('#command-preview').textContent = commandLine(mcp) || '—'
  }
  form.elements.namedItem('command').addEventListener('input', updatePreview)
  form.elements.namedItem('args').addEventListener('input', updatePreview)

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const error = $('#form-error')
    error.hidden = true
    if (!form.reportValidity()) return
    const button = form.querySelector('button[type="submit"]')
    button.disabled = true
    button.textContent = 'Enviando…'
    try {
      const response = await fetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(readForm(form))
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || `Erro ${response.status}`)
      form.hidden = true
      $('#submit-result').hidden = false
      $('#edit-key-box').hidden = !data.editKey
      $('#edit-key').textContent = data.editKey || ''
    } catch (err) {
      error.textContent = err.message
      error.hidden = false
    } finally {
      button.disabled = false
      button.textContent = 'Enviar para revisão'
    }
  })

  $('#submit-again').addEventListener('click', () => {
    form.reset()
    setLogo('')
    idTouched = false
    updatePreview()
    $('#edit-key').textContent = ''
    $('#submit-result').hidden = true
    form.hidden = false
  })
}

// ------------------------------------------------------------ início

$('#server-url').textContent = window.location.origin
$('#search').addEventListener('input', (e) => {
  state.query = e.target.value.trim()
  renderGrid()
})
setupForm()
setupLogo()
void loadCatalog()
