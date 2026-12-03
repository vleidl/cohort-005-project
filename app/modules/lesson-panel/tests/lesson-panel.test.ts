import { describe, it, expect } from "vitest";
import { lessonPanelTabs, type CountableComment } from "../index";

function comment(overrides: Partial<CountableComment> = {}): CountableComment {
  return { deleted: false, replies: [], ...overrides };
}

describe("lessonPanelTabs", () => {
  it("shows the discussion and the Student's notes, discussion first", () => {
    const tabs = lessonPanelTabs({ comments: [], signedIn: true });

    expect(tabs).toEqual([
      { id: "discussion", label: "Questions & Discussion" },
      { id: "notes", label: "Your notes" },
    ]);
  });

  it("hides the notes tab from somebody who is not signed in", () => {
    const tabs = lessonPanelTabs({ comments: [], signedIn: false });

    expect(tabs.map((tab) => tab.id)).toEqual(["discussion"]);
  });

  it("counts comments and their replies in the discussion label", () => {
    const tabs = lessonPanelTabs({
      comments: [
        comment({ replies: [comment(), comment({ replies: [comment()] })] }),
        comment(),
      ],
      signedIn: true,
    });

    expect(tabs[0].label).toBe("Questions & Discussion (5)");
  });

  it("leaves deleted comments out of the count but keeps their replies", () => {
    const tabs = lessonPanelTabs({
      comments: [comment({ deleted: true, replies: [comment()] })],
      signedIn: true,
    });

    expect(tabs[0].label).toBe("Questions & Discussion (1)");
  });

  it("drops the count when every comment is deleted", () => {
    const tabs = lessonPanelTabs({
      comments: [comment({ deleted: true })],
      signedIn: true,
    });

    expect(tabs[0].label).toBe("Questions & Discussion");
  });
});
