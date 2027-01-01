import AnimeRow from "./AnimeRow";
import { useForYou } from "../../hooks/useForYou";

// "For You" homepage row: personalized from the user's watchlist against
// the SEO catalog pools served by the /api/for-you Pages Function.
// Guests get a popular+recent blend. Fail-soft: on any error or empty
// result the row renders nothing — the homepage never breaks.
// View All uses AnimeRow's built-in link — identical style to
// Newest / Popular / Top Rated.
export default function ForYouRow() {
  const { data, isLoading } = useForYou(16);

  if (!isLoading && (!data || data.length === 0)) return null;

  return (
    <AnimeRow
      title="For You"
      subtitle="Based on your watchlist"
      data={data || []}
      isLoading={isLoading}
      limit={16}
      viewAllLink="/for-you"
      cardVariant="anixo"
    />
  );
}
