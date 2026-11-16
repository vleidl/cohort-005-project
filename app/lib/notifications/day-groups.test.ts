import { describe, it, expect } from "vitest";
import { groupByDay } from "./day-groups";

// Dates are built in local time, as the person's browser sees them.
// 6 October 2026 is a Tuesday.
const NOW = new Date(2026, 9, 6, 9, 30);

function at(month: number, day: number, hour: number, minute = 0) {
  return { createdAt: new Date(2026, month, day, hour, minute).toISOString() };
}

describe("grouping Notifications by day", () => {
  it("splits into Today, This week and Earlier by local calendar day", () => {
    const groups = groupByDay(
      [
        at(9, 6, 8), // earlier today
        at(9, 6, 0), // just after local midnight
        at(9, 5, 23), // yesterday evening, under 24 hours ago
        at(8, 30, 0), // six days before today
        at(8, 29, 23, 59), // seven days before today
      ],
      NOW
    );

    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ["Today", 2],
      ["This week", 2],
      ["Earlier", 1],
    ]);
  });

  it("leaves out empty groups and keeps the order it was given", () => {
    const first = at(9, 6, 9);
    const second = at(9, 6, 7);

    expect(groupByDay([first, second], NOW)).toEqual([
      { label: "Today", items: [first, second] },
    ]);
  });
});
