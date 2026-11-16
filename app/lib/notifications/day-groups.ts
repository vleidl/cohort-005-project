// ─── Grouping by day ───
// The Notifications page groups rows into Today / This week / Earlier by the
// person's own calendar day, so this runs in the browser with its local time,
// never on the server.

export type DayGroupLabel = "Today" | "This week" | "Earlier";

export type DayGroup<T> = { label: DayGroupLabel; items: T[] };

/** How many calendar days, today included, count as "This week" or later. */
const DAYS_IN_WEEK = 7;

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Groups items (already in display order) by how many local calendar days ago
 * they were created: today, within the six days before, or before that. Empty
 * groups are left out; each group keeps the order it was given.
 */
export function groupByDay<T extends { createdAt: string }>(
  items: T[],
  now: Date
): DayGroup<T>[] {
  const today = startOfLocalDay(now);
  const weekStart = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - (DAYS_IN_WEEK - 1)
  );

  const todayItems: T[] = [];
  const weekItems: T[] = [];
  const earlierItems: T[] = [];

  for (const item of items) {
    const created = new Date(item.createdAt);
    if (created >= today) todayItems.push(item);
    else if (created >= weekStart) weekItems.push(item);
    else earlierItems.push(item);
  }

  const groups: DayGroup<T>[] = [
    { label: "Today", items: todayItems },
    { label: "This week", items: weekItems },
    { label: "Earlier", items: earlierItems },
  ];
  return groups.filter((group) => group.items.length > 0);
}
