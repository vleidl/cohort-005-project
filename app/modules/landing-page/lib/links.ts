export type LandingLink = { label: string; to: string };

export function headerLinks(isSignedIn: boolean): {
  link: LandingLink | null;
  button: LandingLink;
} {
  return isSignedIn
    ? { link: null, button: { label: "Dashboard", to: "/dashboard" } }
    : {
        link: { label: "Log In", to: "/login" },
        button: { label: "Sign Up", to: "/signup" },
      };
}

export function secondaryHeroAction(isSignedIn: boolean): LandingLink {
  return isSignedIn
    ? { label: "Dashboard", to: "/dashboard" }
    : { label: "Create free account", to: "/signup" };
}

export function footerLinks(isSignedIn: boolean): LandingLink[] {
  const courses = { label: "Courses", to: "/courses" };
  return isSignedIn
    ? [courses, { label: "Dashboard", to: "/dashboard" }]
    : [
        courses,
        { label: "Sign Up", to: "/signup" },
        { label: "Log In", to: "/login" },
      ];
}
