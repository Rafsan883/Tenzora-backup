import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Mail, Shield } from "lucide-react";
import Navbar from "../layout/Navbar";
import Footer from "../layout/Footer";

// Shared shell for TenZora's legal / policy pages. The markup and classes
// intentionally mirror src/pages/TermsOfService.jsx so every policy page
// looks and behaves the same: breadcrumb, header, table of contents,
// numbered sections, contact block, and a closing note.
export const LEGAL_LAST_UPDATED = "January 1, 2027";

export const legalLinkClass =
  "text-discord-500/70 hover:text-discord-400 transition";
export const legalListClass =
  "list-disc list-inside space-y-2.5 text-white/40 mt-4";
export const legalOrderedListClass =
  "list-decimal list-inside space-y-2.5 text-white/40 mt-4";

const RELATED = [
  { name: "Terms of Service", path: "/terms" },
  { name: "Privacy Policy", path: "/privacy" },
  { name: "Cookie Policy", path: "/cookies" },
  { name: "Community Guidelines", path: "/guidelines" },
  { name: "DMCA Policy", path: "/dmca" },
];

export default function LegalPage({
  title,
  intro,
  icon,
  sections,
  contactIntro,
  finalNote,
}) {
  const HeaderIcon = icon;
  useEffect(() => {
    document.title = `${title} | TenZora`;
    window.scrollTo(0, 0);
  }, [title]);

  return (
    <div className="min-h-screen text-white">
      <Navbar />

      <main className="max-w-[900px] mx-auto px-4 md:px-8 pt-28">
        {/* Header */}
        <div className="mb-12">
          <div className="flex items-center gap-2 text-[11px] font-normal text-white/30 uppercase tracking-widest mb-6">
            <Link to="/home" className="hover:text-white transition">Home</Link>
            <ChevronRight size={12} />
            <span className="text-white/50">{title}</span>
          </div>

          <div className="flex items-center gap-4 mb-4">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-discord-600/20 to-discord-900/20 border border-discord-500/10 flex items-center justify-center">
              <HeaderIcon size={24} className="text-discord-500" />
            </div>
            <div>
              <h1 className="text-[28px] md:text-[36px] font-semibold tracking-tight leading-tight">
                {title}
              </h1>
              <p className="text-[12px] text-white/30 font-normal mt-1">
                Last updated: {LEGAL_LAST_UPDATED}
              </p>
            </div>
          </div>

          <p className="text-[14px] text-white/40 leading-relaxed max-w-[700px] font-normal">
            {intro}
          </p>

          {/* Related policies */}
          <nav aria-label="Related policies" className="flex flex-wrap gap-2 mt-6">
            {RELATED.map((item) => (
              <Link
                key={item.path}
                to={item.path}
                className="text-[11px] font-normal text-white/40 bg-white/[0.03] border border-white/15 px-3 py-1.5 rounded-[3px] hover:text-white hover:bg-white/[0.06] transition-all"
              >
                {item.name}
              </Link>
            ))}
          </nav>
        </div>

        {/* Table of Contents */}
        <div className="mb-12 p-5 bg-white/[0.02] border border-white/15 rounded-xl">
          <h2 className="text-[11px] font-medium uppercase tracking-widest text-white/40 mb-4">Table of Contents</h2>
          <nav className="space-y-2.5 columns-1 sm:columns-2">
            {sections.map((section, i) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="flex items-center gap-3 text-[13px] font-normal text-white/35 hover:text-white/70 transition-all group break-inside-avoid"
              >
                <span className="text-[11px] font-mono text-white/15 group-hover:text-discord-500/70 transition w-6">{String(i + 1).padStart(2, "0")}.</span>
                {section.title}
              </a>
            ))}
            <a href="#contact" className="flex items-center gap-3 text-[13px] font-normal text-white/35 hover:text-white/70 transition-all group break-inside-avoid">
              <span className="text-[11px] font-mono text-white/15 group-hover:text-discord-500/70 transition w-6">{String(sections.length + 1).padStart(2, "0")}.</span>
              Contact Information
            </a>
          </nav>
        </div>

        {/* Sections */}
        <div className="space-y-14">
          {sections.map((section, i) => {
            const Icon = section.icon;
            return (
              <section key={section.id} id={section.id} className="scroll-mt-28">
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-8 h-8 rounded-lg bg-white/[0.03] border border-white/15 flex items-center justify-center shrink-0">
                    <Icon size={16} className="text-discord-500/50" />
                  </div>
                  <h2 className="text-[18px] md:text-[22px] font-medium tracking-tight text-white/80">
                    <span className="text-white/15 font-mono text-[14px] mr-3">{String(i + 1).padStart(2, "0")}.</span>
                    {section.title}
                  </h2>
                </div>
                <div className="pl-11 space-y-4 text-[13px] md:text-[14px] text-white/40 leading-[1.85] font-normal">
                  {section.content}
                </div>
              </section>
            );
          })}

          {/* Contact Section */}
          <section id="contact" className="scroll-mt-28">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-8 h-8 rounded-lg bg-white/[0.03] border border-white/15 flex items-center justify-center shrink-0">
                <Mail size={16} className="text-discord-500/50" />
              </div>
              <h2 className="text-[18px] md:text-[22px] font-medium tracking-tight text-white/80">
                <span className="text-white/15 font-mono text-[14px] mr-3">{String(sections.length + 1).padStart(2, "0")}.</span>
                Contact Information
              </h2>
            </div>
            <div className="pl-11">
              <p className="text-[13px] md:text-[14px] text-white/40 leading-[1.85] font-normal mb-6">
                {contactIntro}
              </p>

              <div className="p-6 bg-gradient-to-br from-white/[0.03] to-white/[0.01] border border-white/15 rounded-xl space-y-4">
                <div className="flex items-center gap-3">
                  <Mail size={18} className="text-discord-500/60" />
                  <div>
                    <p className="text-[10px] font-normal uppercase tracking-widest text-white/30 mb-1">General Inquiries</p>
                    <a href="mailto:contact@tenzora.top" className="text-[15px] font-normal text-white/70 hover:text-discord-500 transition">
                      contact@tenzora.top
                    </a>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Shield size={18} className="text-discord-500/60" />
                  <div>
                    <p className="text-[10px] font-normal uppercase tracking-widest text-white/30 mb-1">DMCA &amp; Copyright</p>
                    <a href="mailto:dmca@tenzora.top" className="text-[15px] font-normal text-white/70 hover:text-discord-500 transition">
                      dmca@tenzora.top
                    </a>
                  </div>
                </div>
              </div>

              <p className="text-[12px] text-white/25 mt-4 italic font-normal">
                We aim to respond to all inquiries within 48 to 72 business hours.
                Please include a clear subject line and relevant details to ensure a timely response.
                Never send your password to us — we will never ask for it.
              </p>
            </div>
          </section>
        </div>

        {/* Final Note */}
        <div className="mt-16 pt-8 border-t border-white/15 text-center">
          <p className="text-[11px] text-white/20 font-normal max-w-[650px] mx-auto leading-relaxed">
            {finalNote}
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}
