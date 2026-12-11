/** Pequeñas ilustraciones para los días del calendario de Mis vacaciones (decorativas: aria-hidden). */

export function IlustraPlaya({ ancho = 58 }) {
  return (
    <svg className="ilus" width={ancho} viewBox="0 0 64 44" aria-hidden="true">
      {/* sol */}
      <circle cx="52" cy="9" r="6" fill="#facc15" />
      <circle cx="52" cy="9" r="9" fill="#facc15" opacity=".25" />
      {/* mar */}
      <path d="M0 30 q8 -4 16 0 t16 0 t16 0 t16 0 v6 h-64 z" fill="#38bdf8" />
      <path d="M0 33 q8 -3 16 0 t16 0 t16 0 t16 0" fill="none" stroke="#e0f2fe" strokeWidth="1.2" />
      {/* arena */}
      <path d="M0 37 q32 -6 64 0 v7 h-64 z" fill="#fcd34d" />
      {/* palmera */}
      <path d="M19 40 q1 -14 8 -25" fill="none" stroke="#92400e" strokeWidth="3" strokeLinecap="round" />
      <path d="M27 15 q-9 -6 -17 1 q8 -2 17 -1 z" fill="#16a34a" />
      <path d="M27 15 q-4 -9 -13 -9 q8 3 13 9 z" fill="#22c55e" />
      <path d="M27 15 q5 -9 14 -7 q-9 1 -14 7 z" fill="#15803d" />
      <path d="M27 15 q10 -3 15 5 q-7 -5 -15 -5 z" fill="#22c55e" />
      <circle cx="26" cy="17" r="1.6" fill="#78350f" />
      <circle cx="28.5" cy="17.5" r="1.4" fill="#78350f" />
      {/* pelota */}
      <circle cx="46" cy="39" r="3" fill="#fff" />
      <path d="M43 39 a3 3 0 0 1 6 0 z" fill="#ef4444" />
    </svg>
  )
}

export function IlustraNavidad({ ancho = 58 }) {
  return (
    <svg className="ilus" width={ancho} viewBox="0 0 64 48" aria-hidden="true">
      {/* estrella */}
      <path d="M32 1.5 l1.9 3.9 4.3 .6 -3.1 3 .7 4.3 -3.8 -2 -3.8 2 .7 -4.3 -3.1 -3 4.3 -.6 z" fill="#facc15" />
      {/* árbol */}
      <path d="M32 9 l9 11 h-4 l8 9 h-5 l9 10 h-34 l9 -10 h-5 l8 -9 h-4 z" fill="#15803d" />
      <path d="M32 9 l9 11 h-4 l8 9 h-5 l9 10 h-17 z" fill="#166534" />
      {/* guirnalda */}
      <path d="M26 21 q6 3 12 -1 M23 30 q9 4 19 -1" fill="none" stroke="#fde68a" strokeWidth="1.2" strokeLinecap="round" />
      {/* esferas */}
      <circle cx="29" cy="17" r="1.8" fill="#ef4444" />
      <circle cx="36" cy="24" r="1.8" fill="#facc15" />
      <circle cx="27" cy="26" r="1.8" fill="#60a5fa" />
      <circle cx="39" cy="33" r="1.9" fill="#ef4444" />
      <circle cx="24" cy="35" r="1.9" fill="#facc15" />
      <circle cx="32" cy="31" r="1.6" fill="#f472b6" />
      {/* tronco */}
      <rect x="29.5" y="39" width="5" height="5" fill="#92400e" />
      {/* regalos */}
      <rect x="10" y="38" width="10" height="8" rx="1" fill="#dc2626" />
      <rect x="14.2" y="38" width="1.6" height="8" fill="#fde68a" />
      <path d="M15 38 q-4 -4 -4 0 M15 38 q4 -4 4 0" fill="none" stroke="#fde68a" strokeWidth="1.4" />
      <rect x="44" y="40" width="9" height="6" rx="1" fill="#2563eb" />
      <rect x="47.7" y="40" width="1.6" height="6" fill="#fff" />
      <rect x="54" y="37" width="7" height="9" rx="1" fill="#16a34a" />
      <rect x="54" y="40.5" width="7" height="1.5" fill="#fef3c7" />
    </svg>
  )
}

