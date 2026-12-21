// @ts-check
// Ponto /watch do relay: sessão compartilhada só leitura entre colegas de equipe.
//
// - Quem compartilha abre uma sala ({t:'open', room}); o id da sala só vai, cifrado, no aviso
//   de presença para os colegas escolhidos.
// - O espectador entra ({t:'join', room, code}); o relay avisa o host ({t:'viewer', vid, code}).
// - O host manda um quadro cifrado para cada espectador ({t:'to', vid, nonce, box}), que chega
//   como {t:'frame', nonce, box}; {t:'kick', vid} derruba o espectador.
// - O espectador só pode mandar recados pequenos ao host ({t:'up', nonce, box} ≤ 1 KB).
// - O relay não abre nada: a cifra é nacl.box entre as chaves guardadas dos dois colegas.
//
// Sem sockets aqui (testável): server.js liga cada WebSocket a connect/message/close.

const MAX_ROOM = 64
const MAX_CODE = 32
const MAX_NONCE = 64
const MAX_BOX = 256 * 1024
const MAX_UP_BOX = 1024
const MAX_VIEWERS = 8
const MAX_ROOMS_PER_IP = 5
const HOST_PER_SECOND = 40
const VIEWER_PER_SECOND = 5
/** Espectador com mais que isto na fila de envio não está acompanhando: sai. */
const MAX_BUFFERED = 1024 * 1024

/** Códigos de fechamento (o app mostra uma mensagem para cada um). */
export const WATCH_CLOSE = {
  notFound: 4404,
  taken: 4409,
  kicked: 4403,
  hostGone: 4410,
  limit: 4429,
  slow: 4408
}

/** @param {unknown} value @param {number} max */
function shortString(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

/** @param {unknown} value */
function roomId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value) && value.length <= MAX_ROOM
}

/**
 * @typedef {{ send: (msg: object) => void, close: (code: number, reason: string) => void, ip: string, buffered?: () => number }} ConnOptions
 * @typedef {{ id: number, opts: ConnOptions, role: 'host' | 'viewer' | null, room: Room | null, vid: number, code: string, times: number[], closed: boolean }} Conn
 * @typedef {{ id: string, host: Conn, ip: string, viewers: Map<number, Conn>, nextVid: number }} Room
 */

