import { api } from '../../api/client'
import type { LeftToPaint, PaintingDay } from '../../domain/types'
import { freeSlotsLastDay, freeSlotsView, type FreeSlotsView } from '../../lib/freeSlots'

/** What the Free slots screen and the Agenda button read: everything still to paint and each day's capacity. */
export type FreeSlotsData = { list: LeftToPaint; days: PaintingDay[] }

/** Each day's capacity from today to the last day shown, for a list already read. */
export async function readPaintingDaysFor(list: LeftToPaint): Promise<FreeSlotsData> {
  const days = await api.paintingDays.list(list.today, freeSlotsLastDay(list.today, list.postCutoff))
  return { list, days }
}

export async function readFreeSlotsData(): Promise<FreeSlotsData> {
  return readPaintingDaysFor(await api.agenda.leftToPaint())
}

/** The clock hour on the list's day: before it 0, after it the day is over. */
export function hourOnListDay(clock: { date: string; hour: number }, listToday: string): number {
  if (clock.date === listToday) return clock.hour
  return clock.date > listToday ? 24 : 0
}

export function buildFreeSlots(data: FreeSlotsData, agendaDates: ReadonlySet<string>, clock: { date: string; hour: number }): FreeSlotsView {
  return freeSlotsView({
    today: data.list.today, nowHour: hourOnListDay(clock, data.list.today), days: data.days, agendaDates,
    rows: data.list.rows, postCutoff: data.list.postCutoff,
  })
}
