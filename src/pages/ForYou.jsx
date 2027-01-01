import Navbar from "../components/layout/Navbar";
import Footer from "../components/layout/Footer";
import AnimeCard from "../components/common/AnimeCard";
import SkeletonCard from "../components/common/SkeletonCard";
import { useForYou } from "../hooks/useForYou";

// /for-you — full For You list (View All target from the home row).
// Same recommendation engine as the row, larger limit; same card/grid
// styling as Browse. Guests get the popular+recent blend.
export default function ForYou() {
  const { data, isLoading } = useForYou(96);
  const list = data || [];

  return (
    <div className="min-h-screen bg-[#0a0a0a] font-sans text-white">
      <Navbar />
      <main className="mx-auto max-w-[1720px] px-3 pb-16 pt-20 md:px-8 md:pt-24">
        <div className="mb-5">
          <p className="font-senpai text-[10px] font-bold uppercase tracking-[0.2em] text-discord-400 md:text-xs">
            Based on your watchlist
          </p>
          <div className="mt-1 flex items-center gap-2 md:gap-3">
            <span className="h-5 w-1 shrink-0 bg-discord-500" />
            <h2 className="text-lg font-black uppercase leading-none tracking-tight text-white sm:text-xl md:text-2xl">
              For You
            </h2>
          </div>
          <p className="mt-2 text-[14px] text-white/45">
            {isLoading ? "Loading…" : `${list.length} titles picked for you`}
          </p>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 gap-x-5 gap-y-10 opacity-40 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 32 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : list.length > 0 ? (
          <div className="grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {list.map((anime) => (
              <div key={anime.id} className="relative min-w-0 text-center [&_h3]:!text-center">
                <AnimeCard anime={anime} variant="anixo" />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-12 font-senpai text-textMuted">
            <p className="border border-white/10 px-6 py-2 text-center text-xs font-bold uppercase leading-relaxed tracking-widest">
              No Data Available
            </p>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