/** @param {{ now?: () => number }} [options] */
export function createWatchHub(options = {}) {
  const now = options.now ?? (() => Date.now())
  let nextId = 1
  /** @type {Map<string, Room>} */
  const rooms = new Map()
  /** @type {Map<string, number>} */
  const roomsPerIp = new Map()

  /** @param {Conn} conn @param {object} msg */
  const send = (conn, msg) => {
    try {
      conn.opts.send(msg)
    } catch {
      // conexão fechando: o close limpa
    }
  }

  /** @param {Conn} conn @param {number} code @param {string} reason */
  const shut = (conn, code, reason) => {
    if (conn.closed) return
    try {
      conn.opts.close(code, reason)
    } catch {
      // já fechada
    }
    leave(conn)
  }

  /** Mais quadros por segundo do que o papel permite? @param {Conn} conn */
  const overRate = (conn) => {
    const at = now()
    conn.times = conn.times.filter((time) => at - time < 1000)
    conn.times.push(at)
    return conn.times.length > (conn.role === 'host' ? HOST_PER_SECOND : VIEWER_PER_SECOND)
  }

  /** Tira a conexão da sala (uma vez só). @param {Conn} conn */
  const leave = (conn) => {
    if (conn.closed) return
    conn.closed = true
    const room = conn.room
    conn.room = null
    if (!room) return
    if (conn.role === 'viewer') {
      if (room.viewers.delete(conn.vid)) send(room.host, { t: 'gone', vid: conn.vid })
      return
    }
    // host saiu: a sala acaba
    rooms.delete(room.id)
    const count = (roomsPerIp.get(room.ip) ?? 1) - 1
    if (count > 0) roomsPerIp.set(room.ip, count)
    else roomsPerIp.delete(room.ip)
    for (const viewer of [...room.viewers.values()]) shut(viewer, WATCH_CLOSE.hostGone, 'a sessão terminou')
    room.viewers.clear()
  }

  /** @param {Conn} conn @param {Record<string, unknown>} msg */
  const open = (conn, msg) => {
    if (msg.v !== 1 || !roomId(msg.room)) return
    const id = /** @type {string} */ (msg.room)
    if (rooms.has(id)) return shut(conn, WATCH_CLOSE.taken, 'sala ocupada')
    if ((roomsPerIp.get(conn.opts.ip) ?? 0) >= MAX_ROOMS_PER_IP) return shut(conn, WATCH_CLOSE.limit, 'salas demais')
    const room = { id, host: conn, ip: conn.opts.ip, viewers: new Map(), nextVid: 1 }
    rooms.set(id, room)
    roomsPerIp.set(conn.opts.ip, (roomsPerIp.get(conn.opts.ip) ?? 0) + 1)
    conn.role = 'host'
    conn.room = room
  }

  /** @param {Conn} conn @param {Record<string, unknown>} msg */
  const join = (conn, msg) => {
    if (msg.v !== 1 || !roomId(msg.room) || !shortString(msg.code, MAX_CODE)) return
    const room = rooms.get(/** @type {string} */ (msg.room))
    if (!room) return shut(conn, WATCH_CLOSE.notFound, 'sessão não encontrada')
    if (room.viewers.size >= MAX_VIEWERS) return shut(conn, WATCH_CLOSE.limit, 'espectadores demais')
    conn.role = 'viewer'
    conn.room = room
    conn.vid = room.nextVid++
    conn.code = /** @type {string} */ (msg.code)
    room.viewers.set(conn.vid, conn)
    send(room.host, { t: 'viewer', vid: conn.vid, code: conn.code })
  }

  /** @param {Conn} host @param {Record<string, unknown>} msg */
  const fromHost = (host, msg) => {
    const room = host.room
    if (!room) return
    const target = typeof msg.vid === 'number' ? room.viewers.get(msg.vid) : undefined
    if (msg.t === 'kick') {
      if (target) shut(target, WATCH_CLOSE.kicked, 'acesso revogado')
      return
    }
    if (msg.t !== 'to' || !target) return
    if (!shortString(msg.nonce, MAX_NONCE) || !shortString(msg.box, MAX_BOX)) return
    if ((target.opts.buffered?.() ?? 0) > MAX_BUFFERED) return shut(target, WATCH_CLOSE.slow, 'conexão lenta demais')
    send(target, { t: 'frame', nonce: msg.nonce, box: msg.box })
  }

  /** @param {Conn} viewer @param {Record<string, unknown>} msg */
  const fromViewer = (viewer, msg) => {
    const room = viewer.room
    if (!room || msg.t !== 'up') return
    if (!shortString(msg.nonce, MAX_NONCE) || !shortString(msg.box, MAX_UP_BOX)) return
    send(room.host, { t: 'up', vid: viewer.vid, nonce: msg.nonce, box: msg.box })
  }

  return {
    /** @param {ConnOptions} opts @returns {Conn} */
    connect(opts) {
      return { id: nextId++, opts, role: null, room: null, vid: 0, code: '', times: [], closed: false }
    },

    /** @param {Conn} conn @param {unknown} raw */
    message(conn, raw) {
      if (conn.closed || typeof raw !== 'object' || raw === null || Array.isArray(raw)) return
      const msg = /** @type {Record<string, unknown>} */ (raw)
      if (conn.role === null) {
        if (msg.t === 'open') return open(conn, msg)
        if (msg.t === 'join') return join(conn, msg)
        return
      }
      if (overRate(conn)) return shut(conn, WATCH_CLOSE.limit, 'quadros demais')
      if (conn.role === 'host') return fromHost(conn, msg)
      return fromViewer(conn, msg)
    },

    /** @param {Conn} conn */
    close(conn) {
      leave(conn)
    },

    /** Para o painel de saúde: salas abertas. */
    rooms() {
      return rooms.size
    },

    /** Para o painel de saúde: espectadores conectados. */
    viewers() {
      let total = 0
      for (const room of rooms.values()) total += room.viewers.size
      return total
    }
  }
}
