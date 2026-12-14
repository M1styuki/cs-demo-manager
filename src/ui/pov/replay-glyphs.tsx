import React from 'react';
import type { Utility } from 'csdm/common/pov';

export function EliminationIcon({ death = false, size = 18 }: { death?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true" viewBox="0 0 20 20">
      {death ? (
        <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <circle cx="10" cy="10" r="7.7" />
          <path d="m7.3 7.3 5.4 5.4m0-5.4-5.4 5.4" />
        </g>
      ) : (
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M10 1.6c-4.55 0-8 3.1-8 7.25 0 3.2 1.63 4.88 4 5.81l.37 2.54c.1.64.54 1 1.16 1h.66v-2.38h1.2v2.38h1.22v-2.38h1.2v2.38h.66c.62 0 1.06-.36 1.16-1l.37-2.54c2.37-.93 4-2.61 4-5.81 0-4.15-3.45-7.25-8-7.25Zm-5.44 7c0-1.12.84-1.6 1.67-1.21l2.64 1.16c.28 2.16-.85 3.06-2.27 2.86-1.26-.18-2.04-1.31-2.04-2.81Zm10.88 0c0-1.12-.84-1.6-1.67-1.21l-2.64 1.16c-.28 2.16.85 3.06 2.27 2.86 1.26-.18 2.04-1.31 2.04-2.81ZM10 11l-1.27 2.6h2.54Z"
        />
      )}
    </svg>
  );
}

export function ObjectiveIcon({ explode = false, size = 18 }: { explode?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">
      {explode ? (
        <path
          fillRule="evenodd"
          d="m10 0 1.8 5.3L17.6 2l-1.8 6.2 4.2 2-5 1.5 2.3 6-5.6-3-1.7 5.2-2-5.3L2.3 18l2-6.1L0 10l4.5-2L2 2.2l6.1 3.1ZM10 6l-1.4 2.7L6 10l2.6 1.4L10 14l1.3-2.6L14 10l-2.7-1.3Z"
        />
      ) : (
        <g>
          <path
            d="M10 4.1 13.1 1l3.2 3.2-3 3.1ZM16.9.4v1.7m1.1.4 1-1m-.9 2.6h1.5"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <path
            fillRule="evenodd"
            d="M8.5 4a7.4 7.4 0 1 1 0 14.8A7.4 7.4 0 1 1 8.5 4ZM7.6 6.8h1.8V11l3 1.8-.9 1.5-3.9-2.2Z"
          />
        </g>
      )}
    </svg>
  );
}

export const utilityColor: Record<Utility, string> = {
  smoke: '#b8d9f3',
  flash: '#fff4b2',
  frag: '#ff8977',
  fire: '#ffab57',
  decoy: '#c1adff',
};

export function UtilitySymbol({ kind }: { kind: Utility }) {
  return (
    <g fill="none" stroke={utilityColor[kind]} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      {kind === 'smoke' ? (
        <path d="M-3.6 3.5a2.6 2.6 0 0 1-.6-5.1A3.7 3.7 0 0 1 3-2.1a2.9 2.9 0 0 1 .3 5.6Z" />
      ) : kind === 'flash' ? (
        <path
          fill={utilityColor.flash}
          stroke="none"
          d="M0-6.7 1.45-1.8 6.3 0 1.45 1.8 0 6.7-1.45 1.8-6.3 0-1.45-1.8Z"
        />
      ) : kind === 'fire' ? (
        <path d="M-.9-5.4C1-5.1 2.7-2.6 2-.5l2.1-1.3C5.8 1.7 3.5 5 0 5c-3.6 0-5.5-3.5-3.4-6.7C-2.1-3-1-3.8-.9-5.4Z" />
      ) : kind === 'frag' ? (
        <path d="m0-5 1.6 2.9L5-3 3.2.5 5 4l-3.3-.7L0 5.5l-1.7-2.2L-5 4-3.2.5-5-3l3.4.9Z" />
      ) : (
        <path d="M-4-4Q-8 0-4 4m8-8Q8 0 4 4M-1.5-1.8q-2 1.8 0 3.6m3-3.6q2 1.8 0 3.6" />
      )}
    </g>
  );
}
