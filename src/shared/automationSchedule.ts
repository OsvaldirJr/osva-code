import type { AutomationSchedule, AutomationTrigger } from './types'

/**
 * Agendamento das automatizações.
 *
 * Com horário (`time`), o gatilho roda no último horário marcado que já passou
 * e ainda não rodou: se o app estava fechado na hora, roda uma vez ao abrir.
 * Sem horário (gatilhos antigos), vale o intervalo desde a última execução.
 */

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export const SCHEDULE_OPTIONS: { schedule: AutomationSchedule; label: string; every: number }[] = [
  { schedule: 'hourly', label: 'A cada hora', every: HOUR },
  { schedule: 'daily', label: 'Todo dia', every: DAY },
  { schedule: 'weekdays', label: 'Dias úteis', every: DAY },
  { schedule: 'weekly', label: 'Toda semana', every: 7 * DAY },
  { schedule: 'monthly', label: 'Todo mês', every: 30 * DAY }
]

export const WEEKDAY_NAMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']

/** Horário padrão dos agendamentos novos. */
export const DEFAULT_SCHEDULE_TIME = '09:00'

/** "HH:MM" válido → [hora, minuto]; senão null. */
export function parseScheduleTime(value: string | undefined): [number, number] | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value?.trim() ?? '')
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour <= 23 && minute <= 59 ? [hour, minute] : null
}

/** O agendamento usa horário marcado (todos menos "A cada hora" e os gatilhos antigos). */
export function usesScheduleTime(trigger: Pick<AutomationTrigger, 'schedule' | 'time'>): boolean {
  return trigger.schedule !== 'hourly' && parseScheduleTime(trigger.time) !== null
}

function clampWeekday(value: number | undefined): number {
  return Number.isInteger(value) && value! >= 0 && value! <= 6 ? value! : 1
}

function clampMonthDay(value: number | undefined): number {
  return Number.isInteger(value) && value! >= 1 && value! <= 31 ? value! : 1
}

/** Data do mês com o dia pedido; nos meses mais curtos, o último dia. */
function monthSlot(year: number, month: number, day: number, hour: number, minute: number): Date {
  const last = new Date(year, month + 1, 0).getDate()
  return new Date(year, month, Math.min(day, last), hour, minute, 0, 0)
}

/** Último horário marcado igual ou anterior a `now` (hora local). Null se o gatilho não usa horário. */
export function lastScheduledSlot(trigger: AutomationTrigger, now: number): number | null {
  if (!usesScheduleTime(trigger)) return null
  const [hour, minute] = parseScheduleTime(trigger.time)!
  const current = new Date(now)

  if (trigger.schedule === 'monthly') {
    const day = clampMonthDay(trigger.monthDay)
    let slot = monthSlot(current.getFullYear(), current.getMonth(), day, hour, minute)
    if (slot.getTime() > now) slot = monthSlot(current.getFullYear(), current.getMonth() - 1, day, hour, minute)
    return slot.getTime()
  }

  const slot = new Date(now)
  slot.setHours(hour, minute, 0, 0)
  const fits = (date: Date): boolean => {
    if (date.getTime() > now) return false
    const weekday = date.getDay()
    if (trigger.schedule === 'weekdays') return weekday !== 0 && weekday !== 6
    if (trigger.schedule === 'weekly') return weekday === clampWeekday(trigger.weekday)
    return true // daily
  }
  // volta um dia por vez (setDate respeita a troca de horário de verão)
  for (let i = 0; i < 8 && !fits(slot); i++) slot.setDate(slot.getDate() - 1)
  return fits(slot) ? slot.getTime() : null
}

/** Próximo horário marcado depois de `now`, para mostrar na tela. Null se o gatilho não usa horário. */
export function nextScheduledSlot(trigger: AutomationTrigger, now: number): number | null {
  if (!usesScheduleTime(trigger)) return null
  // o próximo é o "último" visto do fim do período seguinte; procura o primeiro depois de agora
  const [hour, minute] = parseScheduleTime(trigger.time)!
  if (trigger.schedule === 'monthly') {
    const current = new Date(now)
    const day = clampMonthDay(trigger.monthDay)
    let slot = monthSlot(current.getFullYear(), current.getMonth(), day, hour, minute)
    if (slot.getTime() <= now) slot = monthSlot(current.getFullYear(), current.getMonth() + 1, day, hour, minute)
    return slot.getTime()
  }
  const slot = new Date(now)
  slot.setHours(hour, minute, 0, 0)
  for (let i = 0; i < 9; i++) {
    if (slot.getTime() > now && lastScheduledSlot(trigger, slot.getTime()) === slot.getTime()) return slot.getTime()
    slot.setDate(slot.getDate() + 1)
  }
  return null
}

/** O gatilho agendado já passou da vez. */
export function scheduleIsDue(trigger: AutomationTrigger, now: number): boolean {
  if (trigger.kind !== 'schedule' || !trigger.schedule) return false
  const anchor = trigger.lastFiredAt ?? trigger.createdAt ?? 0
  const slot = lastScheduledSlot(trigger, now)
  if (slot !== null) return anchor < slot

  // sem horário: o comportamento antigo, por intervalo
  if (trigger.schedule === 'weekdays') {
    const day = new Date(now).getDay()
    if (day === 0 || day === 6) return false
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    return anchor < start.getTime()
  }
  const every = SCHEDULE_OPTIONS.find((item) => item.schedule === trigger.schedule)?.every
  return !!every && now - anchor >= every
}

/** Texto do gatilho: "Todo dia às 09:00", "Toda semana, quarta às 14:30", "Todo mês, dia 5 às 08:00". */
export function scheduleLabel(trigger: AutomationTrigger): string {
  const base = SCHEDULE_OPTIONS.find((item) => item.schedule === trigger.schedule)?.label ?? trigger.label
  if (!usesScheduleTime(trigger)) return base
  const time = trigger.time!.trim().padStart(5, '0')
  if (trigger.schedule === 'weekly') return `${base}, ${WEEKDAY_NAMES[clampWeekday(trigger.weekday)]} às ${time}`
  if (trigger.schedule === 'monthly') return `${base}, dia ${clampMonthDay(trigger.monthDay)} às ${time}`
  return `${base} às ${time}`
}

/** Gatilho agendado novo, já com horário (e dia da semana/do mês de hoje). */
export function newScheduleTrigger(id: string, schedule: AutomationSchedule, now = Date.now()): AutomationTrigger {
  const today = new Date(now)
  const trigger: AutomationTrigger = {
    id,
    kind: 'schedule',
    schedule,
    label: '',
    createdAt: now,
    ...(schedule !== 'hourly' ? { time: DEFAULT_SCHEDULE_TIME } : {}),
    ...(schedule === 'weekly' ? { weekday: today.getDay() } : {}),
    ...(schedule === 'monthly' ? { monthDay: today.getDate() } : {})
  }
  return { ...trigger, label: scheduleLabel(trigger) }
}

/**
 * Troca horário/dia de um gatilho. A contagem recomeça agora: um horário que já
 * passou hoje fica para a próxima vez, em vez de disparar na hora.
 */
export function editScheduleTrigger(
  trigger: AutomationTrigger,
  change: Partial<Pick<AutomationTrigger, 'time' | 'weekday' | 'monthDay'>>,
  now = Date.now()
): AutomationTrigger {
  const next: AutomationTrigger = { ...trigger, ...change, createdAt: now }
  delete next.lastFiredAt
  return { ...next, label: scheduleLabel(next) }
}
