import React from "react";

export function PaperPlane({ sent }) {
  return (
    <svg
      viewBox="0 0 400 290"
      fill="none"
      stroke="#101010"
      strokeWidth="3"
      strokeLinejoin="round"
    >
      <path
        d="M10 257C95 293 152 197 90 194S79 307 200 196"
        stroke="#faf6ee"
        strokeWidth="2"
        strokeDasharray="7 7"
      />
      <g className={sent ? "plane sent" : "plane"}>
        <path
          d="M42 125 364 27 270 252 197 192 137 239 138 154Z"
          fill="#3846ef"
        />
        <path d="M34 114 358 17 134 149Z" fill="#faf6ee" />
        <path d="M134 149 358 17 139 225Z" fill="#cbbaff" />
        <path d="M139 225 169 160 208 176Z" fill="#ff620e" />
        <path d="M169 160 358 17 266 242Z" fill="#faf6ee" />
        <path d="M169 160 358 17 227 207Z" fill="#cbbaff" />
        <path
          d="M4 3h10l30 24H34zM44 3H34L4 27h10z"
          transform="translate(250 179) rotate(-53) scale(.83)"
        />
      </g>
      <path
        className="pass-star"
        fill="#90f7cd"
        d="M103 8Q106 45 143 48Q106 51 103 88Q100 51 63 48Q100 45 103 8Z"
      />
      <path
        className="pass-star"
        fill="#ff620e"
        d="M345 180Q347 208 375 210Q347 212 345 240Q343 212 315 210Q343 208 345 180Z"
      />
    </svg>
  );
}

export function RuleSheet() {
  return (
    <svg
      viewBox="0 0 400 320"
      fill="none"
      stroke="#101010"
      strokeWidth="3"
      strokeLinejoin="round"
    >
      <g className="pass-arrival">
        <rect
          x="98"
          y="36"
          width="210"
          height="262"
          rx="12"
          transform="rotate(9 203 167)"
          fill="#3846ef"
        />
        <rect x="89" y="32" width="210" height="262" rx="12" fill="#cbbaff" />
        <g transform="rotate(-9 190 150)">
          <rect x="80" y="20" width="210" height="262" rx="12" fill="#faf6ee" />
          <path d="M105 48h12l34 26h-12zM151 48h-12l-34 26h12z" />
          <path d="M105 96h158" />
          {[0, 1, 2].map((i) => (
            <g key={i} transform={`translate(107 ${119 + i * 51})`}>
              <rect width="27" height="27" rx="5" fill="#90f7cd" />
              <path
                className="rule-check"
                d="m6 12 7 8L29 1"
                strokeLinecap="round"
                strokeWidth="4"
                style={{ animationDelay: `${0.58 + i * 0.18}s` }}
              />
              <path d="M44 6h107M44 20h75" strokeWidth="5" />
            </g>
          ))}
        </g>
      </g>
      <g transform="translate(290 222) rotate(34)">
        <rect x="-16" y="-101" width="32" height="162" rx="5" fill="#ff620e" />
        <path d="M-16 61 0 99 16 61Z" fill="#faf6ee" />
        <path d="m0 99-6-15H6Z" fill="#101010" />
        <path d="M-16-80h32v12h-32z" fill="#90f7cd" />
        <path d="M0-68V61" />
      </g>
      <path
        className="pass-star"
        fill="#ff620e"
        d="M62 97Q64 127 94 129Q64 131 62 161Q60 131 30 129Q60 127 62 97Z"
      />
    </svg>
  );
}
