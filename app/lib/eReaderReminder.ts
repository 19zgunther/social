import { prisma } from "@/app/lib/prisma";
import {
  easternCalendarDayDiff,
  easternDateString,
  easternHour,
  easternWeekday,
} from "@/app/lib/easternDate";
import { sendPushToUsers } from "@/app/lib/push_notifications";

/** Reminder target hours in America/New_York: 2 PM on Sat/Sun, 9 PM on Mon–Fri. */
export const E_READER_WEEKEND_REMINDER_HOUR_ET = 14;
export const E_READER_WEEKDAY_REMINDER_HOUR_ET = 21;

export type EReaderReminderBookRow = {
  id: string;
  user_id: string;
  title: string;
  current_page: number;
  total_pages: number | null;
  last_opened_at: Date;
  last_read_at: Date | null;
  last_reminded_at: Date | null;
};

export type EReaderDailyReminderResult = {
  ran: boolean;
  reason?: string;
  today: string;
  hour_et: number;
  target_hour_et: number;
  is_weekend: boolean;
  candidates: number;
  notified: number;
};

export function getEReaderReminderSchedule(now: Date): {
  todayEt: string;
  hourEt: number;
  isWeekend: boolean;
  targetHourEt: number;
  isTargetHour: boolean;
} {
  const todayEt = easternDateString(now);
  const hourEt = easternHour(now);
  const weekdayEt = easternWeekday(now);
  const isWeekend = weekdayEt === 0 || weekdayEt === 6;
  const targetHourEt = isWeekend
    ? E_READER_WEEKEND_REMINDER_HOUR_ET
    : E_READER_WEEKDAY_REMINDER_HOUR_ET;

  return {
    todayEt,
    hourEt,
    isWeekend,
    targetHourEt,
    isTargetHour: hourEt === targetHourEt,
  };
}

export function selectUserReminderCandidate(
  books: EReaderReminderBookRow[],
  todayEt: string,
): { book: EReaderReminderBookRow; daysSinceLastRead: number | null } | null {
  if (books.length === 0) {
    return null;
  }

  let latestReadAt: Date | null = null;
  for (const book of books) {
    if (book.last_read_at) {
      if (easternDateString(book.last_read_at) === todayEt) {
        return null;
      }
      if (!latestReadAt || book.last_read_at > latestReadAt) {
        latestReadAt = book.last_read_at;
      }
    }
    if (book.last_reminded_at && easternDateString(book.last_reminded_at) === todayEt) {
      return null;
    }
  }

  const unfinished = books.filter(
    (book) => book.total_pages === null || book.current_page < book.total_pages,
  );
  const pool = unfinished.length > 0 ? unfinished : books;
  const chosen = [...pool].sort((a, b) => {
    const aTime = (a.last_read_at ?? a.last_opened_at).getTime();
    const bTime = (b.last_read_at ?? b.last_opened_at).getTime();
    return bTime - aTime;
  })[0];

  const daysSinceLastRead = latestReadAt
    ? easternCalendarDayDiff(easternDateString(latestReadAt), todayEt)
    : null;

  return { book: chosen, daysSinceLastRead };
}

export function formatEReaderReminderBody(input: {
  title: string;
  currentPage: number;
  daysSinceLastRead: number | null;
}): string {
  const cleanTitle = input.title.trim() || "your book";
  if (input.daysSinceLastRead !== null && input.daysSinceLastRead >= 2) {
    return `It's been ${input.daysSinceLastRead} days — read a page of "${cleanTitle}" (Page ${input.currentPage}).`;
  }
  return `Read a page of "${cleanTitle}" today (Page ${input.currentPage}).`;
}

/**
 * Hourly-safe E-Reader daily reminder.
 * Sends once per day per user with books who hasn't read a page yet today:
 * - Saturdays & Sundays at 2 PM America/New_York
 * - Weekdays (Mon–Fri) at 9 PM America/New_York
 */
export async function runEReaderDailyReminder(
  now: Date = new Date(),
): Promise<EReaderDailyReminderResult> {
  const schedule = getEReaderReminderSchedule(now);
  if (!schedule.isTargetHour) {
    return {
      ran: false,
      reason: "outside_reminder_hour",
      today: schedule.todayEt,
      hour_et: schedule.hourEt,
      target_hour_et: schedule.targetHourEt,
      is_weekend: schedule.isWeekend,
      candidates: 0,
      notified: 0,
    };
  }

  const allBooks = await prisma.e_reader_books.findMany({
    select: {
      id: true,
      user_id: true,
      title: true,
      current_page: true,
      total_pages: true,
      last_opened_at: true,
      last_read_at: true,
      last_reminded_at: true,
    },
  });

  if (allBooks.length === 0) {
    return {
      ran: true,
      today: schedule.todayEt,
      hour_et: schedule.hourEt,
      target_hour_et: schedule.targetHourEt,
      is_weekend: schedule.isWeekend,
      candidates: 0,
      notified: 0,
    };
  }

  const booksByUser = new Map<string, EReaderReminderBookRow[]>();
  for (const book of allBooks) {
    const existing = booksByUser.get(book.user_id);
    if (existing) {
      existing.push(book);
    } else {
      booksByUser.set(book.user_id, [book]);
    }
  }

  const dueUsers: Array<{
    userId: string;
    book: EReaderReminderBookRow;
    daysSinceLastRead: number | null;
  }> = [];

  for (const [userId, userBooks] of booksByUser) {
    const candidate = selectUserReminderCandidate(userBooks, schedule.todayEt);
    if (candidate) {
      dueUsers.push({
        userId,
        book: candidate.book,
        daysSinceLastRead: candidate.daysSinceLastRead,
      });
    }
  }

  if (dueUsers.length === 0) {
    return {
      ran: true,
      today: schedule.todayEt,
      hour_et: schedule.hourEt,
      target_hour_et: schedule.targetHourEt,
      is_weekend: schedule.isWeekend,
      candidates: 0,
      notified: 0,
    };
  }

  const activePushRows = await prisma.push_subscriptions.findMany({
    where: {
      user_id: { in: dueUsers.map((entry) => entry.userId) },
      is_active: true,
    },
    select: { user_id: true },
    distinct: ["user_id"],
  });
  const activePushUserIds = new Set(activePushRows.map((row) => row.user_id));

  let notified = 0;
  for (const entry of dueUsers) {
    if (!activePushUserIds.has(entry.userId)) {
      continue;
    }

    const body = formatEReaderReminderBody({
      title: entry.book.title,
      currentPage: entry.book.current_page,
      daysSinceLastRead: entry.daysSinceLastRead,
    });

    try {
      await sendPushToUsers({
        recipientUserIds: [entry.userId],
        payload: {
          title: "Time to read",
          body,
          url: "/?tab=e_reader",
        },
      });
      await prisma.e_reader_books.updateMany({
        where: { user_id: entry.userId },
        data: { last_reminded_at: now },
      });
      notified += 1;
    } catch (error) {
      console.error("e_reader_daily_reminder_push_failed", entry.userId, error);
    }
  }

  return {
    ran: true,
    today: schedule.todayEt,
    hour_et: schedule.hourEt,
    target_hour_et: schedule.targetHourEt,
    is_weekend: schedule.isWeekend,
    candidates: dueUsers.length,
    notified,
  };
}
