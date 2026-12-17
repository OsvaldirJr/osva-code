// @ts-check
// Ponto /team do relay: colegas de equipe se acham e trocam recados cifrados.
//
// - Cada app se apresenta com o código pessoal e a chave pública ({t:'hello'}).
// - 'watch' diz de quem o app quer saber: o relay avisa 'joined' quando um desses chega (ou
//   na hora, se já está online) e 'left' quando sai.
// - 'post' manda uma caixa nacl.box para um colega. O relay guarda a última de cada par
//   (remetente → destinatário) enquanto o remetente estiver conectado e entrega a quem chegar.
// - O relay não abre nada: não sabe em que projeto ninguém está nem vê convites.
//
// Sem sockets aqui (testável): server.js liga cada WebSocket a connect/message/close.

const MAX_CODE = 32
const MAX_PUB = 64
const MAX_WATCH = 64
const MAX_BOX = 16 * 1024
const MAX_NONCE = 64

/** @param {unknown} value @param {number} max */
function shortString(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

/**
 * @typedef {{ id: number, send: (msg: object) => void, code: string | null, pub: string | null, watching: Set<string> }} Conn
 */

export function createTeamHub() {
  let nextId = 1
  /** @type {Map<string, Conn>} código → conexão atual */
  const online = new Map()
  /** @type {Map<string, Map<string, { nonce: string, box: string }>>} remetente → (destinatário → recado) */
  const posts = new Map()

  /** @param {Conn} conn @param {object} msg */
  const send = (conn, msg) => {
    try {
      conn.send(msg)
    } catch {
      // conexão já fechando: o close limpa
    }
  }

  /** Avisa quem vigia `code`. @param {string} code @param {object} msg */
  const notifyWatchers = (code, msg) => {
    for (const other of online.values()) {
      if (other.code !== code && other.watching.has(code)) send(other, msg)
    }
  }

  /** @param {Conn} conn @param {Record<string, unknown>} msg */
  const hello = (conn, msg) => {
    if (conn.code) return
    if (msg.v !== 1 || !shortString(msg.code, MAX_CODE) || !shortString(msg.pub, MAX_PUB)) return
    const code = /** @type {string} */ (msg.code)
    const pub = /** @type {string} */ (msg.pub)
    const previous = online.get(code)
    if (previous) {
      send(previous, { t: 'replaced' })
      previous.code = null // o close da antiga não apaga os recados nem avisa saída
    }
    conn.code = code
    conn.pub = pub
    online.set(code, conn)
    // recados guardados para este código
    for (const [from, byTarget] of posts) {
      const note = byTarget.get(code)
      const sender = online.get(from)
      if (note && sender?.pub) send(conn, { t: 'post', from, pub: sender.pub, nonce: note.nonce, box: note.box })
    }
    if (!previous) notifyWatchers(code, { t: 'joined', code, pub })
  }

  /** @param {Conn} conn @param {Record<string, unknown>} msg */
  const watch = (conn, msg) => {
    if (!Array.isArray(msg.codes) || msg.codes.length > MAX_WATCH) return
    if (!msg.codes.every((code) => shortString(code, MAX_CODE))) return
    conn.watching = new Set(/** @type {string[]} */ (msg.codes))
    for (const code of conn.watching) {
      const other = online.get(code)
      if (other?.pub && other !== conn) send(conn, { t: 'joined', code, pub: other.pub })
    }
  }

  /** @param {Conn} conn @param {Record<string, unknown>} msg */
  const post = (conn, msg) => {
    if (!conn.code || !conn.pub) return
    if (!shortString(msg.to, MAX_CODE) || !shortString(msg.nonce, MAX_NONCE) || !shortString(msg.box, MAX_BOX)) return
    const to = /** @type {string} */ (msg.to)
    const note = { nonce: /** @type {string} */ (msg.nonce), box: /** @type {string} */ (msg.box) }
    let byTarget = posts.get(conn.code)
    if (!byTarget) {
      byTarget = new Map()
      posts.set(conn.code, byTarget)
    }
    if (!byTarget.has(to) && byTarget.size >= MAX_WATCH) return
    byTarget.set(to, note)
    const target = online.get(to)
    if (target) send(target, { t: 'post', from: conn.code, pub: conn.pub, nonce: note.nonce, box: note.box })
  }

  return {
    /** @param {(msg: object) => void} sendFn @returns {Conn} */
    connect(sendFn) {
      return { id: nextId++, send: sendFn, code: null, pub: null, watching: new Set() }
    },

    /** @param {Conn} conn @param {unknown} raw */
    message(conn, raw) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return
      const msg = /** @type {Record<string, unknown>} */ (raw)
      if (msg.t === 'hello') return hello(conn, msg)
      if (!conn.code) return
      if (msg.t === 'watch') return watch(conn, msg)
      if (msg.t === 'post') return post(conn, msg)
    },

    /** @param {Conn} conn */
    close(conn) {
      const code = conn.code
      conn.code = null
      if (!code || online.get(code) !== conn) return
      online.delete(code)
      posts.delete(code)
      notifyWatchers(code, { t: 'left', from: code })
    },

    /** Para o painel de saúde: quantos apps conectados. */
    size() {
      return online.size
    }
  }
}
