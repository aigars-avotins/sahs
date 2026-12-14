import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import appCss from "../styles.css?url";

const APP_NAME = "Valtera šaha statistika";
const SITE = "https://saha.kalns.eu";
const DESCRIPTION = "Valtera Avotiņa šaha turnīri, rezultāti un nākamā partija.";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      { name: "theme-color", content: "#1e4a38" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Valters" },
      { name: "description", content: DESCRIPTION },
      // Link previews (WhatsApp, Messenger, iMessage): the same card look as the shared result image.
      { property: "og:type", content: "website" },
      { property: "og:url", content: SITE },
      { property: "og:title", content: "Valters Avotiņš · šahs" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:image", content: `${SITE}/og.png` },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:locale", content: "lv_LV" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg?v=rook" },
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png?v=rook" },
    ],
  }),
  component: () => (
    <html lang="lv" className="antialiased" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html:
              'document.documentElement.dataset.js="1";try{var t=localStorage.getItem("valters-theme");if(t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.dataset.theme="dark"}catch(e){}',
          }}
        />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});

