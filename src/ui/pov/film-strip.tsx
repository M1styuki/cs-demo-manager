import React from 'react';

// A single continuous landscape behind the three frames of the film strip.
export function FilmStrip() {
  return (
    <svg aria-hidden="true" viewBox="0 0 480 174" fill="none">
      <defs>
        <linearGradient id="dusk-sky" x2="0" y2="1">
          <stop stopColor="#3c3e70" />
          <stop offset=".36" stopColor="#7870bf" />
          <stop offset=".77" stopColor="#e99d91" />
          <stop offset="1" stopColor="#ffd695" />
        </linearGradient>
        <radialGradient id="dusk-light">
          <stop stopColor="#ffedcb" />
          <stop offset="1" stopColor="#ffb085" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="dusk-frame" x2=".85" y2="1">
          <stop stopColor="#d4f8f3" />
          <stop offset="1" stopColor="#59cbb7" />
        </linearGradient>
        <clipPath id="reel">
          <rect x="15" y="39" width="126" height="94" rx="7" />
          <rect x="152" y="31" width="176" height="110" rx="9" />
          <rect x="339" y="39" width="126" height="94" rx="7" />
        </clipPath>
      </defs>
      <g clipPath="url(#reel)">
        <path d="M10 31h462v110H10z" fill="url(#dusk-sky)" />
        <circle cx="278" cy="93" r="56" fill="url(#dusk-light)" />
        <circle cx="278" cy="93" r="16" fill="#ffeed6" />
        <path
          d="M0 86 35 68l36 12 17-6 27 12 13-4 21 3 31-11 31 14 11-2 38 13 35-5 49-22 18 4 32-17 27 9 59-5v80H0Z"
          fill="#625185"
          opacity=".53"
        />
        <path
          d="M0 91 36 79l37 7 24 12 32-7 23 8 29-10 12 6 18-4 26 6 34 9 18-5 13 1 14-8 52-15 24 9 22-16 39 6 27-9v72H0Z"
          fill="#46416d"
        />
        <path
          d="M0 94h51V76h38v26h23V90h20v25h45V99h24v10h15v7h43v-7h26V92h32v9h36V86h12V74h27v21h55V79h33v64H0Z"
          fill="#39345c"
        />
        <path
          d="M0 112h61V91h10v7h28v33h39v-16h29V83h19v-8h6v8h20v22h-11v14h24v9h31v-6h19v-8h25V88h5V62h18v24h18v40h24V98h13V80h24v25h40V85h38v59H0Z"
          fill="#23243f"
        />
        <g stroke="#292940" strokeWidth="1.2">
          <path d="M194 91V53m-8 5h16m95 21h15m-3-6 4-20m27 61V60m-7 6h15m45-5v31" />
          <path d="M194 55Q255 99 310 65Q354 86 393 62M194 60Q256 114 307 74M194 58Q153 96 85 72" />
        </g>
        <path
          d="M183 92h6v6h-6zm12 0h6v6h-6zm116-20h4v9h-4zm-45 58h6v5h-6zM75 103h9v9h-9zm310-13h5v6h-5z"
          fill="#ffbc8f"
          opacity=".76"
        />
        <path d="M12 29h130v114H12zm326 0h130v114H338z" fill="#1b1b33" fillOpacity=".52" />
      </g>
      <rect x="149" y="28" width="182" height="116" rx="11" stroke="url(#dusk-frame)" strokeWidth="2" />
      <path d="M149 78v16m182-16v16" stroke="#e3fffa" strokeWidth="4" strokeLinecap="round" />
      <circle cx="240" cy="86" r="20" fill="#171830" fillOpacity=".72" stroke="#ffffff8a" />
      <path d="m235 78 13 8-13 8Z" fill="white" />
      <g stroke="#95b1bd" opacity=".65">
        {Array.from({ length: 57 }, (_, i) => (
          <path key={i} d={'M' + (16 + 8 * i) + ' 158v' + (i % 4 === 0 ? 8 : 4)} />
        ))}
      </g>
      <path d="M213 154h54" stroke="var(--pov-accent)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
