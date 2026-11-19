import { describe, it, expect } from "vitest";
import { setCurrentUserId, setDevCountry } from "~/lib/session";
import { getViewer } from "../index.server";

const URL = "http://localhost:3000/";

// The session helpers return a Set-Cookie header; a browser sends back only
// the name=value pair.
function cookieFrom(setCookie: string) {
  return setCookie.split(";")[0];
}

async function signedInCookie(userId: number, devCountry?: string) {
  let cookie = cookieFrom(await setCurrentUserId(new Request(URL), userId));
  if (devCountry) {
    cookie = cookieFrom(
      await setDevCountry(
        new Request(URL, { headers: { Cookie: cookie } }),
        devCountry
      )
    );
  }
  return cookie;
}

describe("getViewer", () => {
  it("is signed out with an unknown country for a bare request", async () => {
    expect(await getViewer(new Request(URL))).toEqual({
      userId: null,
      country: null,
    });
  });

  it("is signed out but located when only the country header is present", async () => {
    const request = new Request(URL, { headers: { "CF-IPCountry": "br" } });
    expect(await getViewer(request)).toEqual({ userId: null, country: "BR" });
  });

  it("is the signed-in user with an unknown country", async () => {
    const request = new Request(URL, {
      headers: { Cookie: await signedInCookie(7) },
    });
    expect(await getViewer(request)).toEqual({ userId: 7, country: null });
  });

  it("is the signed-in user in the country from the header", async () => {
    const request = new Request(URL, {
      headers: { Cookie: await signedInCookie(7), "CF-IPCountry": "IN" },
    });
    expect(await getViewer(request)).toEqual({ userId: 7, country: "IN" });
  });

  it("prefers the DevUI country override over the header", async () => {
    const request = new Request(URL, {
      headers: { Cookie: await signedInCookie(7, "PL"), "CF-IPCountry": "US" },
    });
    expect(await getViewer(request)).toEqual({ userId: 7, country: "PL" });
  });
});
