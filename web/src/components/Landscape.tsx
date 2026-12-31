import { memo } from "react";
// Deterministic ridgelines keep the server and client artwork identical.
function noise(i: number) {
  const n = Math.sin(i * 31.17) * 3917.37;
  return n - Math.floor(n);
}
function ridge(layer: number, x: number) {
  const slope = Math.abs(x - 390) / 390;
  return (
    114 +
    layer * 13 -
    (44 + layer * 3) * slope +
    Math.sin(x / 65 + layer * 3) * 16 +
    Math.sin(x / 29 + layer) * 6 +
    Math.sin(x / 11 + layer) * 2 +
    noise(Math.floor(x / 3) + layer) * 4
  );
}
export const Landscape = memo(function Landscape() {
  return (
    <svg
      aria-hidden="true"
      className="landscape"
      viewBox="0 0 780 210"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <radialGradient id="dawn">
          <stop stopColor="#ffcfa5" />
          <stop offset=".45" stopColor="#ffe3d6" />
          <stop offset="1" stopColor="#bcb1ff" stopOpacity=".35" />
        </radialGradient>
        <linearGradient id="sunrise" x2="0" y2="1">
          <stop stopColor="#ff966b" />
          <stop offset="1" stopColor="#ffdda1" />
        </linearGradient>
        <filter id="paper">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".68"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
        <path
          id="pine"
          d="M0 0 -2 9 -1 8 -4 15 -2 14 -6 22 -3 21 -8 29 -1 27V32H1V27L8 29 3 21 6 22 2 14 4 15 1 8 2 9Z"
        />
      </defs>
      <ellipse cx="388" cy="97" rx="382" ry="159" fill="url(#dawn)" />
      <circle cx="394" cy="90" r="45" fill="url(#sunrise)" />
      {[32, 54, 73, 79, 94].map((y, i) => (
        <ellipse
          key={y}
          cx={[183, 510, 274, 300, 467][i]}
          cy={y}
          fill="#fff"
          opacity=".43"
          rx={110 - i * 8}
          ry={i % 2 ? 1.4 : 2.2}
        />
      ))}
      {["#ccc0ee", "#af9ede", "#9081ce", "#7268bf", "#5148a3", "#343373"].map((fill, l) => (
        <g key={fill} fill={fill}>
          <path
            d={
              "M0 215 " +
              Array.from(
                { length: 261 },
                (_, i) => "L" + i * 3 + " " + ridge(l, i * 3).toFixed(1),
              ).join(" ") +
              " L780 215Z"
            }
          />
          {l > 2 &&
            Array.from({ length: 155 }, (_, i) => {
              const x = i * 5 + noise(i) * 4;
              const size = (0.1 + noise(i + l) * 0.95) * (l - 2) * (0.13 + Math.abs(x - 380) / 550);
              return (
                <use
                  key={i}
                  href="#pine"
                  transform={
                    "translate(" +
                    x.toFixed(1) +
                    " " +
                    (ridge(l, x) - size * 25).toFixed(1) +
                    ") scale(" +
                    size.toFixed(2) +
                    ")"
                  }
                />
              );
            })}
        </g>
      ))}
      {[
        [285, 62, 1],
        [309, 48, 0.68],
        [258, 56, 0.56],
        [479, 31, 0.65],
        [500, 38, 0.45],
      ].map(([x, y, z]) => (
        <path
          key={x}
          d="M-9-3Q-3-3 0 2Q3-3 10-4Q4-1 0 5Q-4 0-9-3"
          transform={"translate(" + x + " " + y + ") scale(" + z + ")"}
          fill="#514771"
        />
      ))}
      <rect width="100%" height="100%" filter="url(#paper)" opacity=".18" />
    </svg>
  );
});