/** Escena de home office que llena todo el cuadro del día (pared, ventana, escritorio, laptop, lámpara, planta y taza). */
export function EscenaHomeOffice() {
  return (
    <svg className="escena" viewBox="0 0 160 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="ho-pared" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffaf3" />
          <stop offset="1" stopColor="#fde9d3" />
        </linearGradient>
        <linearGradient id="ho-cielo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7dd3fc" />
          <stop offset="1" stopColor="#e0f2fe" />
        </linearGradient>
        <linearGradient id="ho-luz" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fde68a" stopOpacity=".7" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="160" height="110" fill="url(#ho-pared)" />
      {/* ventana */}
      <rect x="112" y="40" width="40" height="34" rx="3" fill="url(#ho-cielo)" />
      <circle cx="141" cy="49" r="4" fill="#fde047" />
      <ellipse cx="124" cy="53" rx="7" ry="3" fill="#fff" />
      <ellipse cx="129" cy="51" rx="5" ry="3" fill="#fff" />
      <path d="M118 74 l8 -9 6 6 5 -5 9 8 z" fill="#86efac" />
      <rect x="112" y="40" width="40" height="34" rx="3" fill="none" stroke="#fff" strokeWidth="3" />
      <path d="M132 40 v34 M112 57 h40" stroke="#fff" strokeWidth="2" />
      {/* La esquina superior izquierda de la pared queda libre: ahí cuelga el cuadro con el número del día */}
      {/* reloj de pared */}
      <circle cx="84" cy="42" r="7.5" fill="#fff" stroke="#b45309" strokeWidth="2" />
      <path d="M84 37.5 V42 L87.5 44" fill="none" stroke="#334155" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="84" cy="42" r=".9" fill="#334155" />
      {/* repisa con libros, entre el reloj y la ventana */}
      <rect x="62" y="52" width="40" height="2.6" rx="1.3" fill="#c08457" />
      <rect x="65" y="42" width="4" height="10" rx="1" fill="#60a5fa" />
      <rect x="70" y="44" width="4" height="8" rx="1" fill="#f472b6" />
      <rect x="93" y="43" width="4" height="9" rx="1" fill="#34d399" />
      <rect x="97.5" y="45" width="3.4" height="7" rx="1" fill="#fbbf24" />
      {/* lámpara con su luz */}
      <path d="M44 72 l-12 16 h28 z" fill="url(#ho-luz)" />
      <path d="M34 86 l10 -16 l6 4" fill="none" stroke="#475569" strokeWidth="2" strokeLinecap="round" />
      <path d="M38 64 l12 2 l-4 8 z" fill="#facc15" />
      <rect x="29" y="85" width="12" height="3" rx="1.5" fill="#475569" />
      {/* planta: a la derecha del escritorio, frente a la ventana (la esquina izquierda es del cuadro con el número) */}
      <g transform="translate(101 0)">
        <ellipse cx="14" cy="76" rx="3.5" ry="8" fill="#22c55e" transform="rotate(-22 14 76)" />
        <ellipse cx="20" cy="75" rx="3.5" ry="8.5" fill="#16a34a" transform="rotate(20 20 75)" />
        <ellipse cx="17" cy="73" rx="3" ry="8" fill="#4ade80" />
        <path d="M11 81 h12 l-1.5 7 h-9 z" fill="#c2410c" />
      </g>
      {/* laptop */}
      <rect x="66" y="58" width="40" height="27" rx="2.5" fill="#334155" />
      <rect x="69" y="61" width="34" height="21" rx="1" fill="#38bdf8" />
      <rect x="72" y="65" width="16" height="2.5" rx="1.25" fill="#e0f2fe" />
      <rect x="72" y="70" width="25" height="2.5" rx="1.25" fill="#bae6fd" />
      <rect x="72" y="75" width="12" height="2.5" rx="1.25" fill="#bae6fd" />
      <path d="M60 85 h52 l-4 4 h-44 z" fill="#94a3b8" />
      {/* taza con vapor */}
      <g transform="translate(20 0)">
      <path d="M118 77 h10 v9 a3 3 0 0 1 -3 3 h-4 a3 3 0 0 1 -3 -3 z" fill="#f97316" />
      <path d="M128 79 a3 3 0 0 1 0 6" fill="none" stroke="#f97316" strokeWidth="2" />
      <path d="M121 74 q-2 -3 0 -6 M125 74 q-2 -3 0 -6" fill="none" stroke="#cbd5e1" strokeWidth="1.4" strokeLinecap="round" />
      </g>
      {/* escritorio */}
      <rect x="0" y="89" width="160" height="5" fill="#b45309" />
      <rect x="0" y="94" width="160" height="16" fill="#92400e" />
      <rect x="0" y="94" width="160" height="2" fill="#78350f" opacity=".5" />
    </svg>
  )
}

/**
 * Escena de playa en estilo plano que llena el cuadro del día de vacaciones. El cielo con los anillos del sol lo
 * pinta el CSS desde la esquina superior izquierda, donde el número del día hace de sol.
 */
export function EscenaPlaya() {
  return (
    <svg className="escena" viewBox="0 0 160 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      {/* gaviotas */}
      <path d="M44 40 q2.4 -2.6 4.8 0 q2.4 -2.6 4.8 0 M52 47 q1.8 -2 3.6 0 q1.8 -2 3.6 0" fill="none" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" />
      {/* nubes sobre el horizonte */}
      <g fill="#fff">
        <path d="M30 63 q0 -5 5 -5 q2 -4 7 -3 q4 -3 8 1 q5 -1 6 4 q4 0 4 3 z" opacity=".95" />
        <path d="M96 63 q1 -5 6 -4 q3 -4 8 -2 q4 -2 7 2 q5 0 5 4 z" opacity=".95" />
        <path d="M120 63 q1 -3 5 -3 q2 -3 6 -1 q4 0 4 4 z" opacity=".85" />
      </g>
      <g fill="#d6eefb">
        <path d="M22 63 q2 -3 6 -2 q3 -2 6 0 q3 0 3 2 z" />
        <path d="M128 63 q2 -3 6 -2 q3 -2 7 0 q3 0 3 2 z" />
      </g>
      {/* isla de montañas */}
      <path d="M62 63 l9 -10 l4 4 l6 -8 l11 14 z" fill="#2b6f9e" />
      <path d="M81 49 l11 14 h-8 l-3 -6 z M71 53 l4 4 l-3 6 h-4 z" fill="#1f5579" />
      {/* mar en dos azules */}
      <rect y="63" width="160" height="12" fill="#3aa7dc" />
      <rect y="70" width="160" height="10" fill="#5bc0ea" />
      <path d="M0 67 h30 M40 66 h22 M100 67 h26 M134 66 h20" stroke="#8fd6f3" strokeWidth="1" strokeLinecap="round" />
      {/* espuma y arena */}
      <path d="M0 80 q10 -2.5 20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 v4 h-160 z" fill="#fff" />
      <path d="M0 83 q40 -3 80 -1 t80 0 v28 h-160 z" fill="#f6c27f" />
      <path d="M0 92 q30 -2 60 1 t70 -1 t30 1 v18 h-160 z" fill="#f2b064" />
      <path d="M0 103 q20 -3 46 2 v5 h-46 z" fill="#e89a4c" />
      {/* sombrilla rayada clavada en la arena */}
      <path d="M33 101 l-14 -18" stroke="#8a5a2b" strokeWidth="1.6" strokeLinecap="round" />
      <g transform="rotate(-28 20 80)">
        <path d="M2 82 q18 -22 36 0 z" fill="#e53935" />
        <path d="M11 82 q2 -14 9 -21 q7 7 9 21 z" fill="#fff" />
        <path d="M2 82 q18 -22 36 0" fill="none" stroke="#c62828" strokeWidth=".7" />
        <path d="M2 82 q2 2 4.5 0 q2.2 2 4.5 0 q2.2 2 4.5 0 q2.2 2 4.5 0 q2.2 2 4.5 0 q2.2 2 4.5 0 q2.2 2 4.5 0 q2.2 2 4.5 0"
          fill="none" stroke="#c62828" strokeWidth=".7" />
      </g>
      {/* coco partido */}
      <circle cx="40" cy="103" r="3.6" fill="#7c4a24" />
      <path d="M42.5 100.5 a3.6 3.6 0 0 1 1 5" fill="none" stroke="#fff" strokeWidth="1.6" />
      {/* toalla */}
      <path d="M58 103 l34 -3 l-4 9 l-34 2 z" fill="#e53935" />
      <path d="M58 103 l34 -3 l-.6 1.4 l-33.8 3 z" fill="#c62828" />
      {/* estrellas de mar */}
      <path d="M96 89 l1 2 2.2 .2 -1.6 1.5 .5 2.2 -2.1 -1.2 -2.1 1.2 .5 -2.2 -1.6 -1.5 2.2 -.2 z" fill="#3b82f6" />
      <path d="M104 87 l1.1 2.2 2.4 .3 -1.8 1.7 .5 2.4 -2.2 -1.3 -2.2 1.3 .5 -2.4 -1.8 -1.7 2.4 -.3 z" fill="#ef4444" />
      {/* salvavidas */}
      <ellipse cx="124" cy="95" rx="10" ry="5.6" fill="#fff" />
      <ellipse cx="124" cy="95" rx="5" ry="2.6" fill="#f6c27f" />
      <path d="M114.4 93.6 a10 5.6 0 0 1 3 -3.8 l3.6 2.6 a5 2.6 0 0 0 -2 1.6 z M130.6 89.8 a10 5.6 0 0 1 3 3.8 l-4.6 .4 a5 2.6 0 0 0 -2 -1.6 z
        M117.4 100.2 a10 5.6 0 0 1 -3 -3.8 l4.6 -.4 a5 2.6 0 0 0 2 1.6 z M133.6 96.4 a10 5.6 0 0 1 -3 3.8 l-3.6 -2.6 a5 2.6 0 0 0 2 -1.6 z" fill="#e53935" />
      {/* palmera a la derecha */}
      <path d="M152 112 q-4 -30 -14 -60" fill="none" stroke="#7b4a1e" strokeWidth="5.5" strokeLinecap="round" />
      <path d="M150.4 100 l-3.4 -.6 M148.8 90 l-3.4 -.8 M146.4 80 l-3.2 -1 M143.6 70 l-3 -1 M140.6 60 l-2.8 -1.1"
        stroke="#5c3613" strokeWidth="1" strokeLinecap="round" />
      <g fill="#3fae3f">
        <path d="M138 52 q-14 -12 -30 -4 q15 -2 30 4 z" />
        <path d="M138 52 q-6 -16 -22 -18 q14 6 22 18 z" fill="#4cc24c" />
        <path d="M138 52 q6 -16 24 -14 q-14 4 -24 14 z" />
        <path d="M138 52 q16 -2 24 10 q-12 -6 -24 -10 z" fill="#4cc24c" />
        <path d="M138 52 q-12 4 -18 18 q2 -10 18 -18 z" fill="#2f9a2f" />
        <path d="M138 52 q-2 10 -12 22 q4 -12 12 -22 z" />
        <path d="M138 52 q10 6 12 20 q-4 -12 -12 -20 z" fill="#2f9a2f" />
      </g>
    </svg>
  )
}

/** Escena navideña que llena el cuadro: noche, nieve, árbol iluminado con estrella, regalos, muñeco de nieve y cabaña. */
export function EscenaNavidad() {
  return (
    <svg className="escena" viewBox="0 0 160 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="nv-cielo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0b1d3f" />
          <stop offset="1" stopColor="#1e3a8a" />
        </linearGradient>
        <radialGradient id="nv-brillo">
          <stop offset="0" stopColor="#fde68a" stopOpacity=".9" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="nv-pino" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#15803d" />
          <stop offset=".5" stopColor="#16a34a" />
          <stop offset=".5" stopColor="#166534" />
          <stop offset="1" stopColor="#14532d" />
        </linearGradient>
      </defs>
      <rect width="160" height="110" fill="url(#nv-cielo)" />
      {/* luna y estrellas */}
      <circle cx="136" cy="54" r="6" fill="#fef9c3" />
      <circle cx="139" cy="52" r="5.4" fill="#16306b" />
      <g fill="#fff">
        <circle cx="20" cy="50" r=".8" /><circle cx="48" cy="56" r=".7" /><circle cx="110" cy="48" r=".8" />
        <circle cx="152" cy="64" r=".7" /><circle cx="8" cy="64" r=".6" /><circle cx="60" cy="46" r=".6" />
      </g>
      {/* colinas nevadas */}
      <path d="M0 84 q30 -12 64 -4 t96 -6 v36 h-160 z" fill="#dbeafe" />
      <path d="M0 92 q40 -10 84 -2 t76 -4 v24 h-160 z" fill="#fff" />
      {/* cabaña con ventana encendida */}
      <rect x="120" y="76" width="24" height="16" fill="#7c2d12" />
      <path d="M116 78 l16 -12 l16 12 z" fill="#fff" />
      <path d="M118 77.5 l14 -10 l14 10" fill="none" stroke="#e2e8f0" strokeWidth="1" />
      <rect x="125" y="80" width="6" height="5" fill="#fde047" />
      <rect x="135" y="82" width="5" height="10" fill="#451a03" />
      <rect x="138" y="68" width="3.4" height="7" fill="#7c2d12" />
      <path d="M139.5 66 q-3 -3 0 -6 q3 -3 0 -6" fill="none" stroke="#cbd5e1" strokeWidth="1" strokeLinecap="round" opacity=".7" />
      {/* muñeco de nieve */}
      <circle cx="26" cy="92" r="7" fill="#fff" stroke="#cbd5e1" strokeWidth=".6" />
      <circle cx="26" cy="82" r="5" fill="#fff" stroke="#cbd5e1" strokeWidth=".6" />
      <circle cx="24.3" cy="81" r=".7" fill="#0f172a" /><circle cx="27.7" cy="81" r=".7" fill="#0f172a" />
      <path d="M26 82.5 l3.5 1 l-3.5 .6 z" fill="#f97316" />
      <path d="M21.5 86 h9" stroke="#dc2626" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M29 86 l1.2 4" stroke="#dc2626" strokeWidth="1.6" strokeLinecap="round" />
      <rect x="22.5" y="74.5" width="7" height="3" rx=".6" fill="#0f172a" />
      <rect x="21" y="77" width="10" height="1.4" rx=".7" fill="#0f172a" />
      <circle cx="26" cy="90" r=".7" fill="#0f172a" /><circle cx="26" cy="93" r=".7" fill="#0f172a" />
      {/* árbol con brillo y estrella */}
      <circle cx="80" cy="46" r="12" fill="url(#nv-brillo)" />
      <path d="M80 48 l12 14 h-5 l10 12 h-6 l11 13 h-44 l11 -13 h-6 l10 -12 h-5 z" fill="url(#nv-pino)" />
      <path d="M80 48 l12 14 h-5 l10 12 h-6 l11 13 h-44 l11 -13 h-6 l10 -12 h-5 z" fill="none" stroke="#fff" strokeWidth=".8" opacity=".35" />
      <path d="M72 61 q8 4 16 -1 M67 73 q13 5 26 -1 M62 85 q18 5 36 -1" fill="none" stroke="#fde68a" strokeWidth="1" strokeLinecap="round" />
      <g>
        <circle cx="74" cy="62" r="1.6" fill="#ef4444" /><circle cx="84" cy="62.5" r="1.6" fill="#facc15" />
        <circle cx="70" cy="74" r="1.7" fill="#60a5fa" /><circle cx="80" cy="76" r="1.7" fill="#f472b6" /><circle cx="90" cy="74.5" r="1.7" fill="#ef4444" />
        <circle cx="65" cy="86" r="1.8" fill="#facc15" /><circle cx="75" cy="88" r="1.8" fill="#ef4444" />
        <circle cx="86" cy="88" r="1.8" fill="#60a5fa" /><circle cx="95" cy="86.5" r="1.8" fill="#facc15" />
      </g>
      <rect x="77" y="87" width="6" height="6" fill="#78350f" />
      <path d="M80 39 l1.8 3.8 4.2 .6 -3 2.9 .7 4.1 -3.7 -1.9 -3.7 1.9 .7 -4.1 -3 -2.9 4.2 -.6 z" fill="#facc15" stroke="#fef08a" strokeWidth=".5" />
      {/* regalos */}
      <rect x="96" y="88" width="10" height="8" rx="1" fill="#dc2626" />
      <rect x="100.2" y="88" width="1.6" height="8" fill="#fde68a" />
      <path d="M101 88 q-4 -4 -4 0 M101 88 q4 -4 4 0" fill="none" stroke="#fde68a" strokeWidth="1.3" />
      <rect x="55" y="90" width="9" height="6" rx="1" fill="#2563eb" />
      <rect x="58.7" y="90" width="1.6" height="6" fill="#fff" />
      <rect x="107" y="91" width="7" height="5" rx="1" fill="#16a34a" />
      <rect x="107" y="92.8" width="7" height="1.3" fill="#fef3c7" />
      {/* nieve cayendo */}
      <g fill="#fff" opacity=".9">
        <circle cx="12" cy="58" r="1.1" /><circle cx="40" cy="66" r="1" /><circle cx="56" cy="52" r="1.2" />
        <circle cx="104" cy="60" r="1" /><circle cx="118" cy="58" r="1.1" /><circle cx="150" cy="74" r="1" />
        <circle cx="98" cy="72" r=".9" /><circle cx="44" cy="80" r=".9" /><circle cx="6" cy="76" r="1" />
      </g>
    </svg>
  )
}

/** Día de descanso: atardecer tranquilo con hamaca entre dos árboles, un libro, café y «zzz». El número del día es la luna (CSS). */
export function EscenaDescanso() {
  return (
    <svg className="escena" viewBox="0 0 160 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <clipPath id="ds-tela"><path d="M56 68 Q87 88 118 68 Q87 104 56 68 Z" /></clipPath>
      </defs>
      {/* Estrellas */}
      <g fill="#fff">
        <circle cx="70" cy="14" r="1.1" opacity=".9" /><circle cx="96" cy="8" r="1.3" /><circle cx="132" cy="16" r="1" opacity=".8" />
        <circle cx="150" cy="30" r="1.2" opacity=".9" /><circle cx="84" cy="30" r=".9" opacity=".7" /><circle cx="146" cy="7" r=".9" opacity=".8" />
        <path d="M116 26 l1 2.4 2.4 1 -2.4 1 -1 2.4 -1 -2.4 -2.4 -1 2.4 -1 Z" opacity=".95" />
      </g>
      {/* Colinas lejanas y pasto */}
      <path d="M0 80 Q30 62 60 74 T120 70 T160 72 V110 H0 Z" fill="#8f83d9" />
      <path d="M0 88 Q40 76 80 86 T160 82 V110 H0 Z" fill="#4f8a6e" />
      <path d="M0 96 Q80 88 160 96 V110 H0 Z" fill="#3d7259" />
      {/* Árboles */}
      <rect x="46" y="52" width="6" height="42" rx="2" fill="#6b4f3a" />
      <rect x="122" y="46" width="6" height="48" rx="2" fill="#6b4f3a" />
      <g fill="#2b5f52">
        <circle cx="49" cy="48" r="13" /><circle cx="39" cy="56" r="9" /><circle cx="59" cy="56" r="9" />
        <circle cx="125" cy="40" r="15" /><circle cx="113" cy="50" r="10" /><circle cx="137" cy="50" r="11" />
      </g>
      <g fill="#3d7d6b">
        <circle cx="45" cy="44" r="6" /><circle cx="120" cy="35" r="7" /><circle cx="133" cy="44" r="5" />
      </g>
      {/* Hamaca con almohada y libro */}
      <path d="M52 64 L57 69 M122 64 L117 69" stroke="#a16207" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M56 68 Q87 88 118 68 Q87 104 56 68 Z" fill="#f97316" />
      <g clipPath="url(#ds-tela)" fill="none" strokeWidth="3">
        <path d="M54 72 Q87 94 120 72" stroke="#fde68a" />
        <path d="M54 78 Q87 100 120 78" stroke="#fdba74" />
      </g>
      <path d="M56 68 Q87 88 118 68" fill="none" stroke="#c2410c" strokeWidth="1" />
      <ellipse cx="65" cy="74" rx="7.5" ry="4" transform="rotate(28 65 74)" fill="#fff7ed" stroke="#fed7aa" strokeWidth=".8" />
      <path d="M85 79 L91 74.5 L97 79 L91 80.5 Z" fill="#60a5fa" stroke="#fff" strokeWidth=".8" strokeLinejoin="round" />
      {/* Zzz */}
      <g fill="#fff" fontFamily="system-ui, sans-serif" fontWeight="800">
        <text x="100" y="63" fontSize="7" opacity=".75">z</text>
        <text x="106" y="55" fontSize="9" opacity=".85">z</text>
        <text x="113" y="46" fontSize="11">Z</text>
      </g>
      {/* Taza de café en el pasto */}
      <path d="M140 92 q-2 -3 0 -6 q2 -3 0 -6" fill="none" stroke="#fff" strokeWidth="1" strokeLinecap="round" opacity=".8" />
      <rect x="136" y="93" width="8" height="8" rx="1.5" fill="#fef3c7" />
      <path d="M144 95 h2 a2 2 0 0 1 0 4 h-2" fill="none" stroke="#fef3c7" strokeWidth="1.3" />
      {/* Luciérnagas */}
      <g fill="#fde047">
        <circle cx="24" cy="86" r="1.2" /><circle cx="100" cy="94" r="1" /><circle cx="152" cy="84" r="1.1" />
      </g>
    </svg>
  )
}

/** Año Nuevo: noche con fuegos artificiales sobre la ciudad, copas brindando y confeti. El número del día es el reloj (CSS). */
export function EscenaAnioNuevo() {
  const fuego = (cx, cy, r, color, n = 12) => (
    <g key={`${cx}-${cy}`} stroke={color} strokeWidth="1.3" strokeLinecap="round">
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2
        const [c, s] = [Math.cos(a), Math.sin(a)]
        return <line key={i} x1={cx + c * r * 0.35} y1={cy + s * r * 0.35} x2={cx + c * r} y2={cy + s * r} />
      })}
      {Array.from({ length: n }, (_, i) => {
        const a = ((i + 0.5) / n) * Math.PI * 2
        return <circle key={`p${i}`} cx={cx + Math.cos(a) * r * 1.12} cy={cy + Math.sin(a) * r * 1.12} r=".9" fill={color} stroke="none" />
      })}
      <circle cx={cx} cy={cy} r="1.6" fill="#fff" stroke="none" />
    </g>
  )
  const edificios = [[0, 78, 16], [15, 70, 14], [28, 84, 12], [39, 66, 13], [51, 76, 15], [65, 62, 12], [76, 74, 16],
    [91, 68, 13], [103, 80, 14], [116, 64, 15], [130, 76, 13], [142, 70, 18]]
  return (
    <svg className="escena" viewBox="0 0 160 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      {/* Estrellas */}
      <g fill="#fff" opacity=".85">
        <circle cx="60" cy="12" r=".9" /><circle cx="92" cy="6" r="1" /><circle cx="128" cy="10" r=".8" /><circle cx="152" cy="22" r="1" />
        <circle cx="46" cy="30" r=".8" /><circle cx="98" cy="50" r=".7" />
      </g>
      {/* Fuegos artificiales */}
      {fuego(112, 26, 15, '#fbbf24', 14)}
      {fuego(144, 44, 10, '#f472b6')}
      {fuego(76, 34, 10, '#22d3ee')}
      {fuego(130, 8, 6, '#a3e635', 10)}
      <path d="M112 41 q-1 14 1 28 M144 54 q1 8 -1 16 M76 44 q-1 9 1 18" stroke="#fde68a" strokeWidth=".7" strokeDasharray="1.5 2" fill="none" opacity=".6" />
      {/* Ciudad con ventanas encendidas */}
      <g fill="#1e1b4b">
        {edificios.map(([x, y, w]) => <rect key={x} x={x} y={y} width={w} height={110 - y} />)}
        <rect x="69" y="54" width="4" height="8" /><path d="M70.5 48 L71 54 L72 54 Z" />
      </g>
      <g fill="#fde68a">
        {edificios.flatMap(([x, y, w], i) => Array.from({ length: 6 }, (_, j) => {
          const cx = x + 3 + (j % 2) * (w - 8)
          const cy = y + 5 + Math.floor(j / 2) * 7
          return (i + j) % 3 === 0 ? null : <rect key={`${x}-${j}`} x={cx} y={cy} width="2.2" height="2.6" opacity={(i * j) % 2 ? 0.95 : 0.6} />
        }))}
      </g>
      {/* Copas brindando */}
      <g stroke="#fff" strokeWidth="1" strokeLinejoin="round">
        <g transform="rotate(-16 62 84)">
          <path d="M57 70 L67 70 L65 86 Q62 89 59 86 Z" fill="rgba(255,255,255,.25)" />
          <path d="M57.6 75 L66.4 75 L65 86 Q62 89 59 86 Z" fill="#fcd34d" stroke="none" />
          <path d="M62 88 L62 100 M57 101 L67 101" fill="none" />
        </g>
        <g transform="rotate(16 82 84)">
          <path d="M77 70 L87 70 L85 86 Q82 89 79 86 Z" fill="rgba(255,255,255,.25)" />
          <path d="M77.6 75 L86.4 75 L85 86 Q82 89 79 86 Z" fill="#fcd34d" stroke="none" />
          <path d="M82 88 L82 100 M77 101 L87 101" fill="none" />
        </g>
      </g>
      {/* Chispa del brindis y burbujas */}
      <path d="M72 62 l1.2 3 3 1.2 -3 1.2 -1.2 3 -1.2 -3 -3 -1.2 3 -1.2 Z" fill="#fff" />
      <g fill="#fff" opacity=".8"><circle cx="63" cy="78" r=".8" /><circle cx="65" cy="74" r=".6" /><circle cx="80" cy="79" r=".7" /><circle cx="78" cy="75" r=".6" /></g>
      {/* Confeti y serpentina */}
      <g>
        <rect x="30" y="52" width="3" height="1.6" fill="#f472b6" transform="rotate(30 31 53)" />
        <rect x="96" y="60" width="3" height="1.6" fill="#22d3ee" transform="rotate(-25 97 61)" />
        <rect x="120" y="54" width="3" height="1.6" fill="#a3e635" transform="rotate(50 121 55)" />
        <rect x="18" y="62" width="3" height="1.6" fill="#fbbf24" transform="rotate(-40 19 63)" />
        <rect x="150" y="60" width="3" height="1.6" fill="#f472b6" transform="rotate(15 151 61)" />
        <circle cx="54" cy="58" r="1.1" fill="#fbbf24" /><circle cx="138" cy="66" r="1.1" fill="#22d3ee" />
      </g>
      <path d="M4 50 q6 -6 10 0 t10 0 t10 0" stroke="#f472b6" strokeWidth="1.2" fill="none" strokeLinecap="round" opacity=".9" />
    </svg>
  )
}

