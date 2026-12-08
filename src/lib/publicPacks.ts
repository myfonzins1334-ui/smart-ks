export interface PublicPack {
  id: string;
  label: string;
  path: string;
  category: "featured" | "country";
}

export const PUBLIC_PACKS: PublicPack[] = [
  { id: "albanian", label: "Shqip", path: "languages/sqi.m3u", category: "featured" },
  { id: "sports", label: "Sports", path: "categories/sports.m3u", category: "featured" },
  { id: "movies", label: "Movies", path: "categories/movies.m3u", category: "featured" },
  { id: "news", label: "News", path: "categories/news.m3u", category: "featured" },
  { id: "music", label: "Music", path: "categories/music.m3u", category: "featured" },
  { id: "de", label: "Germany", path: "countries/de.m3u", category: "country" },
  { id: "uk", label: "UK", path: "countries/uk.m3u", category: "country" },
  { id: "us", label: "USA", path: "countries/us.m3u", category: "country" },
  { id: "it", label: "Italy", path: "countries/it.m3u", category: "country" },
  { id: "tr", label: "Turkey", path: "countries/tr.m3u", category: "country" },
  { id: "fr", label: "France", path: "countries/fr.m3u", category: "country" },
  { id: "ch", label: "Switzerland", path: "countries/ch.m3u", category: "country" },
];
