import { Link } from "react-router-dom";
import {
  Cookie, ShieldCheck, Settings, BarChart3, Globe, Trash2,
  RefreshCw, AlertTriangle, Eye,
} from "lucide-react";
import LegalPage, { legalLinkClass, legalListClass, legalOrderedListClass } from "../components/legal/LegalPage";

export default function CookiePolicy() {
  const sections = [
    {
      id: "what-are-cookies",
      icon: Cookie,
      title: "What Cookies & Browser Storage Are",
      content: (
        <>
          <p>
            Cookies are small text files a website asks your browser to store and send back on later visits.
            TenZora also uses two close relatives: <span className="text-white/50">local storage</span>, which
            keeps data in your browser until you or the site clears it, and{" "}
            <span className="text-white/50">session storage</span>, which is cleared when the browser tab or
            session ends. This policy uses "cookies" as shorthand for all three, and says which is which where
            it matters.
          </p>
          <p>
            This page explains what TenZora itself stores in your browser, what each category is for, and how
            you can control it. It should be read with our{" "}
            <Link to="/privacy" className={legalLinkClass}>Privacy Policy</Link>, which covers account and
            server-side data. Nothing stored in your browser gives TenZora access to your files, camera,
            microphone, or other websites you visit.
          </p>
        </>
      ),
    },
    {
      id: "essential",
      icon: ShieldCheck,
      title: "Essential — Sign-In, Security & Core Features",
      content: (
        <>
          <p>
            These are required for the Service to work. Without them you would be signed out on every page,
            forms could not be protected from automated abuse, and basic navigation would break. They are not
            used to advertise to you.
          </p>
          <ul className={legalListClass}>
            <li><span className="text-white/50">Authentication token</span> (local storage) — keeps you signed in to your account between visits. Removing it signs you out on that device.</li>
            <li><span className="text-white/50">Cached account and settings snapshot</span> (local storage) — lets the interface show your profile and settings immediately while fresh data loads.</li>
            <li><span className="text-white/50">Bot-protection challenge</span> — the Cloudflare Turnstile check on sign-in and registration forms may set storage so the challenge can tell a person from an automated script.</li>
            <li><span className="text-white/50">Session notices and recovery flags</span> (session storage) — remember, for the current session only, things like a dismissed notice or that a page-reload recovery has already been tried, so you are not shown the same thing repeatedly.</li>
            <li><span className="text-white/50">Guest identifier for chat</span> (local storage) — where guest chat is available, a random identifier distinguishes your guest session from others. It is not your name or email.</li>
          </ul>
        </>
      ),
    },
    {
      id: "preferences",
      icon: Settings,
      title: "Preferences — Settings, Player & Guest Library",
      content: (
        <>
          <p>
            Preference storage remembers choices you make so the site looks and behaves the way you left it.
            It lives on your device; for signed-in users, account data such as watchlist and progress is also
            kept on our servers as described in the <Link to="/privacy" className={legalLinkClass}>Privacy Policy</Link>.
          </p>
          <ul className={legalListClass}>
            <li><span className="text-white/50">Appearance and language</span> — theme colour, interface language, browse layout, and similar display choices.</li>
            <li><span className="text-white/50">Player and subtitle settings</span> — autoplay, auto-next, theatre mode, volume boost, skip preferences, and subtitle language, size, colour, font, background, and shadow.</li>
            <li><span className="text-white/50">Guest watch history and local lists</span> — episodes you watched and titles you saved as a guest, plus whether the continue-watching row is shown. This is what lets guests pick up where they left off without an account.</li>
            <li><span className="text-white/50">Sync timestamps</span> — for example when a connected AniList list was last synced, so the site does not sync more often than needed.</li>
          </ul>
          <p>
            Clearing preference storage does not delete your account, but on that device your settings return to
            defaults and guest history and local lists are lost — we cannot restore data that only existed in
            your browser.
          </p>
        </>
      ),
    },
    {
      id: "analytics",
      icon: BarChart3,
      title: "Analytics & Performance Measurement",
      content: (
        <>
          <p>
            TenZora measures usage with a small set of first-party events — page-type views, search shape,
            episode selection, playback milestones, and error codes — as described in the{" "}
            <Link to="/privacy" className={legalLinkClass}>Privacy Policy</Link>. These events are sent to
            TenZora's own backend and do not depend on advertising cookies or cross-site tracking identifiers.
          </p>
          <p>
            If third-party analytics or advertising scripts are enabled on a page, those providers may set their
            own cookies or storage to measure reach and performance or to serve ads. Those are third-party
            cookies (next section), not TenZora cookies, and they follow the provider's policy.
          </p>
        </>
      ),
    },
    {
      id: "third-party",
      icon: Globe,
      title: "Third-Party Cookies & Embedded Players",
      content: (
        <>
          <p>
            Episodes on TenZora play inside video players operated by independent third parties, and pages may
            embed or link to other external services — for example Google sign-in, AniList metadata, GIF or
            emoji pickers, and advertising networks where enabled. When your browser loads one of those embeds,
            the provider can set its own cookies and browser storage, receive your IP address and browser
            details, and apply its own privacy and cookie policies.
          </p>
          <p>
            TenZora does not control third-party cookies, cannot read the contents of a cookie set for another
            site's domain, and does not receive the advertising profiles those providers may build. If you do
            not want a third-party player or script to store data, you can block third-party cookies in your
            browser or use a content blocker — be aware that some embeds, sign-in buttons, or episodes may then
            fail to load.
          </p>
          <div className="mt-5 p-4 bg-discord-500/5 border border-discord-500/10 rounded-lg">
            <p className="text-[12px] text-discord-400/60 font-normal flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>
                A cookie set by an embedded player belongs to that player's operator, not to TenZora. Clearing
                TenZora's site data may not remove it; clear the player's domain in your browser settings, or
                clear all site data, to remove third-party storage as well.
              </span>
            </p>
          </div>
        </>
      ),
    },
    {
      id: "duration",
      icon: Eye,
      title: "How Long Stored Data Lasts",
      content: (
        <>
          <ul className={legalListClass}>
            <li><span className="text-white/50">Session storage</span> lasts only for the current browser session or tab.</li>
            <li><span className="text-white/50">Local storage</span> — sign-in token, settings, and guest history — stays until you sign out, clear site data, or the site replaces it. It has no automatic expiry date of its own.</li>
            <li><span className="text-white/50">Cookies</span> set by TenZora or its security provider last for the period stated by the component that set them, from a single session up to a persistent sign-in or security window.</li>
            <li><span className="text-white/50">Third-party cookies</span> last for whatever period their operator sets; TenZora cannot shorten or extend them.</li>
          </ul>
        </>
      ),
    },
    {
      id: "manage",
      icon: Trash2,
      title: "How to Manage or Clear Cookies",
      content: (
        <>
          <p>You are in control of what your browser stores. In general:</p>
          <ol className={legalOrderedListClass}>
            <li>Open your browser's settings and find the privacy, cookies, or "site data" section.</li>
            <li>To remove only TenZora's data, search the site-data list for the TenZora domain you are using and clear its data. To remove embedded players' data too, clear those domains as well, or clear all site data.</li>
            <li>To prevent storage in the first place, block cookies — or only third-party cookies — in the same settings. Blocking essential storage will sign you out and may break sign-in, playback preferences, and guest history.</li>
            <li>Private or incognito windows start with empty storage and discard most of it when closed, which is a simple way to browse without leaving guest history on a shared device.</li>
          </ol>
          <p>
            Menu names differ between browsers and versions; your browser's help pages have the exact steps for
            your device. TenZora also provides a "Clear Cache Guide" in the footer for fixing stale-page
            problems. If you use an account, clearing browser storage signs you out on that device but does not
            delete your account, watchlist, progress, comments, or Mana on our servers.
          </p>
        </>
      ),
    },
    {
      id: "changes",
      icon: RefreshCw,
      title: "Changes to This Policy",
      content: (
        <>
          <p>
            As TenZora's features and providers change, the storage described here may change with them. We will
            update this page and its "Last updated" date when that happens. If a future change introduces a new
            category of non-essential storage, we will describe it here before or when it takes effect, and seek
            consent first where the law requires it.
          </p>
        </>
      ),
    },
  ];

  return (
    <LegalPage
      title="Cookie Policy"
      icon={Cookie}
      intro="What TenZora stores in your browser, why each category exists, how long it lasts, what embedded third-party players may store, and how you can clear or block it."
      sections={sections}
      contactIntro="If you have a question about this Cookie Policy or about data stored in your browser while using TenZora, contact us through the following channels."
      finalNote="This Cookie Policy applies solely to the TenZora platform and its associated domains. Cookies and storage set by third-party players, sign-in providers, or linked websites are governed by those providers' own policies."
    />
  );
}
