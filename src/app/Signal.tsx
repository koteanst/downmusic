import { memo } from "react";

export const Signal = memo(function Signal() {
  return (
    <svg className="signal" viewBox="0 0 640 180" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="tide">
          <stop stopColor="#997fff" stopOpacity="0" />
          <stop offset=".42" stopColor="#9b7aff" />
          <stop offset=".75" stopColor="#57eeff" />
          <stop offset="1" stopColor="#7972ff" />
        </linearGradient>
      </defs>
      {Array.from({ length: 42 }, (_, i) => (
        <path
          key={i}
          stroke="url(#tide)"
          fill="none"
          strokeWidth=".95"
          opacity={0.34 + i / 85}
          d={`M0 94 C156 ${18 + i * 4} 170 ${190 - i * 5} 288 ${107 + i} S429 ${-109 + i * 6} 516 ${69 + i * 2} S624 ${178 - i * 5} 692 66`}
        />
      ))}
    </svg>
  );
});

const icons = {
  general: "M3 11l9-8 9 8M5 10v11h5v-7h4v7h5V10",
  updates: "M20 4v6h-6M4 20v-6h6M4 10a8 8 0 0 1 16 0M20 14a8 8 0 0 1-16 0",
  settings: "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  done: "M4 12l5 5 11-11",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2",
  retry: "M4 4v6h6M4 10a8 8 0 1 1 1 7",
  musicbrainz: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  sources: "M5 6h14M5 12h14M5 18h14M3 6h.01M3 12h.01M3 18h.01",
  downloads: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  analysis: "M3 11v2m3-6v10m3-14v18m3-14v10m3-12v14m3-9v4m3-6v8",
  library: "M4 4v16M9 4v16M14 5l5 14",
  spotify: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 9q6-2 12 1M7 12q5-1.6 10 .8M8 15q4-1 8 .5",
  jamendo: "M9 17V6l11-2v11M9 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M20 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  journal: "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5",
  folder: "M3 6h7l2 2h9v12H3Z",
};
export function Icon({ id }: { id: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[id]} />
    </svg>
  );
}
