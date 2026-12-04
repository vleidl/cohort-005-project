export type LandingLink = { label: string; to: string };

const courses: LandingLink = { label: "Courses", to: "/courses" };
const dashboard: LandingLink = { label: "Dashboard", to: "/dashboard" };
const signUp: LandingLink = { label: "Sign Up", to: "/signup" };
const logIn: LandingLink = { label: "Log In", to: "/login" };
const createAccount: LandingLink = {
  label: "Create free account",
  to: "/signup",
};

export function headerLinks(isSignedIn: boolean): {
  link: LandingLink | null;
  button: LandingLink;
} {
  return isSignedIn
    ? { link: null, button: dashboard }
    : { link: logIn, button: signUp };
}

export function secondaryHeroAction(isSignedIn: boolean): LandingLink {
  return isSignedIn ? dashboard : createAccount;
}

export function footerLinks(isSignedIn: boolean): LandingLink[] {
  return isSignedIn ? [courses, dashboard] : [courses, signUp, logIn];
}
