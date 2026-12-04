import {
  footerLinks,
  headerLinks,
  secondaryHeroAction,
  type LandingLink,
} from "./lib/links";

export type { LandingLink };

/**
 * The landing page's links depend on whether a visitor is signed in:
 * a signed-in visitor is pointed at their dashboard, not at sign-up.
 */
export function landingLinks(isSignedIn: boolean): {
  header: ReturnType<typeof headerLinks>;
  secondaryAction: LandingLink;
  footer: LandingLink[];
} {
  return {
    header: headerLinks(isSignedIn),
    secondaryAction: secondaryHeroAction(isSignedIn),
    footer: footerLinks(isSignedIn),
  };
}
