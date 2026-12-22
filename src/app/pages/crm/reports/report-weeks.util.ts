import type { LeadsReportWeekly } from '../../../core/services/crm-api.service';

export interface ReportWeek { from: Date; to: Date; count: number; }

const startOfDay = (isoDate: string): Date => new Date(`${isoDate.slice(0, 10)}T00:00:00`);

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function mondayOf(date: Date): Date {
  return addDays(date, -((date.getDay() + 6) % 7));
}

/**
 * The API returns only the weeks that have leads. Adds the empty ones between
 * the start of the period and today (or its earlier end), and cuts the first
 * and the last week to the days that belong to the period.
 */
export function fillWeeks(weeks: LeadsReportWeekly[], dateFrom?: string, dateTo?: string, today = new Date()): ReportWeek[] {
  if (!weeks.length) return [];
  const counts = new Map(weeks.map(week => [startOfDay(week.week_start).getTime(), week.count]));
  const periodStart = dateFrom ? startOfDay(dateFrom) : null;
  const periodEnd   = dateTo ? startOfDay(dateTo) : null;
  const lastWithLeads = startOfDay(weeks[weeks.length - 1].week_start);
  const lastDay  = periodEnd && periodEnd < today ? periodEnd : today;
  const lastWeek = new Date(Math.max(mondayOf(lastDay).setHours(0, 0, 0, 0), lastWithLeads.getTime()));

  const result: ReportWeek[] = [];
  for (let monday = mondayOf(periodStart ?? startOfDay(weeks[0].week_start)); monday <= lastWeek; monday = addDays(monday, 7)) {
    const sunday = addDays(monday, 6);
    result.push({
      from: periodStart && periodStart > monday ? periodStart : monday,
      to:   periodEnd && periodEnd < sunday ? periodEnd : sunday,
      count: counts.get(monday.getTime()) ?? 0,
    });
  }
  return result;
}
