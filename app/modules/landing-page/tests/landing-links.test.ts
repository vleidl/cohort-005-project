import { describe, it, expect } from "vitest";
import { landingLinks } from "../index";

describe("landingLinks", () => {
  describe("for a signed-out visitor", () => {
    const links = landingLinks(false);

    it("offers log-in and a sign-up button in the header", () => {
      expect(links.header).toEqual({
        link: { label: "Log In", to: "/login" },
        button: { label: "Sign Up", to: "/signup" },
      });
    });

    it("offers a free account next to Browse Courses", () => {
      expect(links.secondaryAction).toEqual({
        label: "Create free account",
        to: "/signup",
      });
    });

    it("links the footer to courses, sign-up and log-in", () => {
      expect(links.footer).toEqual([
        { label: "Courses", to: "/courses" },
        { label: "Sign Up", to: "/signup" },
        { label: "Log In", to: "/login" },
      ]);
    });
  });

  describe("for a signed-in visitor", () => {
    const links = landingLinks(true);

    it("offers only a dashboard button in the header", () => {
      expect(links.header).toEqual({
        link: null,
        button: { label: "Dashboard", to: "/dashboard" },
      });
    });

    it("points the second action at the dashboard", () => {
      expect(links.secondaryAction).toEqual({
        label: "Dashboard",
        to: "/dashboard",
      });
    });

    it("links the footer to courses and the dashboard, not sign-up", () => {
      expect(links.footer).toEqual([
        { label: "Courses", to: "/courses" },
        { label: "Dashboard", to: "/dashboard" },
      ]);
    });
  });
});
