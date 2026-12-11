/**
 * Colourful 3D-style cartoon illustrations (inline SVG, no image downloads) for the homepage
 * "how shopping and delivery works" steps. Soft gradients + highlights + contact shadows give depth.
 */
import type { ReactNode } from "react";

function Art({ id, children, label }: { id: string; children: ReactNode; label: string }) {
  return <svg className="delivery-art" viewBox="0 0 240 200" role="img" aria-label={label} data-art={id}>
    <defs>
      <radialGradient id={`${id}-glow`} cx="50%" cy="55%" r="55%"><stop offset="0" stopColor="#fff" stopOpacity=".95" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      <radialGradient id={`${id}-shadow`} cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#0b3b2a" stopOpacity=".28" /><stop offset="1" stopColor="#0b3b2a" stopOpacity="0" /></radialGradient>
      <linearGradient id={`${id}-green`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3ccf6e" /><stop offset="1" stopColor="#13853b" /></linearGradient>
      <linearGradient id={`${id}-greenDark`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1a9a47" /><stop offset="1" stopColor="#0c5f2a" /></linearGradient>
      <linearGradient id={`${id}-red`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ff6b6b" /><stop offset="1" stopColor="#d7262e" /></linearGradient>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffd25e" /><stop offset="1" stopColor="#f29e1a" /></linearGradient>
      <linearGradient id={`${id}-blue`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5cc8ff" /><stop offset="1" stopColor="#1d7fe0" /></linearGradient>
      <linearGradient id={`${id}-steel`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f4f7fb" /><stop offset="1" stopColor="#c6d0dc" /></linearGradient>
      <linearGradient id={`${id}-dark`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3b4a5c" /><stop offset="1" stopColor="#1d2733" /></linearGradient>
      <linearGradient id={`${id}-box`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e9b878" /><stop offset="1" stopColor="#c98d48" /></linearGradient>
      <linearGradient id={`${id}-boxSide`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d39a55" /><stop offset="1" stopColor="#a96f30" /></linearGradient>
      <linearGradient id={`${id}-skin`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f2c29b" /><stop offset="1" stopColor="#d99a6c" /></linearGradient>
    </defs>
    <circle cx="120" cy="104" r="92" fill={`url(#${id}-glow)`} />
    <ellipse cx="120" cy="178" rx="84" ry="12" fill={`url(#${id}-shadow)`} />
    {children}
  </svg>;
}

/** Step 1: browsing GramerBazaar on a laptop and a phone. */
export function BrowseArt({ label }: { label: string }) {
  const id = "dsa1";
  return <Art id={id} label={label}>
    {/* laptop */}
    <path d="M44 150h132l14 18H30z" fill={`url(#${id}-steel)`} />
    <path d="M30 168h160v5a4 4 0 0 1-4 4H34a4 4 0 0 1-4-4z" fill="#9aa8b8" />
    <rect x="52" y="52" width="116" height="98" rx="8" fill={`url(#${id}-dark)`} />
    <rect x="58" y="58" width="104" height="86" rx="4" fill="#fff" />
    <rect x="58" y="58" width="104" height="16" rx="4" fill={`url(#${id}-green)`} />
    <circle cx="66" cy="66" r="3" fill="#fff" opacity=".9" />
    <rect x="74" y="63" width="54" height="6" rx="3" fill="#fff" opacity=".85" />
    {[0, 1, 2].map((i) => <g key={i}>
      <rect x={63 + i * 33} y={80} width={28} height={26} rx="4" fill={["#ffe1d6", "#d8f5e1", "#fff1c7"][i]} />
      <circle cx={77 + i * 33} cy={92} r="7" fill={[`url(#${id}-red)`, `url(#${id}-green)`, `url(#${id}-gold)`][i]} />
      <rect x={63 + i * 33} y={110} width={22} height={4} rx="2" fill="#c9d3de" />
      <rect x={63 + i * 33} y={117} width={14} height={4} rx="2" fill="#16833b" />
    </g>)}
    <rect x="63" y="128" width="94" height="10" rx="5" fill="#eef3f8" />
    {/* phone */}
    <g transform="rotate(-8 176 118)">
      <rect x="150" y="70" width="52" height="94" rx="10" fill={`url(#${id}-dark)`} />
      <rect x="155" y="78" width="42" height="76" rx="5" fill="#fff" />
      <rect x="155" y="78" width="42" height="12" rx="5" fill={`url(#${id}-green)`} />
      <rect x="159" y="95" width="16" height="18" rx="3" fill="#ffe1d6" />
      <rect x="178" y="95" width="16" height="18" rx="3" fill="#d8f5e1" />
      <rect x="159" y="117" width="16" height="18" rx="3" fill="#fff1c7" />
      <rect x="178" y="117" width="16" height="18" rx="3" fill="#dceeff" />
      <rect x="160" y="140" width="32" height="8" rx="4" fill={`url(#${id}-red)`} />
      <path d="M154 74h22" stroke="#fff" strokeOpacity=".35" strokeWidth="3" strokeLinecap="round" />
    </g>
    {/* magnifier */}
    <g transform="translate(26 34)">
      <circle cx="22" cy="22" r="17" fill="#eaf7ff" stroke={`url(#${id}-blue)`} strokeWidth="7" />
      <path d="M14 16a10 10 0 0 1 10-6" stroke="#fff" strokeWidth="4" strokeLinecap="round" fill="none" />
      <path d="M35 35l14 14" stroke={`url(#${id}-gold)`} strokeWidth="9" strokeLinecap="round" />
    </g>
    <path d="M196 40l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#ffc83d" />
  </Art>;
}

/** Step 2: shopping cart and checkout. */
export function OrderArt({ label }: { label: string }) {
  const id = "dsa2";
  return <Art id={id} label={label}>
    {/* parcels in the cart */}
    <rect x="70" y="72" width="40" height="36" rx="4" fill={`url(#${id}-box)`} />
    <rect x="86" y="72" width="8" height="36" fill="#f4d9a8" opacity=".8" />
    <rect x="104" y="56" width="44" height="52" rx="5" fill={`url(#${id}-red)`} />
    <path d="M114 56v-8a12 12 0 0 1 24 0v8" stroke="#b81d25" strokeWidth="5" fill="none" strokeLinecap="round" />
    <circle cx="126" cy="80" r="9" fill="#fff" opacity=".9" />
    <path d="M122 80l3 3 6-6" stroke="#d7262e" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="140" y="80" width="30" height="28" rx="4" fill={`url(#${id}-gold)`} />
    {/* cart */}
    <path d="M30 58h20l18 66h94l14-46" stroke={`url(#${id}-greenDark)`} strokeWidth="9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M58 104h114l-6 20H66z" fill={`url(#${id}-green)`} />
    <path d="M64 108h102" stroke="#fff" strokeOpacity=".45" strokeWidth="4" strokeLinecap="round" />
    <circle cx="80" cy="150" r="13" fill={`url(#${id}-dark)`} /><circle cx="80" cy="150" r="5" fill="#c6d0dc" />
    <circle cx="152" cy="150" r="13" fill={`url(#${id}-dark)`} /><circle cx="152" cy="150" r="5" fill="#c6d0dc" />
    <path d="M70 124h92" stroke={`url(#${id}-greenDark)`} strokeWidth="7" strokeLinecap="round" />
    {/* checkout badge */}
    <g transform="translate(168 28)">
      <circle cx="24" cy="24" r="24" fill={`url(#${id}-blue)`} />
      <circle cx="24" cy="24" r="24" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="3" />
      <path d="M13 25l7 7 15-15" stroke="#fff" strokeWidth="6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <path d="M38 34l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#ffc83d" />
  </Art>;
}

/** Step 3: the seller packing the order carefully. */
export function PackArt({ label }: { label: string }) {
  const id = "dsa3";
  return <Art id={id} label={label}>
    {/* open box */}
    <path d="M60 98l60 22 60-22v58l-60 22-60-22z" fill={`url(#${id}-box)`} />
    <path d="M120 120v58l60-22V98z" fill={`url(#${id}-boxSide)`} />
    <path d="M60 98l60-20 60 20-60 22z" fill="#8a5a24" />
    {/* items inside */}
    <rect x="86" y="70" width="24" height="34" rx="5" fill={`url(#${id}-gold)`} />
    <rect x="86" y="70" width="24" height="9" rx="3" fill="#b9741a" />
    <path d="M112 92c8-26 30-30 46-18-6 12-22 18-46 18z" fill={`url(#${id}-red)`} />
    <path d="M118 88c10-12 22-15 34-12" stroke="#ffd25e" strokeWidth="3" fill="none" strokeDasharray="4 4" />
    <rect x="128" y="74" width="20" height="26" rx="4" fill={`url(#${id}-green)`} transform="rotate(14 138 87)" />
    {/* flaps */}
    <path d="M60 98l-22 18 60 22 22-18z" fill="#dba765" />
    <path d="M180 98l22 18-60 22-22-18z" fill="#c48a47" />
    <path d="M78 140l42 16" stroke="#f7e2bd" strokeWidth="10" opacity=".75" />
    {/* GramerBazaar green tape roll */}
    <g transform="translate(176 132)">
      <circle cx="18" cy="18" r="17" fill={`url(#${id}-green)`} />
      <circle cx="18" cy="18" r="8" fill="#fff" />
      <path d="M2 22h-18" stroke="#2fbf62" strokeWidth="8" />
    </g>
    {/* checklist */}
    <g transform="translate(22 36) rotate(-8)">
      <rect width="44" height="56" rx="6" fill="#fff" stroke="#d5dee8" strokeWidth="2" />
      <rect x="14" y="-5" width="16" height="9" rx="3" fill={`url(#${id}-blue)`} />
      {[0, 1, 2].map((i) => <g key={i}><circle cx="11" cy={16 + i * 13} r="4" fill="#16833b" /><rect x="19" y={13 + i * 13} width="18" height="5" rx="2.5" fill="#c9d3de" /></g>)}
    </g>
    <path d="M200 46l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#ffc83d" />
    <path d="M44 120l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#ff8f8f" />
  </Art>;
}

/** Step 4: fast delivery by motorbike and van. */
export function DeliveryArt({ label }: { label: string }) {
  const id = "dsa4";
  return <Art id={id} label={label}>
    {/* road */}
    <path d="M10 170h220" stroke="#c6d0dc" strokeWidth="4" strokeLinecap="round" strokeDasharray="14 10" />
    {/* van in the back */}
    <g transform="translate(120 66) scale(.72)">
      <path d="M8 30h84v60H8z" fill={`url(#${id}-steel)`} />
      <path d="M92 44h30l22 22v24H92z" fill={`url(#${id}-green)`} />
      <path d="M98 50h20l14 16H98z" fill="#bfe8ff" />
      <rect x="16" y="46" width="60" height="22" rx="4" fill={`url(#${id}-green)`} />
      <circle cx="36" cy="92" r="12" fill={`url(#${id}-dark)`} /><circle cx="36" cy="92" r="5" fill="#c6d0dc" />
      <circle cx="116" cy="92" r="12" fill={`url(#${id}-dark)`} /><circle cx="116" cy="92" r="5" fill="#c6d0dc" />
    </g>
    {/* speed lines */}
    <path d="M14 104h34M6 120h30M18 136h26" stroke="#9fd8b4" strokeWidth="5" strokeLinecap="round" />
    {/* motorbike */}
    <circle cx="74" cy="152" r="18" fill={`url(#${id}-dark)`} /><circle cx="74" cy="152" r="7" fill="#c6d0dc" />
    <circle cx="150" cy="152" r="18" fill={`url(#${id}-dark)`} /><circle cx="150" cy="152" r="7" fill="#c6d0dc" />
    <path d="M74 152l26-30h40l10 30" stroke="#3b4a5c" strokeWidth="7" fill="none" strokeLinejoin="round" />
    <path d="M92 120h56c6 0 10 6 8 12l-4 10H96z" fill={`url(#${id}-red)`} />
    <path d="M96 124h50" stroke="#fff" strokeOpacity=".5" strokeWidth="3" strokeLinecap="round" />
    <path d="M144 112l14-10" stroke="#3b4a5c" strokeWidth="6" strokeLinecap="round" />
    {/* delivery box on the back */}
    <rect x="54" y="88" width="42" height="36" rx="6" fill={`url(#${id}-green)`} />
    <rect x="54" y="88" width="42" height="9" rx="4" fill="#0c5f2a" />
    <path d="M67 106h16v10H67z" fill="#fff" opacity=".9" />
    {/* rider */}
    <path d="M104 118c2-16 10-26 22-26 8 0 12 8 10 16l-6 12z" fill={`url(#${id}-green)`} />
    <circle cx="128" cy="78" r="13" fill={`url(#${id}-skin)`} />
    <path d="M114 76a14 14 0 0 1 28-2v4h-28z" fill={`url(#${id}-red)`} />
    <path d="M116 70a12 10 0 0 1 14-6" stroke="#fff" strokeOpacity=".6" strokeWidth="3" fill="none" strokeLinecap="round" />
    <path d="M132 104l14 6" stroke={`url(#${id}-skin)`} strokeWidth="7" strokeLinecap="round" />
    <path d="M186 40l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#ffc83d" />
  </Art>;
}

/** Step 5: the customer receives the parcel happily. */
export function ReceiveArt({ label }: { label: string }) {
  const id = "dsa5";
  return <Art id={id} label={label}>
    {/* door */}
    <rect x="128" y="34" width="72" height="140" rx="6" fill="#f3e4cf" />
    <rect x="136" y="42" width="56" height="132" rx="4" fill={`url(#${id}-greenDark)`} />
    <rect x="144" y="52" width="40" height="44" rx="3" fill="#1fa154" opacity=".6" />
    <rect x="144" y="104" width="40" height="58" rx="3" fill="#1fa154" opacity=".6" />
    <circle cx="182" cy="112" r="4" fill={`url(#${id}-gold)`} />
    {/* customer */}
    <path d="M62 176c0-38 14-60 36-60s36 22 36 60z" fill={`url(#${id}-red)`} />
    <path d="M78 130c8 12 32 12 40 0" stroke="#ffd25e" strokeWidth="4" fill="none" />
    <circle cx="98" cy="90" r="22" fill={`url(#${id}-skin)`} />
    <path d="M74 88c0-18 12-26 24-26 14 0 24 9 24 24-6-8-18-12-30-10-8 2-14 6-18 12z" fill="#2b2118" />
    <circle cx="90" cy="92" r="2.6" fill="#2b2118" /><circle cx="106" cy="92" r="2.6" fill="#2b2118" />
    <path d="M90 101c5 5 11 5 16 0" stroke="#a5462f" strokeWidth="2.6" fill="none" strokeLinecap="round" />
    <circle cx="84" cy="99" r="3.5" fill="#ff8f8f" opacity=".55" /><circle cx="112" cy="99" r="3.5" fill="#ff8f8f" opacity=".55" />
    {/* parcel in hands */}
    <path d="M70 128l30 10 30-10v30l-30 10-30-10z" fill={`url(#${id}-box)`} />
    <path d="M100 138v30l30-10v-30z" fill={`url(#${id}-boxSide)`} />
    <path d="M70 128l30-9 30 9-30 10z" fill="#f0c88d" />
    <path d="M84 124l30 10" stroke={`url(#${id}-green)`} strokeWidth="7" />
    <ellipse cx="70" cy="146" rx="7" ry="9" fill={`url(#${id}-skin)`} />
    <ellipse cx="130" cy="146" rx="7" ry="9" fill={`url(#${id}-skin)`} />
    {/* success + love */}
    <g transform="translate(26 30)">
      <circle cx="22" cy="22" r="22" fill={`url(#${id}-green)`} />
      <path d="M12 23l7 7 14-14" stroke="#fff" strokeWidth="5.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </g>
    <path d="M206 26c-6-8-18-2-12 8l12 12 12-12c6-10-6-16-12-8z" fill={`url(#${id}-red)`} />
    <path d="M60 64l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#ffc83d" />
  </Art>;
}
