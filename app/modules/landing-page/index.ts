import {
  footerLinks,
  secondaryHeroAction,
  type LandingLink,
} from "./lib/links";

export type { LandingLink };

/**
 * The landing page's links depend on whether a visitor is signed in:
 * a signed-in visitor is pointed at their dashboard, not at sign-up.
 */
export function landingLinks(isSignedIn: boolean): {
  secondaryAction: LandingLink;
  footer: LandingLink[];
} {
  return {
    secondaryAction: secondaryHeroAction(isSignedIn),
    footer: footerLinks(isSignedIn),
  };
}
