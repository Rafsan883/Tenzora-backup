import { Link } from "react-router-dom";
import {
  Shield, Eye, Database, Users, Cookie, BarChart3, Globe, Clock,
  UserCheck, Lock, Baby, RefreshCw, AlertTriangle,
} from "lucide-react";
import LegalPage, { legalLinkClass, legalListClass } from "../components/legal/LegalPage";

export default function PrivacyPolicy() {
  const sections = [
    {
      id: "overview",
      icon: Eye,
      title: "Overview — What This Policy Covers",
      content: (
        <>
          <p>
            This Privacy Policy explains what information TenZora ("we," "us," or "our") collects when you
            visit, browse, or create an account on the TenZora platform (the "Service"), why we collect it,
            how long we keep it, who else may receive it, and the choices you have. It should be read together
            with our <Link to="/terms" className={legalLinkClass}>Terms of Service</Link>,{" "}
            <Link to="/cookies" className={legalLinkClass}>Cookie Policy</Link>, and{" "}
            <Link to="/guidelines" className={legalLinkClass}>Community Guidelines</Link>.
          </p>
          <p>
            You can browse the catalog, search titles, and open episode pages without an account. An account is
            only needed for features that have to follow you between devices — your watchlist, watch progress
            and continue-watching row, comments and community posts, profile, and Mana. If you never sign in,
            most of what the site remembers about your visit stays in your own browser instead of on our servers.
          </p>
          <p>
            We do not sell personal information, and we do not share it with data brokers or use your watch
            history to build an advertising profile of you. Where this policy says a third party "may receive"
            information, that is because your browser or our infrastructure has to talk to that provider for a
            feature to work at all — each such case is named below so you can decide for yourself.
          </p>
        </>
      ),
    },
    {
      id: "account-data",
      icon: Users,
      title: "Account Data",
      content: (
        <>
          <p>When you register or sign in, we store the account information needed to identify and secure your account:</p>
          <ul className={legalListClass}>
            <li><span className="text-white/50">Email address</span> — used to sign in, verify your account, reset a forgotten password, and contact you about account or security matters.</li>
            <li><span className="text-white/50">Username, display name, avatar, and optional profile details</span> such as a bio — the parts of your profile that other users can see.</li>
            <li><span className="text-white/50">Password, stored only as a one-way hash.</span> We never store your password in readable form and cannot recover it for you; that is why password recovery works by email link instead.</li>
            <li><span className="text-white/50">Sign-in identifiers</span> from a provider you choose to connect, such as Google or AniList (see "Third Parties" below).</li>
            <li><span className="text-white/50">Account status information</span> — for example whether your email is verified, when the account was created, and any moderation or security flags attached to it.</li>
          </ul>
          <p>
            Please do not put sensitive personal information — your home address, phone number, school, identity
            documents, or financial details — into your profile, comments, or community posts. Anything you place
            in a public field can be read by other visitors, including people without an account.
          </p>
        </>
      ),
    },
    {
      id: "library-data",
      icon: Database,
      title: "Watchlist, Progress & Library Data",
      content: (
        <>
          <p>
            If you use an account, the library features you use are stored against that account on our servers so
            they are the same on every device you sign in on. Depending on what you use, that includes your
            watchlist and its statuses, episode watch progress and continue-watching position, ratings or list
            entries you create, import/export data you ask us to process, and your Mana balance and rank.
          </p>
          <p>
            If you browse as a guest, equivalent information — guest watch history, local lists, and playback
            preferences — is kept in your browser's local storage on that device only, as described in our{" "}
            <Link to="/cookies" className={legalLinkClass}>Cookie Policy</Link>. Clearing your browser's site
            data removes it, and we cannot restore guest data that was only ever stored on your device.
          </p>
          <p>
            Anime metadata itself — titles, cover art, descriptions, genres, scores, episode counts, and airing
            schedules — comes from third-party catalog sources and is not personal data about you.
          </p>
        </>
      ),
    },
    {
      id: "community-data",
      icon: Users,
      title: "Comments, Chat & Community Data",
      content: (
        <>
          <p>
            Episode comments, replies, likes and reactions, community posts, live-chat messages, Watch Together
            room participation, and reports you submit are stored with your account so they can be displayed,
            attributed to your profile, and moderated. Public contributions can be read by anyone, and your
            username, display name, avatar, Mana rank, and recent activity may be visible on your public profile.
          </p>
          <p>
            Some accounts on TenZora are clearly labelled demo accounts — their display names carry a visible
            "(Demo)" label — which post ordinary episode comments so the comment sections are not empty. Demo
            accounts are operated by TenZora, are not real viewers, and are described further in our{" "}
            <Link to="/guidelines" className={legalLinkClass}>Community Guidelines</Link>. No demo account will
            ever ask you for personal information, passwords, or payment.
          </p>
          <p>
            We may keep moderation records connected to a contribution — for example that a comment was reported,
            removed, or that an account was warned or restricted — for as long as needed to enforce our{" "}
            <Link to="/guidelines" className={legalLinkClass}>Community Guidelines</Link> and to deal with repeat
            or appealed cases.
          </p>
        </>
      ),
    },
    {
      id: "browser-data",
      icon: Cookie,
      title: "Cookies & Browser Storage",
      content: (
        <>
          <p>
            TenZora uses cookies and similar browser storage (local storage and session storage) to keep you
            signed in, remember settings such as theme, language, subtitle and player preferences, hold guest
            history and lists, and protect sign-in forms from automated abuse. Our{" "}
            <Link to="/cookies" className={legalLinkClass}>Cookie Policy</Link> lists these categories, what each
            one is for, and how you can clear or block them.
          </p>
          <p>
            Third-party players and services embedded in a page can set their own cookies and storage in your
            browser. We do not control those, and they are governed by the provider's own privacy and cookie
            policies.
          </p>
        </>
      ),
    },
    {
      id: "analytics",
      icon: BarChart3,
      title: "Analytics & Technical Data",
      content: (
        <>
          <p>
            To understand whether the site is working and which features people actually use, TenZora records a
            small set of first-party usage events — for example that a page of a given type was viewed, that a
            search was submitted (recorded as its length and shape, not as a profile of you), that an episode was
            selected, playback progress milestones, and playback error codes. These events are deliberately
            coarse: they are meant to count usage and find broken pages, not to follow an individual around the site.
          </p>
          <p>
            Like almost every website, our hosting and security infrastructure also processes technical request
            data — IP address, browser and device type, requested URL, timestamps, and error or security logs —
            in order to deliver pages, prevent abuse, and diagnose failures. This data is handled by our
            infrastructure providers (see below) under their own retention rules as well as ours.
          </p>
        </>
      ),
    },
    {
      id: "how-we-use",
      icon: Shield,
      title: "How We Use Information",
      content: (
        <>
          <p>We use the information described above only to run and protect the Service:</p>
          <ul className={legalListClass}>
            <li>authenticate you and keep your account, watchlist, progress, comments, and Mana in sync across devices;</li>
            <li>display your public profile and community contributions to other users;</li>
            <li>operate features you ask for, such as Watch Together rooms, notifications, and list import/export;</li>
            <li>prevent spam, abuse, fraud, and attacks on the Service, and enforce our Terms and Community Guidelines;</li>
            <li>respond to your messages, reports, copyright notices, and privacy requests;</li>
            <li>measure reliability and fix bugs, broken pages, and playback errors; and</li>
            <li>comply with legal obligations and respond to valid legal process.</li>
          </ul>
          <p>
            We do not use your personal information for third-party marketing, and we do not sell it. If that ever
            changed, we would update this policy first and, where the law requires it, ask for your consent.
          </p>
        </>
      ),
    },
    {
      id: "third-parties",
      icon: Globe,
      title: "Third Parties Who May Receive Data",
      content: (
        <>
          <p>
            TenZora is assembled from infrastructure and catalog services, and some of them necessarily process
            data when you use the site. The main ones are:
          </p>
          <ul className={legalListClass}>
            <li>
              <span className="text-white/50">Cloudflare</span> — hosts and delivers the site, provides DNS,
              caching, security filtering, and the Turnstile challenge shown on sign-in forms. Cloudflare
              processes request data such as your IP address and browser details to deliver and protect pages.
            </li>
            <li>
              <span className="text-white/50">Google</span> — if you choose "Sign in with Google," Google shares
              your email address, name, and profile picture with us so we can create or match your account.
              Google's handling of that sign-in is governed by Google's own privacy policy.
            </li>
            <li>
              <span className="text-white/50">AniList</span> — catalog metadata (titles, artwork, schedules)
              is requested from AniList, in some cases directly from your browser, which means AniList can see
              your IP address and the metadata query. If you connect an AniList account for list sync, the
              identifiers and list data needed for that sync are exchanged with AniList at your direction.
            </li>
            <li>
              <span className="text-white/50">Database and hosting providers</span> — account, watchlist,
              progress, comment, and catalog data are stored with the database and cloud providers that run
              TenZora's backend. They process that data only to provide the service to us.
            </li>
            <li>
              <span className="text-white/50">Third-party video players and linked sites</span> — episodes play
              inside players operated by independent third parties, and pages link out to external sites.
              Loading an embed or following a link discloses your IP address and browser details to that
              provider, which may set its own cookies and show its own advertising. TenZora does not host the
              video files and does not control those providers; see the third-party disclaimer in our{" "}
              <Link to="/terms" className={legalLinkClass}>Terms of Service</Link>.
            </li>
            <li>
              <span className="text-white/50">Advertising and analytics providers, where enabled</span> — if ad
              or measurement scripts are active on a page, the provider receives the technical data its script
              collects. Blocking scripts or cookies in your browser may limit this, though some features may
              then behave differently.
            </li>
          </ul>
          <p>
            We may also disclose information where we reasonably believe it is necessary to comply with the law,
            respond to a valid legal request, protect the safety of users or the public, or investigate abuse of
            the Service. Where the law allows, we will try to limit any such disclosure to what is required.
          </p>
        </>
      ),
    },
    {
      id: "retention",
      icon: Clock,
      title: "How Long We Keep Information",
      content: (
        <>
          <p>
            Account, watchlist, progress, comment, and Mana data are kept for as long as your account exists, so
            the features they power keep working. If you delete your account or ask us to erase your data (see
            "Your Rights &amp; Choices"), we delete or anonymise the personal data tied to it, except where we
            must keep a limited record to comply with the law, resolve disputes, prevent abuse by a banned
            account, or maintain the integrity of comment threads other users have replied to — in which case
            the content may remain with your identifying details removed.
          </p>
          <p>
            Guest data in your browser stays until you clear it. Technical and security logs are kept only for
            the period our infrastructure providers and our own abuse-prevention needs require, and analytics
            events are retained in aggregate or coarse form for measuring the Service over time. Backups, where
            they exist, are overwritten on their normal cycle rather than edited item by item.
          </p>
        </>
      ),
    },
    {
      id: "security",
      icon: Lock,
      title: "Security",
      content: (
        <>
          <p>
            We protect accounts with hashed passwords, email verification and password-reset flows, bot
            challenges on sign-in forms, and transport encryption (HTTPS) between your browser and the Service.
            Access to production data is limited to what operating TenZora requires.
          </p>
          <p>
            No website can promise perfect security. Use a strong, unique password for TenZora, keep your email
            account secure — whoever controls your email can reset your password — and tell us promptly if you
            believe your account has been taken over. We will never ask you for your password by email, chat, or
            comment.
          </p>
        </>
      ),
    },
    {
      id: "children",
      icon: Baby,
      title: "Children's Privacy",
      content: (
        <>
          <p>
            TenZora is not directed at children under thirteen (13), or under the minimum age for using online
            services in your jurisdiction if that is higher, and we do not knowingly collect personal information
            from them. If you believe a child has created an account or posted personal information, contact us
            and we will remove the account and the information as appropriate.
          </p>
        </>
      ),
    },
    {
      id: "your-rights",
      icon: UserCheck,
      title: "Your Rights & Choices",
      content: (
        <>
          <p>Depending on where you live, you may have rights over your personal information. In practice, on TenZora you can:</p>
          <ul className={legalListClass}>
            <li><span className="text-white/50">Browse without an account</span> and keep guest history only in your own browser;</li>
            <li><span className="text-white/50">View and correct</span> your profile information in your account settings;</li>
            <li><span className="text-white/50">Export</span> supported list data using the import/export tools;</li>
            <li><span className="text-white/50">Clear cookies and browser storage</span> at any time, as explained in the <Link to="/cookies" className={legalLinkClass}>Cookie Policy</Link>;</li>
            <li><span className="text-white/50">Disconnect</span> a linked Google or AniList sign-in and stop using it; and</li>
            <li><span className="text-white/50">Ask us</span> for access to, correction of, or deletion of your personal data, or to close your account, by writing to the contact address below.</li>
          </ul>
          <p>
            To protect your account, we may need to verify that a request really comes from you — normally by
            asking you to write from, or confirm through, the email address on the account. We will respond
            within a reasonable time and, where a specific law sets a deadline, within that deadline. If we
            cannot do what you asked — for example because we must keep a record by law — we will explain why.
          </p>
          <div className="mt-5 p-4 bg-discord-500/5 border border-discord-500/10 rounded-lg">
            <p className="text-[12px] text-discord-400/60 font-normal flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>
                Deleting your account is permanent: your watchlist, progress, Mana, and profile cannot be
                restored afterwards. Export anything you want to keep first.
              </span>
            </p>
          </div>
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
            We may update this Privacy Policy as TenZora's features, providers, or legal obligations change.
            Material changes will be reflected by updating the "Last updated" date at the top of this page, and
            where a change significantly affects how your data is used we will take reasonable steps to bring it
            to your attention. Continuing to use the Service after an update means the revised policy applies to
            your use from that point on.
          </p>
        </>
      ),
    },
  ];

  return (
    <LegalPage
      title="Privacy Policy"
      icon={Shield}
      intro="What TenZora collects, why it is needed, what stays in your browser, which providers are involved, and the choices you have over your information."
      sections={sections}
      contactIntro="If you have a question about this Privacy Policy, or you want to access, correct, export, or delete your personal information, contact us through the following channels. For privacy requests, please write from the email address on your account where possible so we can verify the request."
      finalNote="This Privacy Policy applies solely to the TenZora platform and its associated domains. It does not cover third-party websites, players, or services that are linked to, indexed by, or embedded within TenZora — those are governed by their own privacy policies."
    />
  );
}
