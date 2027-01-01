import { Link } from "react-router-dom";
import {
  Users, Heart, Ban, EyeOff, MessageSquare, Sparkles, Flag,
  Shield, Lock, RefreshCw, AlertTriangle,
} from "lucide-react";
import LegalPage, { legalLinkClass, legalListClass } from "../components/legal/LegalPage";

export default function CommunityGuidelines() {
  const sections = [
    {
      id: "where-they-apply",
      icon: Users,
      title: "Where These Guidelines Apply",
      content: (
        <>
          <p>
            TenZora's community spaces exist so people can talk about the anime they love. These Community
            Guidelines apply everywhere you can publish or interact on TenZora: episode comments and replies,
            likes and reactions, community posts, live chat, Watch Together rooms, usernames, display names,
            avatars and profile bios, and any other contribution other users can see.
          </p>
          <p>
            They sit alongside our <Link to="/terms" className={legalLinkClass}>Terms of Service</Link> — the
            Terms are the binding agreement, and these Guidelines explain, in plain language, how we expect
            people to behave and how moderation decisions are made. If the two ever conflict, the Terms govern.
            Using TenZora's community features means you accept both.
          </p>
        </>
      ),
    },
    {
      id: "be-respectful",
      icon: Heart,
      title: "Be Respectful — Disagree With the Take, Not the Person",
      content: (
        <>
          <p>
            Argue about the episode, the character, the dub, or the ranking as hard as you like — that is what
            the comments are for. What is not welcome is turning on the person: insults aimed at another user,
            pile-ons, mocking someone's English or where they are from, or following a user from thread to
            thread to needle them.
          </p>
          <ul className={legalListClass}>
            <li>Give people room to enjoy different genres, languages, subtitles, and dubs without being belittled for it.</li>
            <li>Assume good faith first; a short or blunt comment is usually not an attack.</li>
            <li>If a conversation stops being about the show, walk away or report it — do not escalate it.</li>
            <li>New viewers ask basic questions. Answer them or scroll past; do not punish them for not knowing.</li>
          </ul>
        </>
      ),
    },
    {
      id: "not-allowed",
      icon: Ban,
      title: "What Is Not Allowed",
      content: (
        <>
          <p>The following content and behaviour may be removed and can lead to restrictions or a ban:</p>
          <ul className={legalListClass}>
            <li><span className="text-white/50">Harassment, threats, and hate</span> — targeted abuse, intimidation, threats of violence, and attacks on people for who they are.</li>
            <li><span className="text-white/50">Sexual content involving minors, or any exploitation</span> — zero tolerance; such material is removed and may be reported to the appropriate authorities.</li>
            <li><span className="text-white/50">Doxxing and personal information</span> — publishing someone else's real name, address, school, phone number, email, private messages, photos, or other identifying details, or trying to work out who a private user is.</li>
            <li><span className="text-white/50">Impersonation</span> — pretending to be another user, a moderator, TenZora staff, or a public figure, including look-alike names and avatars meant to deceive.</li>
            <li><span className="text-white/50">Spam, scams, and self-promotion</span> — repetitive messages, referral or crypto schemes, fake giveaways, "free premium" scams, and unrelated advertising links.</li>
            <li><span className="text-white/50">Malware and phishing</span> — links or files intended to compromise devices or steal accounts, including fake TenZora login pages.</li>
            <li><span className="text-white/50">Copyright-infringing uploads and stolen material</span> — posting content you do not have the right to share. Copyright notices belong on our <Link to="/dmca" className={legalLinkClass}>DMCA Policy</Link> page, not in comments.</li>
            <li><span className="text-white/50">Brigading and manipulation</span> — organising mass reports, vote or like manipulation, fake engagement, or using multiple accounts to evade a restriction or distort a discussion.</li>
            <li><span className="text-white/50">Attacks on the Service</span> — instructions or tools for bypassing security, abusing rate limits, or disrupting TenZora for others.</li>
          </ul>
        </>
      ),
    },
    {
      id: "spoilers",
      icon: EyeOff,
      title: "Spoilers & Staying on Topic",
      content: (
        <>
          <p>
            Episode comments are read by people who may not have finished the episode yet. Do not put major
            plot twists, deaths, endings, or future-episode and manga developments where a casual reader will
            trip over them; where the interface offers spoiler formatting, use it, and otherwise warn clearly
            before the spoiler. Deliberately spoiling a show to upset other viewers — especially repeatedly or
            after being asked to stop — is treated as harassment.
          </p>
          <p>
            Keep contributions roughly on topic for the episode, post, or room you are in. Off-topic chat
            belongs in community or chat spaces, and repeated off-topic flooding of an episode thread may be
            removed as spam.
          </p>
        </>
      ),
    },
    {
      id: "profiles",
      icon: MessageSquare,
      title: "Profiles, Names & Avatars",
      content: (
        <>
          <p>
            Your username, display name, avatar, and bio are public and must follow the same rules as comments:
            no hate symbols or slurs, no impersonation, no sexual content involving minors, and no personal
            information — yours or anyone else's. Do not put your email address, phone number, school, or exact
            location in your profile; anything there can be read by visitors without an account, as explained in
            our <Link to="/privacy" className={legalLinkClass}>Privacy Policy</Link>.
          </p>
          <p>
            We may reset a name, avatar, or bio that breaks these rules, with or without warning, and repeated
            violations can lead to account restrictions.
          </p>
        </>
      ),
    },
    {
      id: "demo-accounts",
      icon: Sparkles,
      title: "Demo Accounts — Labelled, Never Hidden",
      content: (
        <>
          <p>
            Some accounts you see commenting on TenZora are demo accounts operated by TenZora itself. They post
            short, ordinary episode comments so comment sections are not empty while the community is small.
            Every demo account is labelled in the open: its display name carries a visible "(Demo)" label, and
            that label is part of how the account is identified wherever its comments and profile appear.
          </p>
          <ul className={legalListClass}>
            <li>A "(Demo)" account is not a real viewer and should not be treated as one — do not send it personal information or expect a personal reply.</li>
            <li>Demo accounts never ask for passwords, payment, or personal details, and never offer prizes or "premium" upgrades. Anyone doing so — demo-labelled or not — is scamming; report them.</li>
            <li>Do not impersonate a demo account or add "(Demo)" to your own name to mislead other users about who operates your account.</li>
            <li>If you believe an account is automated but is <span className="text-white/50">not</span> labelled, tell us through the contact address below so we can check it.</li>
          </ul>
        </>
      ),
    },
    {
      id: "reporting",
      icon: Flag,
      title: "Reporting Content & Accounts",
      content: (
        <>
          <p>
            If you see a comment, post, chat message, or profile that breaks these Guidelines, report it using
            the report control where one is provided, or write to the contact address below with a link to the
            content, the username involved, and a short description of what rule it breaks. Screenshots help
            for chat, where messages may scroll away.
          </p>
          <p>
            Please report rather than retaliate: quoting or repeating harmful content to argue with it spreads
            it further. Do not use public comments or chat to post passwords, private documents, or personal
            contact details — including your own — while making a report. False or mass reporting intended to
            silence someone you disagree with is itself a violation.
          </p>
          <p>
            Reports are reviewed against these Guidelines. We may remove content, restrict an account, or take
            no action where a report does not establish a violation. We do not guarantee a personal reply to
            every report, and we will not share a reporter's identity with the reported user.
          </p>
        </>
      ),
    },
    {
      id: "moderation",
      icon: Shield,
      title: "Moderation & Enforcement",
      content: (
        <>
          <p>
            Moderators may remove or hide comments, posts, and chat messages; reset profile names, avatars, or
            bios; limit or suspend posting and chat access; and suspend or terminate accounts. Serious
            violations — threats, exploitation, doxxing, scams, malware, or repeat infringement — can lead to an
            immediate ban without a prior warning. Lesser or first-time issues are usually handled with removal
            or a warning first, but we are not obliged to warn before acting where the content itself is harmful.
          </p>
          <p>
            Enforcement considers context, severity, and history: an account that keeps breaking the rules after
            warnings should expect stronger action, and creating new accounts to evade a restriction extends the
            restriction to those accounts. Mana, ranks, and other account standing earned through manipulation
            or rule-breaking may be removed along with the content that earned them; Mana has no cash value, as
            explained in the <Link to="/terms" className={legalLinkClass}>Terms of Service</Link>.
          </p>
          <p>
            If you believe a moderation decision was a mistake, contact us with your username, what was removed
            or restricted, and why you believe it complied with these Guidelines. We will review genuine appeals,
            but appealing does not pause a restriction, and abusive or repetitive appeals may be closed without
            further reply.
          </p>
        </>
      ),
    },
    {
      id: "privacy-safety",
      icon: Lock,
      title: "Privacy & Safety in Community Spaces",
      content: (
        <>
          <p>
            Treat everything you post as public and permanent: comments and posts can be read by anyone,
            including visitors without an account, and may be quoted, screenshotted, or retained for moderation,
            security, or legal reasons even after you delete them. Never post your password, verification codes,
            payment details, or private conversations.
          </p>
          <div className="mt-5 p-4 bg-discord-500/5 border border-discord-500/10 rounded-lg">
            <p className="text-[12px] text-discord-400/60 font-normal flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>
                TenZora staff and moderators will never ask for your password or payment in comments, chat, or
                messages. Anyone who does is impersonating us — do not comply, and report the account.
              </span>
            </p>
          </div>
          <p>
            If another user makes you uncomfortable, stop engaging, use any block or mute controls available,
            and report the behaviour. If you are ever threatened or feel unsafe offline because of something
            that happened here, contact your local authorities as well as telling us.
          </p>
        </>
      ),
    },
    {
      id: "changes",
      icon: RefreshCw,
      title: "Changes to These Guidelines",
      content: (
        <>
          <p>
            As TenZora's community features grow, these Guidelines may be updated to cover new surfaces or new
            forms of abuse. Updates are reflected in the "Last updated" date at the top of this page, and
            continuing to use community features after an update means the revised Guidelines apply to your
            contributions from that point on.
          </p>
        </>
      ),
    },
  ];

  return (
    <LegalPage
      title="Community Guidelines"
      icon={Users}
      intro="How to talk about anime on TenZora without making it harder for anyone else to enjoy: what is welcome, what is not allowed, how labelled demo accounts work, and how reporting and moderation work."
      sections={sections}
      contactIntro="To report content or an account, appeal a moderation decision, or ask a question about these Community Guidelines, contact us through the following channels. Please include a link to the content and the username involved where you can."
      finalNote="These Community Guidelines apply to comments, replies, chat, community posts, Watch Together rooms, and profiles on the TenZora platform. They supplement the Terms of Service; in the event of any conflict, the Terms of Service govern."
    />
  );
}
