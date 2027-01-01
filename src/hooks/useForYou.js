import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./useAuth";

// Shared For You fetch for the home row (limit 16) and /for-you page (96).
// Query key includes a watchlist signature (id:status:score) so editing the
// watchlist without changing its length still refreshes recommendations.
export function useForYou(limit = 16) {
  const { globalWatchlist } = useAuth();

  const watchlist = useMemo(
    () =>
      (globalWatchlist || []).map((item) => ({
        id: item.animeId,
        status: item.status,
        score: item.score || 0,
      })),
    [globalWatchlist]
  );

  const signature = useMemo(
    () => watchlist.map((w) => `${w.id}:${w.status}:${w.score}`).join(","),
    [watchlist]
  );

  return useQuery({
    queryKey: ["for-you", limit, signature],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/for-you", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ watchlist, limit }),
        signal,
      });
      if (!res.ok) return [];
      const json = await res.json();
      return Array.isArray(json?.recommendations) ? json.recommendations : [];
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
