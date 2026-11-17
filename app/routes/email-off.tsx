import { data, isRouteErrorResponse, Link } from "react-router";
import { AlertTriangle, MailX } from "lucide-react";
import type { Route } from "./+types/email-off";
import { db } from "~/db";
import { followOffLink } from "~/lib/notifications/off-links.server";
import { Button } from "~/components/ui/button";

// The one-click off-link from an email footer ("Stop emailing me about …").
// Works without signing in: the link's signature says who and what. Opening
// it (GET) or a mail app's one-click unsubscribe (POST, RFC 8058) switches the
// topic off; doing it again changes nothing.

export function meta() {
  return [{ title: "Email switched off — Cadence" }];
}

function switchOff(url: URL) {
  const result = followOffLink(db, url.searchParams);
  if (!result.ok) {
    throw data("This link isn't valid. It may have been copied incompletely.", {
      status: 400,
    });
  }
  return { label: result.label, bothChannels: result.bothChannels };
}

export async function loader({ url }: Route.LoaderArgs) {
  return switchOff(url);
}

export async function action({ url }: Route.ActionArgs) {
  return switchOff(url);
}

export default function EmailOff({ loaderData }: Route.ComponentProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <MailX className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">
          {loaderData.bothChannels ? "Switched off" : "Email switched off"}
        </h1>
        <p className="mb-6 text-muted-foreground">
          {loaderData.bothChannels
            ? `We'll stop sending you ${loaderData.label}, by email and in Cadence.`
            : `We'll stop emailing you about ${loaderData.label}. Your Notifications still appear in Cadence.`}
        </p>
        <Link to="/settings#notifications">
          <Button variant="outline">Notification settings</Button>
        </Link>
      </div>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const message =
    isRouteErrorResponse(error) && typeof error.data === "string"
      ? error.data
      : "Something went wrong.";

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-md text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">Couldn't switch off email</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Link to="/settings#notifications">
          <Button variant="outline">Notification settings</Button>
        </Link>
      </div>
    </div>
  );
}
