import { useEffect, useState } from "react";

// Faded per-anime banner layer for homepage list rows.
// Absolute background only: it must never affect layout, spacing, or clicks.
// Fallback chain: bannerImage -> cover extraLarge -> large -> medium, so a
// failed banner CDN load still shows artwork instead of a blank row.
export default function ListRowBanner({ anime }) {
  const candidates = [
    anime?.bannerImage,
    anime?.coverImage?.extraLarge,
    anime?.coverImage?.large,
    anime?.coverImage?.medium,
  ].filter((v, i, a) => v && a.indexOf(v) === i);
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [anime?.id, anime?.bannerImage]);
  const src = candidates[idx];
  if (!src) return null;
  return (
    <div
      aria-hidden="true"
      className="list-row-banner pointer-events-none absolute inset-0 z-0 select-none overflow-hidden"
    >
      <img
        key={src}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setIdx(i => i + 1)}
        className="h-full w-full object-cover object-right opacity-30 transition-all duration-300 [mask-image:linear-gradient(to_left,black_5%,transparent_70%)] [-webkit-mask-image:linear-gradient(to_left,black_5%,transparent_70%)] group-hover:scale-105 group-hover:opacity-50"
      />
    </div>
  );
}
