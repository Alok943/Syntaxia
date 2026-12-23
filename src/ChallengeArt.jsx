import React from "react";
export function ChallengeArt() {
  return (
    <svg
      viewBox="0 0 400 315"
      aria-hidden="true"
      stroke="#111"
      strokeWidth="2.6"
      strokeLinejoin="round"
      fill="#faf6ee"
    >
      <defs>
        <g id="sx-sheet" strokeWidth="1.3">
          <path d="M65 150 186 88 336 159 215 222Z" />
        </g>
        <path
          id="sx-spark"
          d="M0 -29Q3 -3 24 0Q3 3 0 29Q-3 3 -24 0Q-3 -3 0 -29Z"
        />
      </defs>
      <path
        d="M16 25H34M25 16V34M366 290H384M375 281V299M366 25H384M375 16V34"
        fill="none"
        strokeWidth="1.5"
      />
      <g className="art1">
        <g className="part">
          <use href="#sx-sheet" y="52" />
          <path
            d="M90 215L214 274 311 224"
            fill="none"
            stroke="#3846ef"
            strokeWidth="2"
          />
        </g>
        <g className="part">
          <use href="#sx-sheet" y="9" />
          <path
            d="M90 172L214 231 311 181"
            fill="none"
            stroke="#ff681e"
            strokeWidth="2"
          />
        </g>
        <g className="part">
          <use href="#sx-sheet" y="-34" />
          <g transform="matrix(.88 .42 -.85 .44 185 70)">
            <rect width="87" height="81" fill="#90f7cd" />
            <path d="M0 81 38 35 55 50 87 18V81Z" fill="#111" />
            <circle cx="21" cy="20" r="10" />
            <path
              d="M100 7H145M100 22H145M100 37H132M100 63H145V80H100Z"
              strokeWidth="6"
            />
          </g>
        </g>
        <g className="part">
          <use href="#sx-spark" x="302" y="69" />
          <use href="#sx-spark" x="74" y="79" fill="#111" className="star" />
          <path d="M95 175V234M302 188V247" strokeDasharray="4 5" />
        </g>
      </g>
      <g className="art2">
        <g className="part">
          <path d="M48 221 188 153 354 220 213 290Z" fill="#111" />
          <path d="M48 212 188 144 354 211 213 281Z" />
        </g>
        <g className="part">
          <path d="M86 193 139 167 193 193V223L139 249 86 222Z" />
          <path d="M86 193 139 219 193 193M139 219V249" />
          <path d="M207 191 260 165 314 191V221L260 247 207 220Z" />
          <path d="M207 191 260 217 314 191M260 217V247" />
        </g>
        <g className="part">
          <path d="M144 154 200 126 256 154V218L200 245 144 218Z" />
          <path d="M144 154 200 182 256 154M200 182V245" />
          <path d="M200 182 256 154V218L200 245Z" fill="#111" />
        </g>
        <g className="part">
          <path
            d="M171 66H147Q148 106 185 106M229 66H253Q252 106 215 106"
            fill="none"
            strokeWidth="7"
          />
          <path
            fill="#ffb62d"
            d="M167 50H233Q231 108 205 116V139L222 145V152H178V145L195 139V116Q169 108 167 50Z"
          />
          <path
            d="M200 62 205 75 219 76 208 85 212 98 200 90 188 98 192 85 181 76 195 75Z"
            fill="#111"
          />
          <use href="#sx-spark" x="106" y="104" className="star" />
          <use href="#sx-spark" x="292" y="71" fill="#111" />
        </g>
      </g>
    </svg>
  );
}