/**
 * Permiso (llegar tarde, salir temprano, no asistir a planta): pasillo en tonos café con la puerta entreabierta y su letrero
 * de salida, y un portapapeles con el permiso firmado y palomita. El número del día es el reloj de pared (CSS).
 */
export function EscenaPermiso() {
  return (
    <svg className="escena" viewBox="0 0 160 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="pm-pared" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fdf8f2" />
          <stop offset="1" stopColor="#f1e4d3" />
        </linearGradient>
        <linearGradient id="pm-luz" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fef9c3" />
          <stop offset="1" stopColor="#fde68a" />
        </linearGradient>
        <linearGradient id="pm-haz" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fde68a" stopOpacity=".55" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Pared, zoclo y piso */}
      <rect width="160" height="110" fill="url(#pm-pared)" />
      <g fill="#ead7c0" opacity=".6">
        <rect x="0" y="22" width="160" height="2" /><rect x="0" y="40" width="160" height="1.2" />
      </g>
      <rect x="0" y="92" width="160" height="18" fill="#c9a27e" />
      <rect x="0" y="90" width="160" height="3" fill="#a47148" />
      <path d="M0 101 H160" stroke="#d9b896" strokeWidth="1" />
      {/* Puerta entreabierta con luz que entra al piso */}
      <path d="M112 92 L160 110 H96 Z" fill="url(#pm-haz)" />
      <rect x="108" y="30" width="40" height="62" rx="2" fill="#5c3a1e" />
      <rect x="111" y="33" width="34" height="59" fill="url(#pm-luz)" />
      <path d="M111 33 L130 37 L130 89 L111 92 Z" fill="#8b5a2b" />
      <path d="M114 40 L127 42.5 L127 62 L114 61 Z M114 66 L127 66.5 L127 84 L114 86 Z" fill="#a87645" opacity=".75" />
      <circle cx="126" cy="63" r="1.8" fill="#fde047" />
      {/* Letrero de salida */}
      <rect x="116" y="18" width="24" height="9" rx="2" fill="#16a34a" />
      <path d="M121 22.5 h9 m-3 -3 l3 3 l-3 3" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="132.5" y="19.8" width="5" height="5.4" rx=".6" fill="none" stroke="#fff" strokeWidth="1" />
      {/* Planta junto a la puerta */}
      <path d="M92 92 l2 -12 h10 l2 12 Z" fill="#c2410c" />
      <g fill="#16a34a">
        <path d="M99 80 C92 72 90 64 92 58 C97 64 99 71 99 80 Z" />
        <path d="M99 80 C104 70 108 66 113 64 C110 71 106 77 99 80 Z" />
        <path d="M99 80 C98 70 100 61 104 55 C105 63 103 72 99 80 Z" fill="#22c55e" />
      </g>
      {/* Portapapeles con el permiso firmado */}
      <g transform="rotate(-6 46 70)">
        <rect x="26" y="46" width="40" height="48" rx="3" fill="#92400e" />
        <rect x="30" y="51" width="32" height="40" rx="1.5" fill="#fff" />
        <rect x="38" y="43" width="16" height="7" rx="2" fill="#94a3b8" />
        <rect x="42" y="41" width="8" height="4" rx="2" fill="#64748b" />
        <g stroke="#e2c9a8" strokeWidth="1.6" strokeLinecap="round">
          <path d="M34 58 H54" /><path d="M34 63.5 H58" /><path d="M34 69 H50" />
        </g>
        <path d="M34 81 c3 -5 5 2 7 -2 s3 2 6 -1" fill="none" stroke="#1e3a8a" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M33 85 H48" stroke="#cbd5e1" strokeWidth="1" />
        <circle cx="55" cy="80" r="5.5" fill="#16a34a" />
        <path d="M52.6 80.2 l1.8 1.8 l3.4 -3.6" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  )
}

/**
 * Aniversario en la empresa: medalla dorada con los años cumplidos, colgando de su listón, entre laureles, con rayos
 * de reflector, destellos y confeti sobre fondo azul de gala. El número del día es una moneda dorada (CSS).
 */
export function EscenaAniversario({ anios = null }) {
  const cx = 80
  const cy = 64
  const rayos = Array.from({ length: 16 }, (_, i) => {
    const a1 = (i / 16) * Math.PI * 2
    const a2 = a1 + Math.PI / 32
    const r = 120
    return `M${cx} ${cy} L${cx + Math.cos(a1) * r} ${cy + Math.sin(a1) * r} L${cx + Math.cos(a2) * r} ${cy + Math.sin(a2) * r} Z`
  })
  // Laureles: hojas a lo largo de un arco a cada lado de la medalla
  const laurel = (lado) => Array.from({ length: 7 }, (_, i) => {
    const a = (100 + i * 17) * (Math.PI / 180)
    const r = 31
    const x = cx + lado * -Math.cos(a) * r
    const y = cy + Math.sin(a) * r * 0.95 - 4
    const giro = lado * (i * 17 - 10)
    return <ellipse key={`${lado}-${i}`} cx={x} cy={y} rx="2.6" ry="5.6" transform={`rotate(${giro} ${x} ${y})`} />
  })
  const destello = (x, y, s, color = '#fff') => (
    <path key={`${x}-${y}`} d={`M${x} ${y - s} L${x + s * 0.28} ${y - s * 0.28} L${x + s} ${y} L${x + s * 0.28} ${y + s * 0.28} L${x} ${y + s} L${x - s * 0.28} ${y + s * 0.28} L${x - s} ${y} L${x - s * 0.28} ${y - s * 0.28} Z`} fill={color} />
  )
  const confeti = [[22, 40, '#f472b6', 30], [134, 34, '#22d3ee', -25], [30, 88, '#fbbf24', 55], [128, 92, '#a3e635', -40],
    [148, 62, '#f472b6', 15], [12, 64, '#22d3ee', -10], [112, 18, '#fbbf24', 40], [46, 16, '#a3e635', -55]]
  return (
    <svg className="escena" viewBox="0 0 160 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <radialGradient id="an-fondo" cx="50%" cy="58%" r="70%">
          <stop offset="0" stopColor="#2b4db8" />
          <stop offset=".55" stopColor="#1e2f7a" />
          <stop offset="1" stopColor="#0d1440" />
        </radialGradient>
        <radialGradient id="an-oro" cx="38%" cy="32%" r="75%">
          <stop offset="0" stopColor="#fff7d1" />
          <stop offset=".35" stopColor="#fcd34d" />
          <stop offset=".8" stopColor="#d97706" />
          <stop offset="1" stopColor="#92400e" />
        </radialGradient>
        <radialGradient id="an-brillo" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#fde68a" stopOpacity=".55" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="160" height="110" fill="url(#an-fondo)" />
      {/* Rayos de reflector y resplandor detrás de la medalla */}
      <g fill="#fde68a" opacity=".09">{rayos.map((d) => <path key={d} d={d} />)}</g>
      <circle cx={cx} cy={cy} r="42" fill="url(#an-brillo)" />
      {/* Listón en V */}
      <path d="M58 -2 L70 -2 L84 46 L74 48 Z" fill="#dc2626" />
      <path d="M61.5 -2 L65.5 -2 L79 46.5 L76 47 Z" fill="#fff" opacity=".85" />
      <path d="M102 -2 L90 -2 L76 46 L86 48 Z" fill="#1d4ed8" />
      <path d="M98.5 -2 L94.5 -2 L81 46.5 L84 47 Z" fill="#fff" opacity=".85" />
      <rect x="72" y="42" width="16" height="7" rx="1.5" fill="url(#an-oro)" stroke="#92400e" strokeWidth=".6" />
      {/* Laureles */}
      <g fill="#facc15" stroke="#a16207" strokeWidth=".5">{laurel(1)}{laurel(-1)}</g>
      {/* Medalla */}
      <circle cx={cx} cy={cy} r="21" fill="#92400e" />
      <circle cx={cx} cy={cy} r="20" fill="url(#an-oro)" />
      <circle cx={cx} cy={cy} r="15.5" fill="none" stroke="#b45309" strokeWidth=".8" strokeDasharray="1.2 1.6" />
      <circle cx={cx} cy={cy} r="13.5" fill="#fbbf24" stroke="#b45309" strokeWidth=".6" />
      {anios
        ? (
          <>
            <text x={cx} y={cy + 4.5} textAnchor="middle" fontSize={anios > 9 ? 13 : 16} fontWeight="900" fill="#78350f"
              fontFamily="system-ui, sans-serif">{anios}</text>
            <text x={cx} y={cy + 10.5} textAnchor="middle" fontSize="4.6" fontWeight="800" letterSpacing=".6" fill="#92400e"
              fontFamily="system-ui, sans-serif">{anios === 1 ? 'AÑO' : 'AÑOS'}</text>
          </>
        )
        : destello(cx, cy, 9, '#78350f')}
      {/* Brillo en la orilla de la medalla */}
      <path d={`M${cx - 15} ${cy - 9} A17 17 0 0 1 ${cx - 4} ${cy - 17}`} stroke="#fff" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity=".7" />
      {/* Destellos */}
      {destello(108, 44, 4)}
      {destello(50, 40, 3, '#fde68a')}
      {destello(114, 86, 2.6, '#fde68a')}
      {destello(44, 84, 2.4)}
      {destello(140, 16, 2.2)}
      {/* Confeti */}
      <g>{confeti.map(([x, y, c, r]) => <rect key={`${x}-${y}`} x={x} y={y} width="4" height="2" rx=".4" fill={c} transform={`rotate(${r} ${x + 2} ${y + 1})`} />)}</g>
      <g fill="#fde68a"><circle cx="18" cy="24" r="1.1" /><circle cx="146" cy="44" r="1.2" /><circle cx="64" cy="100" r="1" /><circle cx="100" cy="104" r="1.1" /></g>
    </svg>
  )
}
